import { sanitizeFtsQuery } from "../memory/memory.js";
import type { FileMeta } from "../types.js";
import {
  extractDocumentText,
  type DocumentKind,
  type DocumentMetadata,
  type ExtractedDocument,
} from "./documents.js";

const MAX_SQLITE_BLOB_BYTES = 4 * 1024 * 1024;
const MAX_INDEXED_TEXT_BYTES = 64 * 1024;

const utf8Encoder = new TextEncoder();

export interface FileSearchHit {
  readonly fileId: string;
  readonly name: string;
  readonly mime: string;
  readonly snippet: string;
  readonly createdAt: number;
  readonly rank: number;
}

export interface ImageDimensions {
  readonly width: number;
  readonly height: number;
}

export interface ExtractedFileResult {
  readonly meta: FileMeta;
  readonly kind: DocumentKind;
  readonly text: string | null;
  readonly metadata?: DocumentMetadata;
  readonly dimensions?: ImageDimensions;
}

export function sniffImageDimensions(bytes: Uint8Array): ImageDimensions | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = (index: number, ...signature: number[]) =>
    signature.every((value, offset) => bytes[index + offset] === value);
  if (bytes.length >= 24 && at(0, 0x89, 0x50, 0x4e, 0x47)) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 10 && at(0, 0x47, 0x49, 0x46)) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  if (bytes.length >= 4 && at(0, 0xff, 0xd8)) {
    for (let offset = 2; offset + 9 < bytes.length; ) {
      if (bytes[offset] !== 0xff) return undefined;
      const marker = bytes[offset + 1]!;
      const length = view.getUint16(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
      }
      offset += 2 + length;
    }
  }
  return undefined;
}

function capUtf8Bytes(text: string, maxBytes: number): string {
  if (utf8Encoder.encode(text).byteLength <= maxBytes) return text;
  let lo = 0;
  let hi = Math.min(text.length, maxBytes);
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (utf8Encoder.encode(text.slice(0, mid)).byteLength <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  if (lo > 0 && text.charCodeAt(lo - 1) >= 0xd800 && text.charCodeAt(lo - 1) <= 0xdbff) {
    lo -= 1;
  }
  return text.slice(0, lo);
}

type SafeExtractionResult =
  | { readonly ok: true; readonly doc: ExtractedDocument }
  | { readonly ok: false; readonly error: string };

async function safeExtractDocument(
  bytes: Uint8Array,
  name: string,
  mime: string,
): Promise<SafeExtractionResult> {
  try {
    return { ok: true, doc: await extractDocumentText(bytes, name, mime) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export class FileStore {
  private readonly sql: SqlStorage;
  private readonly bucket: R2Bucket | undefined;

  constructor(sql: SqlStorage, bucket?: R2Bucket) {
    this.sql = sql;
    this.bucket = bucket;
  }

  private indexExtractedText(
    id: string,
    name: string,
    mime: string,
    createdAt: number,
    extracted: SafeExtractionResult,
  ): void {
    if (!extracted.ok) {
      console.warn("file_extract_index_skipped", { fileId: id, name, mime, error: extracted.error });
      return;
    }
    const rawText = extracted.doc.text?.trim();
    if (!rawText) return;
    const capped = capUtf8Bytes(rawText, MAX_INDEXED_TEXT_BYTES);
    this.sql.exec(
      `INSERT INTO tock_files_fts (file_id, name, mime, text, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      id,
      name,
      mime,
      capped,
      String(createdAt),
    );
  }

  async put(
    name: string,
    mime: string,
    bytes: Uint8Array,
    sessionId: string | null = null,
  ): Promise<FileMeta> {
    const id = crypto.randomUUID();
    const now = Date.now();
    const size = bytes.byteLength;

    if (this.bucket) {
      const r2Key = `files/${id}/${name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const [, extracted] = await Promise.all([
        this.bucket.put(r2Key, bytes, { httpMetadata: { contentType: mime } }),
        safeExtractDocument(bytes, name, mime),
      ]);
      this.sql.exec(
        `INSERT INTO tock_files (id, name, mime, size, storage_kind, r2_key, blob_data, session_id, created_at)
         VALUES (?, ?, ?, ?, 'r2', ?, NULL, ?, ?)`,
        id,
        name,
        mime,
        size,
        r2Key,
        sessionId,
        now,
      );
      this.indexExtractedText(id, name, mime, now, extracted);
      return { id, name, mime, size, storageKind: "r2", sessionId, createdAt: now };
    }

    if (size > MAX_SQLITE_BLOB_BYTES) {
      throw new Error(`file_too_large_without_r2_max_${MAX_SQLITE_BLOB_BYTES}`);
    }
    const extracted = await safeExtractDocument(bytes, name, mime);
    this.sql.exec(
      `INSERT INTO tock_files (id, name, mime, size, storage_kind, r2_key, blob_data, session_id, created_at)
       VALUES (?, ?, ?, ?, 'sqlite', NULL, ?, ?, ?)`,
      id,
      name,
      mime,
      size,
      bytes,
      sessionId,
      now,
    );
    this.indexExtractedText(id, name, mime, now, extracted);
    return { id, name, mime, size, storageKind: "sqlite", sessionId, createdAt: now };
  }

  async get(id: string): Promise<{ meta: FileMeta; bytes: Uint8Array } | null> {
    const rows = this.sql
      .exec(
        `SELECT id, name, mime, size, storage_kind, r2_key, blob_data, session_id, created_at
         FROM tock_files WHERE id = ?`,
        id,
      )
      .toArray();
    const r = rows[0];
    if (!r) return null;

    const meta: FileMeta = {
      id: String(r.id),
      name: String(r.name),
      mime: String(r.mime),
      size: Number(r.size),
      storageKind: r.storage_kind === "r2" ? "r2" : "sqlite",
      sessionId: r.session_id ? String(r.session_id) : null,
      createdAt: Number(r.created_at),
    };

    if (meta.storageKind === "r2" && this.bucket && r.r2_key) {
      const obj = await this.bucket.get(String(r.r2_key));
      if (!obj) return null;
      return { meta, bytes: new Uint8Array(await obj.arrayBuffer()) };
    }

    const blob: unknown = r.blob_data;
    if (blob instanceof ArrayBuffer) {
      return { meta, bytes: new Uint8Array(blob) };
    }
    if (blob instanceof Uint8Array) {
      return { meta, bytes: blob };
    }
    return null;
  }

  async readText(id: string): Promise<{ meta: FileMeta; text: string } | null> {
    const found = await this.get(id);
    if (!found) return null;
    return { meta: found.meta, text: new TextDecoder().decode(found.bytes) };
  }

  async readExtracted(id: string): Promise<ExtractedFileResult | null> {
    const found = await this.get(id);
    if (!found) return null;
    const extracted = await safeExtractDocument(found.bytes, found.meta.name, found.meta.mime);
    if (!extracted.ok) {
      return {
        meta: found.meta,
        kind: "binary",
        text: null,
        metadata: { extractionError: extracted.error },
      };
    }
    const dimensions =
      extracted.doc.text === null && found.meta.mime.startsWith("image/")
        ? sniffImageDimensions(found.bytes)
        : undefined;
    return {
      meta: found.meta,
      kind: extracted.doc.kind,
      text: extracted.doc.text,
      ...(extracted.doc.metadata ? { metadata: extracted.doc.metadata } : {}),
      ...(dimensions ? { dimensions } : {}),
    };
  }

  search(query: string, limit = 10): FileSearchHit[] {
    const ftsQuery = sanitizeFtsQuery(query);
    if (!ftsQuery) return [];
    const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
    const rows = this.sql
      .exec<{
        file_id: string;
        name: string;
        mime: string;
        snippet: string;
        created_at: string | number;
        rank: number;
      }>(
        `SELECT file_id, name, mime,
                snippet(tock_files_fts, 3, '', '', '...', 24) AS snippet,
                created_at,
                bm25(tock_files_fts) AS rank
         FROM tock_files_fts
         WHERE tock_files_fts MATCH ?
         ORDER BY bm25(tock_files_fts) ASC, CAST(created_at AS INTEGER) DESC
         LIMIT ?`,
        ftsQuery,
        safeLimit,
      )
      .toArray();
    return rows.map((r) => ({
      fileId: String(r.file_id),
      name: String(r.name),
      mime: String(r.mime),
      snippet: String(r.snippet ?? ""),
      createdAt: Number(r.created_at),
      rank: Number(r.rank),
    }));
  }

  getMeta(id: string): FileMeta | null {
    const rows = this.sql
      .exec(
        `SELECT id, name, mime, size, storage_kind, session_id, created_at
         FROM tock_files WHERE id = ?`,
        id,
      )
      .toArray();
    const r = rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      name: String(r.name),
      mime: String(r.mime),
      size: Number(r.size),
      storageKind: r.storage_kind === "r2" ? "r2" : "sqlite",
      sessionId: r.session_id ? String(r.session_id) : null,
      createdAt: Number(r.created_at),
    };
  }

  findByNameOrMime(query: string, limit = 20): FileMeta[] {
    const tokens = query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((token) => token.length > 0);
    if (tokens.length === 0) return [];
    const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
    const escapeLike = (token: string) => token.replace(/[\\%_]/g, "\\$&");
    const whereClause = tokens
      .map(() => `(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(mime) LIKE ? ESCAPE '\\')`)
      .join(" AND ");
    const bindings: (string | number)[] = [];
    for (const token of tokens) {
      const pattern = `%${escapeLike(token)}%`;
      bindings.push(pattern, pattern);
    }
    bindings.push(safeLimit);
    const rows = this.sql
      .exec(
        `SELECT id, name, mime, size, storage_kind, session_id, created_at
         FROM tock_files
         WHERE ${whereClause}
         ORDER BY created_at DESC
         LIMIT ?`,
        ...bindings,
      )
      .toArray();
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      mime: String(r.mime),
      size: Number(r.size),
      storageKind: r.storage_kind === "r2" ? "r2" : "sqlite",
      sessionId: r.session_id ? String(r.session_id) : null,
      createdAt: Number(r.created_at),
    }));
  }

  list(sessionId?: string): FileMeta[] {
    const rows = sessionId
      ? this.sql
          .exec(
            `SELECT id, name, mime, size, storage_kind, session_id, created_at
             FROM tock_files WHERE session_id = ? ORDER BY created_at DESC LIMIT 50`,
            sessionId,
          )
          .toArray()
      : this.sql
          .exec(
            `SELECT id, name, mime, size, storage_kind, session_id, created_at
             FROM tock_files ORDER BY created_at DESC LIMIT 50`,
          )
          .toArray();
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      mime: String(r.mime),
      size: Number(r.size),
      storageKind: r.storage_kind === "r2" ? "r2" : "sqlite",
      sessionId: r.session_id ? String(r.session_id) : null,
      createdAt: Number(r.created_at),
    }));
  }

  async delete(id: string): Promise<boolean> {
    const rows = this.sql
      .exec(`SELECT storage_kind, r2_key FROM tock_files WHERE id = ?`, id)
      .toArray();
    const r = rows[0];
    if (!r) return false;
    if (r.storage_kind === "r2" && this.bucket && r.r2_key) {
      await this.bucket.delete(String(r.r2_key));
    }
    this.sql.exec(`DELETE FROM tock_files WHERE id = ?`, id);
    this.sql.exec(`DELETE FROM tock_files_fts WHERE file_id = ?`, id);
    return true;
  }
}
