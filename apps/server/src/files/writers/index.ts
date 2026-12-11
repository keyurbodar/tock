import * as Effect from "effect/Effect";
import * as Csv from "effect/encoding/Csv";
import * as Stream from "effect/Stream";
import { zipEntries } from "../zip.js";
import { base64ToBytes } from "../../lib/crypto.js";
import { runBounded, runSettledBounded } from "../../lib/effect.js";
import {
  toStoredFileSummary,
  type FilePutOptions,
  type StoredFileSummary,
} from "../file-model.js";
import {
  extensionOf,
  FORMAT_BY_EXTENSION,
  inferMimeFromName,
  isArtifactFormat,
  MIME_BY_FORMAT,
  type ArtifactFormat,
} from "../mime.js";
import { buildDocxArtifact, buildXlsxArtifact } from "./ooxml.js";
import { buildPdfArtifact } from "./pdf.js";
import type {
  ArtifactInput,
  ArtifactResolvers,
  ArtifactSheet,
  ArtifactTable,
  CellScalar,
  GeneratedArtifact,
  ZipEntrySpec,
} from "./shared.js";

export type {
  ArtifactInput,
  ArtifactResolvers,
  ArtifactSheet,
  ArtifactTable,
  CellScalar,
  GeneratedArtifact,
  ZipEntrySpec,
};

const utf8Encoder = new TextEncoder();

function basenameOf(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function toCellScalar(value: unknown): CellScalar {
  if (
    value === null ||
    value === undefined ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  return JSON.stringify(value);
}

function toCellMatrix(rows: readonly (readonly unknown[])[]): CellScalar[][] {
  return rows.map((row) => row.map(toCellScalar));
}

function decodeBase64(raw: string): Uint8Array {
  const commaIdx = raw.startsWith("data:") ? raw.indexOf(",") : -1;
  const payload = (commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw).replace(/\s+/g, "");
  if (payload.length === 0) return new Uint8Array();
  return base64ToBytes(payload);
}

function hasControlBreak(segment: string): boolean {
  for (let i = 0; i < segment.length; i++) {
    const code = segment.charCodeAt(i);
    if (code === 0 || code === 10 || code === 13) return true;
  }
  return false;
}

function sanitizeZipEntryName(raw: string): string {
  const parts = raw.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === "." || p === ".." || hasControlBreak(p))) {
    throw new Error(`invalid_zip_entry_name:${raw}`);
  }
  return parts.join("/");
}

function inferFormat(input: ArtifactInput): ArtifactFormat {
  if (input.format) return input.format;
  if (input.sheets) return "xlsx";
  if (input.entries) return "zip";
  if (input.base64 !== undefined) return "binary";
  const ext = extensionOf(input.name);
  const byExt = FORMAT_BY_EXTENSION[ext];
  if (byExt) return byExt;
  if (input.rows) return "csv";
  if (input.data !== undefined) return "json";
  return "text";
}

async function buildZipBytes(
  entries: readonly ZipEntrySpec[],
  resolvers: ArtifactResolvers,
): Promise<Uint8Array> {
  const resolved = await runBounded(
    entries,
    4,
    async (entry): Promise<readonly [string, Uint8Array]> => {
      if (entry.fileId) {
        if (!resolvers.readFileBytes) {
          throw new Error("zip_file_resolver_unavailable");
        }
        const found = await resolvers.readFileBytes(entry.fileId);
        if (!found) {
          throw new Error(`zip_entry_file_not_found:${entry.fileId}`);
        }
        return [sanitizeZipEntryName(entry.name || found.name), found.bytes];
      }
      if (entry.workspacePath) {
        if (!resolvers.readWorkspaceText) {
          throw new Error("zip_workspace_resolver_unavailable");
        }
        const text = resolvers.readWorkspaceText(entry.workspacePath);
        if (text === null) {
          throw new Error(`zip_entry_workspace_not_found:${entry.workspacePath}`);
        }
        return [
          sanitizeZipEntryName(entry.name || basenameOf(entry.workspacePath)),
          utf8Encoder.encode(text),
        ];
      }
      if (!entry.name) {
        throw new Error("zip_entry_name_required");
      }
      const cleanName = sanitizeZipEntryName(entry.name);
      if (entry.base64 !== undefined) {
        return [cleanName, decodeBase64(entry.base64)];
      }
      if (entry.content !== undefined) {
        return [cleanName, utf8Encoder.encode(entry.content)];
      }
      throw new Error(`zip_entry_content_required:${cleanName}`);
    },
  );

  const archive: Record<string, Uint8Array> = {};
  for (const [entryName, bytes] of resolved) {
    archive[entryName] = bytes;
  }
  return zipEntries(archive);
}

async function encodeCsvRows(
  rows: readonly (readonly string[])[],
  delimiter: "," | "\t",
): Promise<string> {
  if (rows.length === 0) return "";
  const text = await Effect.runPromise(
    Stream.fromIterable(rows).pipe(
      Stream.pipeThroughChannel(Csv.encodeString({ delimiter, newline: "\n" })),
      Stream.mkString,
    ),
  );
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function toCsvMatrix(items: readonly unknown[]): string[][] {
  if (items.length === 0) return [];
  if (items.every((item): item is readonly unknown[] => Array.isArray(item))) {
    return items.map((row) =>
      row.map((cell) => (cell === null || cell === undefined ? "" : String(cell))),
    );
  }
  const headers: string[] = [];
  const headerSet = new Set<string>();
  for (const item of items) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const key of Object.keys(item as Record<string, unknown>)) {
        if (!headerSet.has(key)) {
          headerSet.add(key);
          headers.push(key);
        }
      }
    }
  }
  return [
    headers,
    ...items.map((item) => {
      const obj =
        item && typeof item === "object" && !Array.isArray(item)
          ? (item as Record<string, unknown>)
          : {};
      return headers.map((h) => {
        const v = obj[h];
        return v === null || v === undefined ? "" : String(v);
      });
    }),
  ];
}

async function buildCsvText(input: ArtifactInput, delimiter: "," | "\t"): Promise<string> {
  if (input.rows !== undefined) {
    return encodeCsvRows(toCsvMatrix(input.rows), delimiter);
  }
  if (Array.isArray(input.data)) {
    return encodeCsvRows(toCsvMatrix(input.data), delimiter);
  }
  if (input.content !== undefined) {
    return input.content;
  }
  throw new Error("csv_rows_or_content_required");
}

function normalizeXlsxSheets(input: ArtifactInput): readonly ArtifactSheet[] {
  if (input.sheets && input.sheets.length > 0) {
    return input.sheets;
  }
  if (input.tables && input.tables.length > 0) {
    return input.tables.map((table, idx) => ({
      name: `Sheet ${idx + 1}`,
      headers: table.headers,
      rows: table.rows,
    }));
  }
  if (input.rows && input.rows.length > 0) {
    const arrayRows: (readonly unknown[])[] = [];
    for (const row of input.rows) {
      if (Array.isArray(row)) {
        arrayRows.push(row);
      }
    }
    if (arrayRows.length > 0) {
      return [{ name: "Sheet 1", rows: toCellMatrix(arrayRows) }];
    }
  }
  throw new Error("xlsx_sheets_required");
}

export function parseArtifactInput(raw: unknown): ArtifactInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("artifact_spec_object_required");
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!name) {
    throw new Error("artifact_name_required");
  }
  let format: ArtifactFormat | undefined;
  if (obj.format !== undefined) {
    if (!isArtifactFormat(obj.format)) {
      throw new Error(`unsupported_artifact_format:${String(obj.format)}`);
    }
    format = obj.format;
  }
  const parseTable = (entry: unknown): ArtifactTable => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("artifact_table_object_required");
    }
    const t = entry as Record<string, unknown>;
    if (!Array.isArray(t.rows)) throw new Error("artifact_table_rows_required");
    return {
      headers: Array.isArray(t.headers) ? t.headers.map(String) : undefined,
      rows: t.rows.map((r) => (Array.isArray(r) ? r.map(toCellScalar) : [toCellScalar(r)])),
    };
  };
  const parseSheet = (entry: unknown): ArtifactSheet => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("artifact_sheet_object_required");
    }
    const s = entry as Record<string, unknown>;
    const sheetName = typeof s.name === "string" ? s.name.trim() : "";
    if (!sheetName) throw new Error("artifact_sheet_name_required");
    if (!Array.isArray(s.rows)) throw new Error("artifact_sheet_rows_required");
    return {
      name: sheetName,
      headers: Array.isArray(s.headers) ? s.headers.map(String) : undefined,
      rows: s.rows.map((r) => (Array.isArray(r) ? r.map(toCellScalar) : [toCellScalar(r)])),
    };
  };
  const parseZipEntry = (entry: unknown): ZipEntrySpec => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("zip_entry_object_required");
    }
    const e = entry as Record<string, unknown>;
    return {
      name: typeof e.name === "string" ? e.name : undefined,
      fileId: typeof e.fileId === "string" ? e.fileId : undefined,
      workspacePath: typeof e.workspacePath === "string" ? e.workspacePath : undefined,
      content: typeof e.content === "string" ? e.content : undefined,
      base64: typeof e.base64 === "string" ? e.base64 : undefined,
    };
  };

  return {
    name,
    format,
    mime: typeof obj.mime === "string" ? obj.mime : undefined,
    content: typeof obj.content === "string" ? obj.content : undefined,
    markdown: typeof obj.markdown === "string" ? obj.markdown : undefined,
    title: typeof obj.title === "string" ? obj.title : undefined,
    data: obj.data,
    rows: Array.isArray(obj.rows) ? obj.rows : undefined,
    sheets: Array.isArray(obj.sheets) ? obj.sheets.map(parseSheet) : undefined,
    tables: Array.isArray(obj.tables) ? obj.tables.map(parseTable) : undefined,
    entries: Array.isArray(obj.entries) ? obj.entries.map(parseZipEntry) : undefined,
    base64: typeof obj.base64 === "string" ? obj.base64 : undefined,
  };
}

export async function generateArtifact(
  input: ArtifactInput,
  resolvers: ArtifactResolvers = {},
): Promise<GeneratedArtifact> {
  const name = input.name.trim();
  if (!name) {
    throw new Error("artifact_name_required");
  }
  const format = inferFormat(input);
  const defaultMime = format === "binary" ? inferMimeFromName(name) : MIME_BY_FORMAT[format];
  const mime = input.mime?.trim() || defaultMime;

  switch (format) {
    case "json": {
      let jsonText: string;
      if (input.data !== undefined) {
        jsonText = JSON.stringify(input.data, null, 2);
      } else if (input.content !== undefined) {
        const parsed: unknown = JSON.parse(input.content);
        jsonText = JSON.stringify(parsed, null, 2);
      } else {
        throw new Error("json_data_or_content_required");
      }
      return {
        name,
        mime,
        bytes: utf8Encoder.encode(jsonText),
        format,
        preExtracted: { kind: "text", text: jsonText },
      };
    }
    case "md":
    case "text":
    case "html":
    case "xml":
    case "svg":
    case "ics": {
      const text = input.content ?? input.markdown;
      if (text === undefined) {
        throw new Error(`content_required_for_${format}`);
      }
      return {
        name,
        mime,
        bytes: utf8Encoder.encode(text),
        format,
        ...(format !== "ics" ? { preExtracted: { kind: "text", text } } : {}),
      };
    }
    case "csv":
    case "tsv": {
      const csvText = await buildCsvText(input, format === "tsv" ? "\t" : ",");
      return { name, mime, bytes: utf8Encoder.encode(csvText), format };
    }
    case "binary": {
      if (input.base64 === undefined) {
        throw new Error("binary_base64_required");
      }
      return { name, mime, bytes: decodeBase64(input.base64), format };
    }
    case "zip": {
      if (!input.entries) {
        throw new Error("zip_entries_required");
      }
      const bytes = await buildZipBytes(input.entries, resolvers);
      return { name, mime, bytes, format };
    }
    case "xlsx": {
      const { bytes, preExtracted } = await buildXlsxArtifact(normalizeXlsxSheets(input));
      return { name, mime, bytes, format, preExtracted };
    }
    case "pdf": {
      const { bytes, preExtracted } = await buildPdfArtifact(input);
      return { name, mime, bytes, format, preExtracted };
    }
    case "docx": {
      const { bytes, preExtracted } = await buildDocxArtifact(input);
      return { name, mime, bytes, format, preExtracted };
    }
    default: {
      const _exhaustive: never = format;
      throw new Error(`unsupported_artifact_format:${String(_exhaustive)}`);
    }
  }
}

const ARTIFACT_CONCURRENCY = 4;

export function createArtifactResolvers(
  files: {
    get(
      id: string,
    ): Promise<{ readonly meta: { readonly name: string }; readonly bytes: Uint8Array } | null>;
  },
  workspace?: { read(path: string): string | null },
): ArtifactResolvers {
  return {
    readFileBytes: async (fileId) => {
      const found = await files.get(fileId);
      return found ? { name: found.meta.name, bytes: found.bytes } : null;
    },
    readWorkspaceText: (path) => workspace?.read(path) ?? null,
  };
}

function buildPutOptions(artifact: GeneratedArtifact): FilePutOptions | undefined {
  if (artifact.preExtracted) {
    return { preExtracted: artifact.preExtracted };
  }
  if (artifact.format === "binary" || artifact.format === "zip") {
    return { skipExtract: true };
  }
  return undefined;
}

export async function createStoredArtifacts(
  files: {
    put(
      name: string,
      mime: string,
      bytes: Uint8Array,
      sessionId?: string | null,
      opts?: FilePutOptions,
    ): Promise<{ readonly id: string; readonly name: string; readonly mime: string; readonly size: number }>;
    delete(id: string): Promise<boolean>;
  },
  specs: readonly ArtifactInput[],
  resolvers: ArtifactResolvers,
  sessionId: string | null = null,
): Promise<StoredFileSummary[]> {
  if (specs.length === 0) {
    throw new Error("files_array_empty");
  }

  const settled = await runSettledBounded(specs, ARTIFACT_CONCURRENCY, async (spec) => {
    const item = await generateArtifact(spec, resolvers);
    return files.put(item.name, item.mime, item.bytes, sessionId, buildPutOptions(item));
  });

  const created: Array<{ readonly id: string; readonly name: string; readonly mime: string; readonly size: number }> = [];
  let firstError: unknown;
  let hasError = false;

  for (const result of settled) {
    if (result.ok) {
      created.push(result.value);
    } else if (!hasError) {
      hasError = true;
      firstError = result.error;
    }
  }

  if (hasError) {
    await runSettledBounded(created, ARTIFACT_CONCURRENCY, (item) => files.delete(item.id));
    throw firstError;
  }

  return created.map(toStoredFileSummary);
}
