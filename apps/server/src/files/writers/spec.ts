import { base64ToBytes } from "../../lib/crypto.js";
import { extensionOf, FORMAT_BY_EXTENSION, isArtifactFormat, type ArtifactFormat } from "../mime.js";
import type { ArtifactInput, ArtifactSheet, ArtifactTable, CellScalar, ZipEntrySpec } from "./shared.js";

export function basenameOf(path: string): string {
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

export function decodeBase64(raw: string): Uint8Array {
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

export function sanitizeZipEntryName(raw: string): string {
  const parts = raw.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === "." || p === ".." || hasControlBreak(p))) {
    throw new Error(`invalid_zip_entry_name:${raw}`);
  }
  return parts.join("/");
}

export function inferFormat(input: ArtifactInput): ArtifactFormat {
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

export function toCsvMatrix(items: readonly unknown[]): string[][] {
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

export function normalizeXlsxSheets(input: ArtifactInput): readonly ArtifactSheet[] {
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
