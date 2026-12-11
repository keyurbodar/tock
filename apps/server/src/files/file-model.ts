import { formatMention } from "@kiko/protocol";
import * as Schema from "effect/Schema";
import type { FileMeta } from "../types.js";

const DocumentKind = Schema.Literals(["pdf", "docx", "xlsx", "csv", "ics", "text", "binary"]);

const IcsEventSummary = Schema.Struct({
  summary: Schema.String,
  start: Schema.NullOr(Schema.String),
  end: Schema.NullOr(Schema.String),
  location: Schema.NullOr(Schema.String),
  organizer: Schema.NullOr(Schema.String),
  attendees: Schema.Array(Schema.String),
});
export type IcsEventSummary = typeof IcsEventSummary.Type;

const DocumentMetadata = Schema.Record(
  Schema.String,
  Schema.Union([
    Schema.String,
    Schema.Number,
    Schema.Boolean,
    Schema.Null,
    Schema.Array(Schema.String),
    Schema.Array(IcsEventSummary),
  ]),
);
export type DocumentMetadata = typeof DocumentMetadata.Type;

const ImageDimensions = Schema.Struct({ width: Schema.Number, height: Schema.Number });
export type ImageDimensions = typeof ImageDimensions.Type;

/** What extraction learned about a file: its text (null for binaries) plus metadata. Cached in `tock_files.extracted_json`. */
export const ExtractedPayload = Schema.Struct({
  kind: DocumentKind,
  text: Schema.NullOr(Schema.String),
  metadata: Schema.optionalKey(DocumentMetadata),
  dimensions: Schema.optionalKey(ImageDimensions),
});
export type ExtractedPayload = typeof ExtractedPayload.Type;

export type ExtractedDocument = Omit<ExtractedPayload, "dimensions">;

export interface ExtractedFileResult extends ExtractedPayload {
  readonly meta: FileMeta;
}

export interface FilePutOptions {
  /** Store without extracting (archives and opaque binaries). */
  readonly skipExtract?: boolean;
  /** Text the caller already has (generated documents), stored and indexed as-is. */
  readonly preExtracted?: ExtractedPayload;
}

export interface FileMetaWithLocator {
  readonly meta: FileMeta;
  readonly r2Key: string | null;
}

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

export function mapFileMetaRow(r: Record<string, unknown>): FileMeta {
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

export function blobToBytes(blob: unknown): Uint8Array | null {
  if (blob instanceof ArrayBuffer) return new Uint8Array(blob);
  if (blob instanceof Uint8Array) return blob;
  return null;
}
