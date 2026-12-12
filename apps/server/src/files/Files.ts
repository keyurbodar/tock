import { maxUploadBytes, newFileId } from "@kiko/protocol";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { sanitizeFtsQuery } from "../lib/sql.js";
import { capUtf8Bytes } from "../lib/text.js";
import { DoEnv } from "../platform/DoEnv.js";
import { DoStorage } from "../platform/DoStorage.js";
import { DoTasks } from "../platform/DoTasks.js";
import { DomainEvents } from "../platform/DomainEvents.js";
import type { FileMeta } from "../types.js";
import { Extract } from "./Extract.js";
import {
  blobToBytes,
  ExtractedPayload,
  mapFileMetaRow,
  sniffImageDimensions,
  toStoredFileSummary,
  truncateR2KeySegment,
  type ExtractedFileResult,
  type FileMetaWithLocator,
  type FileSearchHit,
  type FileSearchWithMetaHit,
  type StoredFileSearchItem,
} from "./file-model.js";

const MAX_SQLITE_BLOB_BYTES = maxUploadBytes(false);
const MAX_INDEXED_TEXT_BYTES = 64 * 1024;
const META_COLUMNS = "id, name, mime, size, storage_kind, session_id, created_at";

const ExtractedJson = Schema.fromJsonString(ExtractedPayload);
const encodeExtracted = Schema.encodeSync(ExtractedJson);
const decodeExtracted = Schema.decodeUnknownOption(ExtractedJson);

/** A file over the SQLite blob cap on a backend without an R2 bucket. */
export class FileTooLarge extends Schema.TaggedError<FileTooLarge>()("FileTooLarge", {
  limit: Schema.Number,
  actual: Schema.Number,
}) {
  override get message(): string {
    return `file_too_large_without_r2_max_${this.limit}`;
  }
}

/** Stored files: bytes in R2 (or SQLite without a bucket), extracted text cached and indexed for full-text search. */
export class Files extends Context.Service<
  Files,
  {
    readonly put: (
      name: string,
      mime: string,
      bytes: Uint8Array,
      sessionId?: string | null,
      preExtracted?: ExtractedPayload,
    ) => Effect.Effect<FileMeta, FileTooLarge>;
    readonly get: (id: string) => Effect.Effect<{ readonly meta: FileMeta; readonly bytes: Uint8Array } | null>;
    readonly getMeta: (id: string) => Effect.Effect<FileMeta | null>;
    readonly getMetaWithLocator: (id: string) => Effect.Effect<FileMetaWithLocator | null>;
    readonly getSqliteBytes: (id: string) => Effect.Effect<Uint8Array | null>;
    readonly readText: (id: string) => Effect.Effect<{ readonly meta: FileMeta; readonly text: string } | null>;
    readonly readExtracted: (id: string) => Effect.Effect<ExtractedFileResult | null>;
    readonly search: (query: string, limit?: number) => Effect.Effect<FileSearchHit[]>;
    readonly searchWithMeta: (query: string, limit?: number) => Effect.Effect<FileSearchWithMetaHit[]>;
    /** Content hits first, then name or MIME matches, deduplicated, as summaries with `@file` refs. */
    readonly searchStored: (query: string, limit?: number) => Effect.Effect<StoredFileSearchItem[]>;
    readonly list: (sessionId?: string) => Effect.Effect<FileMeta[]>;
    readonly delete: (id: string) => Effect.Effect<boolean>;
    /** Indexes an object the Worker already wrote to R2; its text is extracted in the background. */
    readonly registerR2: (input: {
      readonly id: string;
      readonly name: string;
      readonly mime: string;
      readonly size: number;
      readonly r2Key: string;
      readonly sessionId?: string | null;
    }) => Effect.Effect<FileMeta>;
  }
>()("@kiko/server/files/Files") {}

const clampLimit = (limit: number) => Math.min(50, Math.max(1, Math.trunc(limit)));

/** An image's pixel size rides along with a payload that has no text. */
function withDimensions(payload: ExtractedPayload, bytes: Uint8Array, mime: string): ExtractedPayload {
  if (payload.text !== null || payload.dimensions || !mime.startsWith("image/")) return payload;
  const dimensions = sniffImageDimensions(bytes);
  return dimensions ? { ...payload, dimensions } : payload;
}

const make = Effect.gen(function* () {
  const { sql } = yield* DoStorage;
  const bucket = (yield* DoEnv).FILES;
  const events = yield* DomainEvents;
  const tasks = yield* DoTasks;
  const extractor = yield* Extract;

  /** Extraction never fails a store: an unreadable document is kept as a binary with the reason. */
  const extractPayload = (bytes: Uint8Array, name: string, mime: string) =>
    Effect.map(Effect.result(extractor.extract(bytes, name, mime)), (result) =>
      Result.isSuccess(result)
        ? { ok: true as const, payload: withDimensions(result.success, bytes, mime) }
        : {
            ok: false as const,
            error: result.failure.message,
            payload: { kind: "binary", text: null, metadata: { extractionError: result.failure.message } } satisfies ExtractedPayload,
          },
    );

  const indexFts = (id: string, name: string, mime: string, createdAt: number, payload: ExtractedPayload): void => {
    const rawText = payload.text?.trim();
    if (!rawText) return;
    sql.exec(
      `INSERT INTO tock_files_fts (file_id, name, mime, text, created_at) VALUES (?, ?, ?, ?, ?)`,
      id,
      name,
      mime,
      capUtf8Bytes(rawText, MAX_INDEXED_TEXT_BYTES),
      String(createdAt),
    );
  };

  const metaRow = (id: string) => sql.exec(`SELECT ${META_COLUMNS} FROM tock_files WHERE id = ?`, id).toArray()[0];

  const put = Effect.fn("Files.put")(function* (
    name: string,
    mime: string,
    bytes: Uint8Array,
    sessionId: string | null = null,
    preExtracted?: ExtractedPayload,
  ) {
    const size = bytes.byteLength;
    if (!bucket && size > MAX_SQLITE_BLOB_BYTES) {
      return yield* new FileTooLarge({ limit: MAX_SQLITE_BLOB_BYTES, actual: size });
    }
    const now = yield* Clock.currentTimeMillis;
    const id = newFileId(now);
    const r2Key = bucket ? `files/${id}/${truncateR2KeySegment(name)}` : null;
    const upload =
      bucket && r2Key
        ? Effect.promise(() => bucket.put(r2Key, bytes, { httpMetadata: { contentType: mime } }))
        : Effect.void;
    const pre = preExtracted ? withDimensions(preExtracted, bytes, mime) : null;
    const [, extracted] = yield* Effect.all(
      [upload, pre === null ? extractPayload(bytes, name, mime) : Effect.succeed(null)],
      { concurrency: 2 },
    );
    if (extracted && !extracted.ok) {
      yield* Effect.logWarning("file_extract_index_skipped", { fileId: id, name, mime, error: extracted.error });
    }
    const payload = pre ?? extracted?.payload ?? null;
    const insert = Effect.sync(() =>
      sql.exec(
        `INSERT INTO tock_files
           (id, name, mime, size, storage_kind, r2_key, blob_data, extracted_json, session_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        name,
        mime,
        size,
        r2Key ? "r2" : "sqlite",
        r2Key,
        r2Key ? null : bytes,
        payload ? encodeExtracted(payload) : null,
        sessionId,
        now,
      ),
    );
    yield* bucket && r2Key
      ? insert.pipe(Effect.onError(() => Effect.ignoreCause(Effect.promise(() => bucket.delete(r2Key)))))
      : insert;
    if (payload && (pre !== null || extracted?.ok)) indexFts(id, name, mime, now, payload);
    yield* events.changed("files", { action: "upsert", id, channelId: sessionId });
    return { id, name, mime, size, storageKind: r2Key ? "r2" : "sqlite", sessionId, createdAt: now } satisfies FileMeta;
  });

  const get = Effect.fn("Files.get")(function* (id: string) {
    const row = sql
      .exec(`SELECT ${META_COLUMNS}, r2_key, blob_data FROM tock_files WHERE id = ?`, id)
      .toArray()[0];
    if (!row) return null;
    const meta = mapFileMetaRow(row);
    if (meta.storageKind === "r2" && bucket && row.r2_key) {
      const object = yield* Effect.promise(() => bucket.get(String(row.r2_key)));
      if (!object) return null;
      return { meta, bytes: new Uint8Array(yield* Effect.promise(() => object.arrayBuffer())) };
    }
    const bytes = blobToBytes(row.blob_data);
    return bytes ? { meta, bytes } : null;
  });

  const getMeta = Effect.fn("Files.getMeta")((id: string) =>
    Effect.sync(() => {
      const row = metaRow(id);
      return row ? mapFileMetaRow(row) : null;
    }),
  );

  const getMetaWithLocator = Effect.fn("Files.getMetaWithLocator")((id: string) =>
    Effect.sync((): FileMetaWithLocator | null => {
      const row = sql.exec(`SELECT ${META_COLUMNS}, r2_key FROM tock_files WHERE id = ?`, id).toArray()[0];
      return row ? { meta: mapFileMetaRow(row), r2Key: row.r2_key ? String(row.r2_key) : null } : null;
    }),
  );

  const getSqliteBytes = Effect.fn("Files.getSqliteBytes")((id: string) =>
    Effect.sync(() => {
      const row = sql
        .exec(`SELECT blob_data FROM tock_files WHERE id = ? AND storage_kind = 'sqlite'`, id)
        .toArray()[0];
      return row ? blobToBytes(row.blob_data) : null;
    }),
  );

  const readText = Effect.fn("Files.readText")(function* (id: string) {
    const found = yield* get(id);
    return found ? { meta: found.meta, text: new TextDecoder().decode(found.bytes) } : null;
  });

  const readExtracted = Effect.fn("Files.readExtracted")(function* (id: string) {
    const row = sql.exec(`SELECT ${META_COLUMNS}, extracted_json FROM tock_files WHERE id = ?`, id).toArray()[0];
    if (!row) return null;
    const cached = decodeExtracted(row.extracted_json);
    if (Option.isSome(cached)) return { meta: mapFileMetaRow(row), ...cached.value } satisfies ExtractedFileResult;

    const found = yield* get(id);
    if (!found) return null;
    const extracted = yield* extractPayload(found.bytes, found.meta.name, found.meta.mime);
    const saved = sql.exec(`UPDATE tock_files SET extracted_json = ? WHERE id = ?`, encodeExtracted(extracted.payload), id);
    if (saved.rowsWritten === 0) return null; // Deleted while fetching or extracting.
    if (extracted.ok && extracted.payload.text?.trim()) {
      // Only re-extraction can replace a previous index row. Fresh puts have a new primary key.
      sql.exec("DELETE FROM tock_files_fts WHERE file_id = ?", id);
      indexFts(id, found.meta.name, found.meta.mime, found.meta.createdAt, extracted.payload);
    }
    return { meta: found.meta, ...extracted.payload } satisfies ExtractedFileResult;
  });

  const searchRows = (query: string, limit: number): FileSearchWithMetaHit[] => {
    const ftsQuery = sanitizeFtsQuery(query);
    if (!ftsQuery) return [];
    return sql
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
        clampLimit(limit),
      )
      .toArray()
      .map((r) => {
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
  };

  const findByNameOrMime = (query: string, limit: number): FileMeta[] => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter((token) => token.length > 0);
    if (tokens.length === 0) return [];
    const escapeLike = (token: string) => token.replace(/[\\%_]/g, "\\$&");
    const where = tokens.map(() => `(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(mime) LIKE ? ESCAPE '\\')`).join(" AND ");
    const bindings = tokens.flatMap((token) => {
      const pattern = `%${escapeLike(token)}%`;
      return [pattern, pattern];
    });
    return sql
      .exec(`SELECT ${META_COLUMNS} FROM tock_files WHERE ${where} ORDER BY created_at DESC LIMIT ?`, ...bindings, clampLimit(limit))
      .toArray()
      .map(mapFileMetaRow);
  };

  const search = Effect.fn("Files.search")((query: string, limit = 10) =>
    Effect.sync(() => searchRows(query, limit).map(({ meta: _meta, ...hit }): FileSearchHit => hit)),
  );

  const searchWithMeta = Effect.fn("Files.searchWithMeta")((query: string, limit = 10) =>
    Effect.sync(() => searchRows(query, limit)),
  );

  const searchStored = Effect.fn("Files.searchStored")((query: string, limit = 20) =>
    Effect.sync(() => {
      const trimmed = query.trim();
      if (!trimmed) return [];
      const safeLimit = clampLimit(limit);
      const seen = new Set<string>();
      const results: StoredFileSearchItem[] = [];
      for (const hit of searchRows(trimmed, safeLimit)) {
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
      for (const meta of findByNameOrMime(trimmed, safeLimit)) {
        if (seen.has(meta.id)) continue;
        seen.add(meta.id);
        results.push({ ...toStoredFileSummary(meta), createdAt: meta.createdAt, sessionId: meta.sessionId });
        if (results.length >= safeLimit) break;
      }
      return results;
    }),
  );

  const list = Effect.fn("Files.list")((sessionId?: string) =>
    Effect.sync(() =>
      (sessionId
        ? sql.exec(`SELECT ${META_COLUMNS} FROM tock_files WHERE session_id = ? ORDER BY created_at DESC LIMIT 50`, sessionId)
        : sql.exec(`SELECT ${META_COLUMNS} FROM tock_files ORDER BY created_at DESC LIMIT 50`)
      )
        .toArray()
        .map(mapFileMetaRow),
    ),
  );

  const remove = Effect.fn("Files.delete")(function* (id: string) {
    const row = sql.exec(`SELECT storage_kind, r2_key FROM tock_files WHERE id = ?`, id).toArray()[0];
    if (!row) return false;
    if (row.storage_kind === "r2" && bucket && row.r2_key) {
      yield* Effect.promise(() => bucket.delete(String(row.r2_key)));
    }
    sql.exec(`DELETE FROM tock_files WHERE id = ?`, id);
    sql.exec(`DELETE FROM tock_files_fts WHERE file_id = ?`, id);
    yield* events.changed("files", { action: "delete", id });
    return true;
  });

  const registerR2 = Effect.fn("Files.registerR2")(function* (input: {
    readonly id: string;
    readonly name: string;
    readonly mime: string;
    readonly size: number;
    readonly r2Key: string;
    readonly sessionId?: string | null;
  }) {
    const now = yield* Clock.currentTimeMillis;
    const sessionId = input.sessionId ?? null;
    const id = input.id.trim() || newFileId(now);
    sql.exec(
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
    yield* events.changed("files", { action: "upsert", id, channelId: sessionId });
    yield* tasks.fork(
      readExtracted(id).pipe(
        Effect.catchCause((cause) => Effect.logWarning("deferred R2 extraction failed", { fileId: id, cause })),
      ),
    );
    return { id, name: input.name, mime: input.mime, size: input.size, storageKind: "r2", sessionId, createdAt: now } satisfies FileMeta;
  });

  return Files.of({
    put, get, getMeta, getMetaWithLocator, getSqliteBytes, readText, readExtracted,
    search, searchWithMeta, searchStored, list, delete: remove, registerR2,
  });
});

export const layer = Layer.effect(Files, make);
