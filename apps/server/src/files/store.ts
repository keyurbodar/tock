import { formatMention, newFileId } from "@kiko/protocol";
import { FileTooLargeError } from "../lib/effect.js";
import { sanitizeFtsQuery, type StoreChangeListener } from "../lib/sql.js";
import { capUtf8Bytes } from "../lib/text.js";
import type { FileMeta } from "../types.js";
import {
  extractDocumentText,
  type DocumentKind,
  type DocumentMetadata,
  type ExtractedDocument,
} from "./extract.js";

const MAX_SQLITE_BLOB_BYTES = 4 * 1024 * 1024;
/** R2-backed puts have no store-level size cap; MAX_SAFE_INTEGER keeps the reported capability finite (JSON-safe) while signaling effectively unbounded. */
const MAX_R2_FILE_BYTES = Number.MAX_SAFE_INTEGER;
const MAX_INDEXED_TEXT_BYTES = 64 * 1024;
const DEFERRED_EXTRACT_THRESHOLD_BYTES = 64 * 1024;

export interface FileSearchHit {
  readonly fileId: string;
  readonly name: string;
  readonly mime: string;
  readonly snippet: string;
  readonly createdAt: number;
  readonly rank: number;
}

export interface FileSearchWithMetaHit extends FileSearchHit {
  readonly meta: FileMeta;
}

export interface ImageDimensions {
  readonly width: number;
  readonly height: number;
}

export interface ExtractedPayload {
  readonly kind: DocumentKind;
  readonly text: string | null;
  readonly metadata?: DocumentMetadata;
  readonly dimensions?: ImageDimensions;
}

export interface ExtractedFileResult extends ExtractedPayload {
  readonly meta: FileMeta;
}

export interface FilePutOptions {
  readonly skipExtract?: boolean;
  readonly preExtracted?: ExtractedPayload;
  readonly preExtractedText?: string;
  readonly deferBackground?: (promise: Promise<void>) => void;
}

export interface FileStoreCapabilities {
  readonly hasR2: boolean;
  readonly maxFileBytes: number;
}

export interface FileMetaWithLocator {
  readonly meta: FileMeta;
  readonly r2Key: string | null;
}

export interface StoredFileSummary {
  readonly id: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly url: string;
  readonly ref: string;
}

export interface StoredFileSearchItem extends StoredFileSummary {
  readonly createdAt: number;
  readonly sessionId?: string | null;
  readonly snippet?: string;
}

export function formatFileRef(id: string, name: string): string {
  return formatMention("file", `${id}/${name}`);
}

export function toStoredFileSummary(meta: {
  readonly id: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
}): StoredFileSummary {
  return {
    id: meta.id,
    name: meta.name,
    mime: meta.mime,
    size: meta.size,
    url: `/api/files/${meta.id}`,
    ref: formatFileRef(meta.id, meta.name),
  };
}

export function searchStoredFiles(
  files: {
    searchWithMeta(query: string, limit?: number): readonly FileSearchWithMetaHit[];
    findByNameOrMime(query: string, limit?: number): readonly FileMeta[];
  },
  query: string,
  limit = 20,
): StoredFileSearchItem[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  const seen = new Set<string>();
  const results: StoredFileSearchItem[] = [];

  for (const hit of files.searchWithMeta(trimmed, safeLimit)) {
    if (seen.has(hit.meta.id)) continue;
    seen.add(hit.meta.id);
    results.push({
      ...toStoredFileSummary(hit.meta),
      createdAt: hit.meta.createdAt,
      sessionId: hit.meta.sessionId,
      ...(hit.snippet ? { snippet: hit.snippet } : {}),
    });
    if (results.length >= safeLimit) return results;
  }

  for (const meta of files.findByNameOrMime(trimmed, safeLimit)) {
    if (seen.has(meta.id)) continue;
    seen.add(meta.id);
    results.push({
      ...toStoredFileSummary(meta),
      createdAt: meta.createdAt,
      sessionId: meta.sessionId,
    });
    if (results.length >= safeLimit) break;
  }

  return results;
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
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
      }
      offset += 2 + length;
    }
  }
  return undefined;
}

function mapFileMetaRow(r: Record<string, unknown>): FileMeta {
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

function parseExtractedJson(raw: unknown): ExtractedPayload | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ExtractedPayload>;
    if (typeof parsed !== "object" || parsed === null || typeof parsed.kind !== "string") {
      return null;
    }
    return {
      kind: parsed.kind,
      text: typeof parsed.text === "string" ? parsed.text : null,
      ...(parsed.metadata ? { metadata: parsed.metadata } : {}),
      ...(parsed.dimensions ? { dimensions: parsed.dimensions } : {}),
    };
  } catch {
    return null;
  }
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

function toExtractedPayload(
  extracted: SafeExtractionResult,
  bytes: Uint8Array,
  mime: string,
): ExtractedPayload {
  if (!extracted.ok) {
    return {
      kind: "binary",
      text: null,
      metadata: { extractionError: extracted.error },
    };
  }
  const dimensions =
    extracted.doc.text === null && mime.startsWith("image/")
      ? sniffImageDimensions(bytes)
      : undefined;
  return {
    kind: extracted.doc.kind,
    text: extracted.doc.text,
    ...(extracted.doc.metadata ? { metadata: extracted.doc.metadata } : {}),
    ...(dimensions ? { dimensions } : {}),
  };
}

function resolvePreExtracted(
  opts: FilePutOptions | undefined,
  bytes: Uint8Array,
  mime: string,
): ExtractedPayload | null {
  if (opts?.preExtracted) {
    const pre = opts.preExtracted;
    if (pre.text === null && !pre.dimensions && mime.startsWith("image/")) {
      const dimensions = sniffImageDimensions(bytes);
      return dimensions ? { ...pre, dimensions } : pre;
    }
    return pre;
  }
  if (opts?.preExtractedText !== undefined) {
    return { kind: "text", text: opts.preExtractedText };
  }
  return null;
}

const MAX_R2_KEY_SEGMENT_BYTES = 200;

/** Sanitizes a file name for an R2 key segment, truncating to <=200 bytes while preserving the extension. */
export function truncateR2KeySegment(name: string): string {
  const sanitized = name.replace(/[^a-zA-Z0-9._-]/g, "_") || "file";
  const encoder = new TextEncoder();
  if (encoder.encode(sanitized).byteLength <= MAX_R2_KEY_SEGMENT_BYTES) return sanitized;
  const dot = sanitized.lastIndexOf(".");
  const ext = dot > 0 ? sanitized.slice(dot) : "";
  const extBytes = encoder.encode(ext).byteLength;
  const keepExt = extBytes > 0 && extBytes <= 64 ? ext : "";
  const base = keepExt ? sanitized.slice(0, dot) : sanitized;
  const budget = MAX_R2_KEY_SEGMENT_BYTES - encoder.encode(keepExt).byteLength;
  let truncated = "";
  for (const ch of base) {
    if (encoder.encode(truncated + ch).byteLength > budget) break;
    truncated += ch;
  }
  return `${truncated || "file"}${keepExt}`;
}

function blobToBytes(blob: unknown): Uint8Array | null {
  if (blob instanceof ArrayBuffer) return new Uint8Array(blob);
  if (blob instanceof Uint8Array) return blob;
  return null;
}

export class FileStore {
  private readonly sql: SqlStorage;
  private readonly bucket: R2Bucket | undefined;
  private onChange?: StoreChangeListener;
  constructor(sql: SqlStorage, bucket?: R2Bucket) {
    this.sql = sql;
    this.bucket = bucket;
  }
  setOnChange(listener: StoreChangeListener | undefined): void { this.onChange = listener; }

  /** Whether an R2 bucket is bound (vs SQLite blob fallback). */
  get hasR2(): boolean {
    return this.bucket !== undefined;
  }

  /** Largest file this store will accept: the SQLite blob cap without R2, effectively unbounded with R2. */
  get maxFileBytes(): number {
    return this.bucket !== undefined ? MAX_R2_FILE_BYTES : MAX_SQLITE_BLOB_BYTES;
  }

  capabilities(): FileStoreCapabilities {
    return { hasR2: this.hasR2, maxFileBytes: this.maxFileBytes };
  }

  private indexFts(
    id: string,
    name: string,
    mime: string,
    createdAt: number,
    payload: ExtractedPayload,
  ): void {
    const rawText = payload.text?.trim();
    if (!rawText) return;
    const capped = capUtf8Bytes(rawText, MAX_INDEXED_TEXT_BYTES);
    this.sql.exec(`DELETE FROM tock_files_fts WHERE file_id = ?`, id);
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

  private async extractAndIndexDeferred(
    id: string,
    name: string,
    mime: string,
    bytes: Uint8Array,
    createdAt: number,
  ): Promise<void> {
    try {
      const extracted = await safeExtractDocument(bytes, name, mime);
      if (!extracted.ok) {
        console.warn("file_extract_index_skipped", {
          fileId: id,
          name,
          mime,
          error: extracted.error,
        });
      }
      const payload = toExtractedPayload(extracted, bytes, mime);
      const updated = this.sql.exec(
        `UPDATE tock_files SET extracted_json = ? WHERE id = ?`,
        JSON.stringify(payload),
        id,
      );
      if (updated.rowsWritten > 0 && extracted.ok) {
        this.indexFts(id, name, mime, createdAt, payload);
      }
    } catch (error) {
      console.warn("file_extract_deferred_failed", {
        fileId: id,
        name,
        mime,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async put(
    name: string,
    mime: string,
    bytes: Uint8Array,
    sessionId: string | null = null,
    opts?: FilePutOptions,
  ): Promise<FileMeta> {
    const id = newFileId();
    const now = Date.now();
    const size = bytes.byteLength;
    const preExtracted = resolvePreExtracted(opts, bytes, mime);
    const shouldSkip = preExtracted === null && Boolean(opts?.skipExtract);
    const shouldDefer =
      preExtracted === null &&
      !shouldSkip &&
      Boolean(opts?.deferBackground) &&
      size > DEFERRED_EXTRACT_THRESHOLD_BYTES;

    let payload: ExtractedPayload | null = preExtracted;
    let extractOk = preExtracted !== null;

    if (this.bucket) {
      const r2Key = `files/${id}/${truncateR2KeySegment(name)}`;
      const uploadPromise = this.bucket.put(r2Key, bytes, { httpMetadata: { contentType: mime } });
      if (preExtracted === null && !shouldSkip && !shouldDefer) {
        const [, extracted] = await Promise.all([
          uploadPromise,
          safeExtractDocument(bytes, name, mime),
        ]);
        if (!extracted.ok) {
          console.warn("file_extract_index_skipped", {
            fileId: id,
            name,
            mime,
            error: extracted.error,
          });
        }
        extractOk = extracted.ok;
        payload = toExtractedPayload(extracted, bytes, mime);
      } else {
        await uploadPromise;
      }

      try {
        this.sql.exec(
          `INSERT INTO tock_files
             (id, name, mime, size, storage_kind, r2_key, blob_data, extracted_json, session_id, created_at)
           VALUES (?, ?, ?, ?, 'r2', ?, NULL, ?, ?, ?)`,
          id,
          name,
          mime,
          size,
          r2Key,
          payload ? JSON.stringify(payload) : null,
          sessionId,
          now,
        );
      } catch (err) {
        // Best-effort cleanup of the orphaned R2 object when the index insert fails.
        await this.bucket.delete(r2Key).catch(() => {});
        throw err;
      }
      if (payload && extractOk) {
        this.indexFts(id, name, mime, now, payload);
      } else if (shouldDefer && opts?.deferBackground) {
        opts.deferBackground(this.extractAndIndexDeferred(id, name, mime, bytes, now));
      }
      this.onChange?.({ action: "upsert", id, channelId: sessionId });
      return { id, name, mime, size, storageKind: "r2", sessionId, createdAt: now };
    }

    if (size > MAX_SQLITE_BLOB_BYTES) {
      throw new FileTooLargeError({ limit: MAX_SQLITE_BLOB_BYTES, actual: size });
    }

    if (preExtracted === null && !shouldSkip && !shouldDefer) {
      const extracted = await safeExtractDocument(bytes, name, mime);
      if (!extracted.ok) {
        console.warn("file_extract_index_skipped", {
          fileId: id,
          name,
          mime,
          error: extracted.error,
        });
      }
      extractOk = extracted.ok;
      payload = toExtractedPayload(extracted, bytes, mime);
    }

    this.sql.exec(
      `INSERT INTO tock_files
         (id, name, mime, size, storage_kind, r2_key, blob_data, extracted_json, session_id, created_at)
       VALUES (?, ?, ?, ?, 'sqlite', NULL, ?, ?, ?, ?)`,
      id,
      name,
      mime,
      size,
      bytes,
      payload ? JSON.stringify(payload) : null,
      sessionId,
      now,
    );
    if (payload && extractOk) {
      this.indexFts(id, name, mime, now, payload);
    } else if (shouldDefer && opts?.deferBackground) {
      opts.deferBackground(this.extractAndIndexDeferred(id, name, mime, bytes, now));
    }
    this.onChange?.({ action: "upsert", id, channelId: sessionId });
    return { id, name, mime, size, storageKind: "sqlite", sessionId, createdAt: now };
  }

  async get(id: string): Promise<{ meta: FileMeta; bytes: Uint8Array } | null> {
    const r = this.sql
      .exec(
        `SELECT id, name, mime, size, storage_kind, r2_key, blob_data, session_id, created_at
         FROM tock_files WHERE id = ?`,
        id,
      )
      .toArray()[0];
    if (!r) return null;

    const meta = mapFileMetaRow(r);
    if (meta.storageKind === "r2" && this.bucket && r.r2_key) {
      const obj = await this.bucket.get(String(r.r2_key));
      if (!obj) return null;
      return { meta, bytes: new Uint8Array(await obj.arrayBuffer()) };
    }

    const bytes = blobToBytes(r.blob_data);
    return bytes ? { meta, bytes } : null;
  }

  getMetaWithLocator(id: string): FileMetaWithLocator | null {
    const r = this.sql
      .exec(
        `SELECT id, name, mime, size, storage_kind, r2_key, session_id, created_at
         FROM tock_files WHERE id = ?`,
        id,
      )
      .toArray()[0];
    if (!r) return null;
    return {
      meta: mapFileMetaRow(r),
      r2Key: r.r2_key ? String(r.r2_key) : null,
    };
  }

  getSqliteBytes(id: string): Uint8Array | null {
    const r = this.sql
      .exec(`SELECT blob_data FROM tock_files WHERE id = ? AND storage_kind = 'sqlite'`, id)
      .toArray()[0];
    if (!r) return null;
    return blobToBytes(r.blob_data);
  }

  async readText(id: string): Promise<{ meta: FileMeta; text: string } | null> {
    const found = await this.get(id);
    if (!found) return null;
    return { meta: found.meta, text: new TextDecoder().decode(found.bytes) };
  }

  async readExtracted(id: string): Promise<ExtractedFileResult | null> {
    const row = this.sql
      .exec(
        `SELECT id, name, mime, size, storage_kind, session_id, created_at, extracted_json
         FROM tock_files WHERE id = ?`,
        id,
      )
      .toArray()[0];
    if (!row) return null;

    const meta = mapFileMetaRow(row);
    const cached = parseExtractedJson(row.extracted_json);
    if (cached) {
      return { meta, ...cached };
    }

    const found = await this.get(id);
    if (!found) return null;
    const extracted = await safeExtractDocument(found.bytes, found.meta.name, found.meta.mime);
    const payload = toExtractedPayload(extracted, found.bytes, found.meta.mime);
    this.sql.exec(
      `UPDATE tock_files SET extracted_json = ? WHERE id = ?`,
      JSON.stringify(payload),
      id,
    );
    if (extracted.ok) {
      this.indexFts(id, found.meta.name, found.meta.mime, found.meta.createdAt, payload);
    }
    return { meta: found.meta, ...payload };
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

  searchWithMeta(query: string, limit = 10): FileSearchWithMetaHit[] {
    const ftsQuery = sanitizeFtsQuery(query);
    if (!ftsQuery) return [];
    const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
    const rows = this.sql
      .exec(
        `SELECT f.id, f.name, f.mime, f.size, f.storage_kind, f.session_id, f.created_at,
                snippet(tock_files_fts, 3, '', '', '...', 24) AS snippet,
                bm25(tock_files_fts) AS rank
         FROM tock_files_fts
         JOIN tock_files f ON f.id = tock_files_fts.file_id
         WHERE tock_files_fts MATCH ?
         ORDER BY bm25(tock_files_fts) ASC, f.created_at DESC
         LIMIT ?`,
        ftsQuery,
        safeLimit,
      )
      .toArray();
    return rows.map((r) => {
      const meta = mapFileMetaRow(r);
      return {
        fileId: meta.id,
        name: meta.name,
        mime: meta.mime,
        snippet: String(r.snippet ?? ""),
        createdAt: meta.createdAt,
        rank: Number(r.rank),
        meta,
      };
    });
  }

  getMeta(id: string): FileMeta | null {
    const r = this.sql
      .exec(
        `SELECT id, name, mime, size, storage_kind, session_id, created_at
         FROM tock_files WHERE id = ?`,
        id,
      )
      .toArray()[0];
    return r ? mapFileMetaRow(r) : null;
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
    return this.sql
      .exec(
        `SELECT id, name, mime, size, storage_kind, session_id, created_at
         FROM tock_files
         WHERE ${whereClause}
         ORDER BY created_at DESC
         LIMIT ?`,
        ...bindings,
      )
      .toArray()
      .map(mapFileMetaRow);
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
    return rows.map(mapFileMetaRow);
  }

  async delete(id: string): Promise<boolean> {
    const r = this.sql
      .exec(`SELECT storage_kind, r2_key FROM tock_files WHERE id = ?`, id)
      .toArray()[0];
    if (!r) return false;
    if (r.storage_kind === "r2" && this.bucket && r.r2_key) {
      await this.bucket.delete(String(r.r2_key));
    }
    this.sql.exec(`DELETE FROM tock_files WHERE id = ?`, id);
    this.sql.exec(`DELETE FROM tock_files_fts WHERE file_id = ?`, id);
    this.onChange?.({ action: "delete", id });
    return true;
  }

  registerR2(
    input: { id: string; name: string; mime: string; size: number; r2Key: string; sessionId?: string | null },
    opts?: {
      readonly waitUntil?: (promise: Promise<void>) => void;
      readonly onExtractError?: (error: unknown) => void;
    },
  ): FileMeta {
    const now = Date.now();
    const sessionId = input.sessionId ?? null;
    // Caller-supplied ids (including legacy UUIDs) are preserved; only mint when none was given.
    const id = input.id?.trim() || newFileId();
    this.sql.exec(
      `INSERT INTO tock_files (id, name, mime, size, storage_kind, r2_key, blob_data, extracted_json, session_id, created_at)
       VALUES (?, ?, ?, ?, 'r2', ?, NULL, NULL, ?, ?)`,
      id,
      input.name,
      input.mime,
      input.size,
      input.r2Key,
      sessionId,
      now,
    );
    this.onChange?.({ action: "upsert", id, channelId: sessionId });
    const work = this.readExtracted(id)
      .then((extracted) => {
        const text = extracted?.text?.trim();
        if (!text || !this.getMeta(id)) return;
        this.sql.exec(`DELETE FROM tock_files_fts WHERE file_id = ?`, id);
        this.sql.exec(
          `INSERT INTO tock_files_fts (file_id, name, mime, text, created_at) VALUES (?, ?, ?, ?, ?)`,
          id,
          input.name,
          input.mime,
          capUtf8Bytes(text, MAX_INDEXED_TEXT_BYTES),
          String(now),
        );
      })
      .catch((err) => opts?.onExtractError?.(err));
    if (opts?.waitUntil) {
      opts.waitUntil(work);
    } else {
      void work;
    }
    return {
      id,
      name: input.name,
      mime: input.mime,
      size: input.size,
      storageKind: "r2",
      sessionId,
      createdAt: now,
    };
  }
}
