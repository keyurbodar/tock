import { formatMention } from "@tock/protocol";
import { strToU8, zipSync, type Zippable } from "fflate";
import Papa from "papaparse";

export const ARTIFACT_FORMATS = [
  "json",
  "md",
  "text",
  "html",
  "xml",
  "svg",
  "ics",
  "csv",
  "tsv",
  "zip",
  "xlsx",
  "pdf",
  "docx",
  "binary",
] as const;

export type ArtifactFormat = (typeof ARTIFACT_FORMATS)[number];

export type CellScalar = string | number | boolean | null | undefined;

export interface ArtifactTable {
  readonly headers?: readonly string[];
  readonly rows: readonly (readonly CellScalar[])[];
}

export interface ArtifactSheet {
  readonly name: string;
  readonly headers?: readonly string[];
  readonly rows: readonly (readonly CellScalar[])[];
}

export interface ZipEntrySpec {
  readonly name?: string;
  readonly fileId?: string;
  readonly workspacePath?: string;
  readonly content?: string;
  readonly base64?: string;
}

export interface ArtifactInput {
  readonly name: string;
  readonly format?: ArtifactFormat;
  readonly mime?: string;
  readonly content?: string;
  readonly markdown?: string;
  readonly title?: string;
  readonly data?: unknown;
  readonly rows?: readonly unknown[];
  readonly sheets?: readonly ArtifactSheet[];
  readonly tables?: readonly ArtifactTable[];
  readonly entries?: readonly ZipEntrySpec[];
  readonly base64?: string;
}

export interface ArtifactResolvers {
  readonly readFileBytes?: (
    fileId: string,
  ) => Promise<{ readonly name: string; readonly bytes: Uint8Array } | null>;
  readonly readWorkspaceText?: (path: string) => string | null;
}

export interface GeneratedArtifact {
  readonly name: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
  readonly format: ArtifactFormat;
}

const ARTIFACT_FORMAT_SET = new Set<string>(ARTIFACT_FORMATS);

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
  readonly snippet?: string;
}

export function createArtifactResolvers(
  files: {
    get(id: string): Promise<{ readonly meta: { readonly name: string }; readonly bytes: Uint8Array } | null>;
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

function isArtifactFormat(value: unknown): value is ArtifactFormat {
  return typeof value === "string" && ARTIFACT_FORMAT_SET.has(value);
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

export async function createStoredArtifacts(
  files: {
    put(
      name: string,
      mime: string,
      bytes: Uint8Array,
      sessionId?: string | null,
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
  const generated = await Promise.all(specs.map((spec) => generateArtifact(spec, resolvers)));
  const settled = await Promise.allSettled(
    generated.map((item) => files.put(item.name, item.mime, item.bytes, sessionId)),
  );
  const created: Array<{ readonly id: string; readonly name: string; readonly mime: string; readonly size: number }> = [];
  let firstError: unknown;
  let hasError = false;
  for (const result of settled) {
    if (result.status === "fulfilled") {
      created.push(result.value);
    } else if (!hasError) {
      hasError = true;
      firstError = result.reason;
    }
  }
  if (hasError) {
    await Promise.allSettled(created.map((item) => files.delete(item.id)));
    throw firstError;
  }
  return created.map((item) => toStoredFileSummary(item));
}

export function searchStoredFiles(
  files: {
    search(
      query: string,
      limit?: number,
    ): readonly { readonly fileId: string; readonly name: string; readonly mime: string; readonly snippet: string; readonly createdAt: number }[];
    findByNameOrMime(
      query: string,
      limit?: number,
    ): readonly { readonly id: string; readonly name: string; readonly mime: string; readonly size: number; readonly createdAt: number }[];
    getMeta(
      id: string,
    ): { readonly id: string; readonly name: string; readonly mime: string; readonly size: number; readonly createdAt: number } | null;
  },
  query: string,
  limit = 20,
): StoredFileSearchItem[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  const seen = new Set<string>();
  const results: StoredFileSearchItem[] = [];

  for (const hit of files.search(trimmed, safeLimit)) {
    if (seen.has(hit.fileId)) continue;
    const meta = files.getMeta(hit.fileId);
    if (!meta) continue;
    seen.add(hit.fileId);
    results.push({
      ...toStoredFileSummary(meta),
      createdAt: meta.createdAt,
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
    });
    if (results.length >= safeLimit) break;
  }

  return results;
}

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  pdf: "application/pdf",
  zip: "application/zip",
  docx: DOCX_MIME,
  xlsx: XLSX_MIME,
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  md: "text/markdown",
  txt: "text/plain",
  html: "text/html",
  htm: "text/html",
  xml: "application/xml",
  ics: "text/calendar",
};

const MIME_BY_FORMAT: Readonly<Record<ArtifactFormat, string>> = {
  json: "application/json",
  md: "text/markdown",
  text: "text/plain",
  html: "text/html",
  xml: "application/xml",
  svg: "image/svg+xml",
  ics: "text/calendar",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  zip: "application/zip",
  xlsx: XLSX_MIME,
  pdf: "application/pdf",
  docx: DOCX_MIME,
  binary: "application/octet-stream",
};

const FORMAT_BY_EXTENSION: Readonly<Record<string, ArtifactFormat>> = {
  json: "json",
  md: "md",
  markdown: "md",
  txt: "text",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "svg",
  ics: "ics",
  csv: "csv",
  tsv: "tsv",
  zip: "zip",
  xlsx: "xlsx",
  pdf: "pdf",
  docx: "docx",
};

const utf8Encoder = new TextEncoder();

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function basenameOf(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function formatFileRef(id: string, name: string): string {
  return formatMention("file", `${id}/${name}`);
}

export function inferMimeFromName(name: string): string {
  const ext = extensionOf(name);
  return MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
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

function decodeBase64(raw: string): Uint8Array {
  const commaIdx = raw.startsWith("data:") ? raw.indexOf(",") : -1;
  const payload = (commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw).replace(/\s+/g, "");
  if (payload.length === 0) return new Uint8Array();
  const binary = atob(payload);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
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

function stripInvalidXmlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || code >= 0x20) {
      out += value[i]!;
    }
  }
  return out;
}

function escapeXml(value: string): string {
  return stripInvalidXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function columnIndexToRef(index: number): string {
  let n = index + 1;
  let ref = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    ref = String.fromCharCode(65 + rem) + ref;
    n = Math.floor((n - 1) / 26);
  }
  return ref;
}

function sanitizeSheetName(raw: string, used: Set<string>, index: number): string {
  const cleaned = raw.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || `Sheet ${index + 1}`;
  if (!used.has(cleaned.toLowerCase())) {
    used.add(cleaned.toLowerCase());
    return cleaned;
  }
  for (let suffix = 2; suffix < 1000; suffix++) {
    const tag = ` (${suffix})`;
    const candidate = `${cleaned.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
  }
  throw new Error(`duplicate_sheet_name:${raw}`);
}

function buildXlsxBytes(sheets: readonly ArtifactSheet[]): Uint8Array {
  if (sheets.length === 0) {
    throw new Error("xlsx_sheets_required");
  }

  const sharedStrings: string[] = [];
  const sharedIndex = new Map<string, number>();
  const internString = (text: string): number => {
    const existing = sharedIndex.get(text);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(text);
    sharedIndex.set(text, idx);
    return idx;
  };

  const usedNames = new Set<string>();
  const normalizedSheets = sheets.map((sheet, idx) => ({
    name: sanitizeSheetName(sheet.name, usedNames, idx),
    rows: [
      ...(sheet.headers ? [sheet.headers] : []),
      ...sheet.rows,
    ],
  }));

  const archive: Zippable = {};
  const sheetOverrides: string[] = [];
  const workbookRels: string[] = [];
  const workbookSheets: string[] = [];

  for (let sIdx = 0; sIdx < normalizedSheets.length; sIdx++) {
    const sheetNum = sIdx + 1;
    const sheet = normalizedSheets[sIdx]!;
    const rowXmls: string[] = [];

    for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
      const row = sheet.rows[rIdx]!;
      const rowNum = rIdx + 1;
      const cellXmls: string[] = [];

      for (let cIdx = 0; cIdx < row.length; cIdx++) {
        const val = row[cIdx];
        if (val === null || val === undefined) continue;
        const cellRef = `${columnIndexToRef(cIdx)}${rowNum}`;
        if (typeof val === "number" && Number.isFinite(val)) {
          cellXmls.push(`<c r="${cellRef}"><v>${val}</v></c>`);
        } else if (typeof val === "boolean") {
          cellXmls.push(`<c r="${cellRef}" t="b"><v>${val ? 1 : 0}</v></c>`);
        } else {
          const text = String(val);
          if (text.length === 0) continue;
          const ssIdx = internString(text);
          cellXmls.push(`<c r="${cellRef}" t="s"><v>${ssIdx}</v></c>`);
        }
      }

      if (cellXmls.length > 0) {
        rowXmls.push(`<row r="${rowNum}">${cellXmls.join("")}</row>`);
      }
    }

    archive[`xl/worksheets/sheet${sheetNum}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<sheetData>${rowXmls.join("")}</sheetData>` +
        `</worksheet>`,
    );
    sheetOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
    workbookRels.push(
      `<Relationship Id="rId${sheetNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`,
    );
    workbookSheets.push(
      `<sheet name="${escapeXml(sheet.name)}" sheetId="${sheetNum}" r:id="rId${sheetNum}"/>`,
    );
  }

  const ssRelId = normalizedSheets.length + 1;
  const stylesRelId = normalizedSheets.length + 2;
  workbookRels.push(
    `<Relationship Id="rId${ssRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`,
    `<Relationship Id="rId${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  );

  const siXml = sharedStrings
    .map((text) => {
      const escaped = escapeXml(text);
      const preserve = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : "";
      return `<si><t${preserve}>${escaped}</t></si>`;
    })
    .join("");

  archive["[Content_Types].xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      `${sheetOverrides.join("")}` +
      `</Types>`,
  );

  archive["_rels/.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`,
  );

  archive["xl/workbook.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${workbookSheets.join("")}</sheets>` +
      `</workbook>`,
  );

  archive["xl/_rels/workbook.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `${workbookRels.join("")}` +
      `</Relationships>`,
  );

  archive["xl/sharedStrings.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">` +
      `${siXml}` +
      `</sst>`,
  );

  archive["xl/styles.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
      `<fills count="1"><fill><patternFill patternType="none"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>` +
      `</styleSheet>`,
  );

  return zipSync(archive, { level: 1 });
}

type MarkdownBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly kind: "bullet"; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string };

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|\s)\*([^*]+)\*(?=\s|[.,;:!?)]|$)/g, "$1$2")
    .replace(/(^|\s)_([^_]+)_(?=\s|[.,;:!?)]|$)/g, "$1$2");
}

function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    blocks.push({ kind: "paragraph", text: stripInlineMarkdown(paragraphLines.join(" ").trim()) });
    paragraphLines.length = 0;
  };

  for (const rawLine of source.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      flushParagraph();
      const hashes = headingMatch[1]!;
      const level: 1 | 2 | 3 = hashes.length === 1 ? 1 : hashes.length === 2 ? 2 : 3;
      blocks.push({ kind: "heading", level, text: stripInlineMarkdown(headingMatch[2]!.trim()) });
      continue;
    }
    const bulletMatch = /^(?:[-*+]\s+|\d+\.\s+)(.+)$/.exec(line);
    if (bulletMatch) {
      flushParagraph();
      blocks.push({ kind: "bullet", text: stripInlineMarkdown(bulletMatch[1]!.trim()) });
      continue;
    }
    paragraphLines.push(line);
  }

  flushParagraph();
  return blocks;
}

const WINANSI_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\u2014/g, "--"],
  [/\u2013/g, "-"],
  [/[\u2018\u2019\u201A]/g, "'"],
  [/[\u201C\u201D\u201E]/g, '"'],
  [/\u2026/g, "..."],
  [/\u2022/g, "*"],
  [/\u00A0/g, " "],
  [/\u2192/g, "->"],
  [/\u2190/g, "<-"],
  [/\u2265/g, ">="],
  [/\u2264/g, "<="],
  [/\u2260/g, "!="],
  [/\u00D7/g, "x"],
  [/\u00F7/g, "/"],
];

function sanitizePdfText(input: string): string {
  let out = input.replace(/\t/g, "  ").replace(/\r?\n/g, " ");
  for (const [pattern, replacement] of WINANSI_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  let safe = "";
  for (const ch of out) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      safe += ch;
    }
  }
  return safe.replace(/\s{2,}/g, " ").trim();
}

function formatCellText(val: CellScalar): string {
  if (val === null || val === undefined) return "";
  return String(val);
}

async function buildPdfBytes(input: ArtifactInput): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdfDoc = await PDFDocument.create();
  const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612;
  const pageHeight = 792;
  const marginX = 54;
  const marginTop = 54;
  const marginBottom = 54;
  const maxWidth = pageWidth - marginX * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - marginTop;

  const ensureSpace = (neededHeight: number) => {
    if (cursorY - neededHeight < marginBottom) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - marginTop;
    }
  };

  const wrapLines = (
    rawText: string,
    font: typeof regularFont,
    size: number,
    width: number,
  ): string[] => {
    const text = sanitizePdfText(rawText);
    if (!text) return [];
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = "";

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        current = candidate;
        continue;
      }
      if (current) {
        lines.push(current);
        current = "";
      }
      if (font.widthOfTextAtSize(word, size) <= width) {
        current = word;
      } else {
        let chunk = "";
        for (const ch of word) {
          const next = chunk + ch;
          if (font.widthOfTextAtSize(next, size) > width && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk = next;
          }
        }
        current = chunk;
      }
    }
    if (current) lines.push(current);
    return lines;
  };

  const drawWrapped = (
    rawText: string,
    opts: {
      readonly font: typeof regularFont;
      readonly size: number;
      readonly indent?: number;
      readonly gapAfter?: number;
      readonly prefix?: string;
    },
  ) => {
    const indent = opts.indent ?? 0;
    const prefix = opts.prefix ?? "";
    const lineHeight = opts.size * 1.38;
    const lines = wrapLines(
      prefix ? `${prefix}${rawText}` : rawText,
      opts.font,
      opts.size,
      maxWidth - indent,
    );
    for (const line of lines) {
      ensureSpace(lineHeight);
      cursorY -= lineHeight;
      page.drawText(line, {
        x: marginX + indent,
        y: cursorY,
        size: opts.size,
        font: opts.font,
        color: rgb(0.1, 0.1, 0.12),
      });
    }
    if (lines.length > 0 && opts.gapAfter) {
      cursorY -= opts.gapAfter;
    }
  };

  if (input.title?.trim()) {
    drawWrapped(input.title.trim(), { font: boldFont, size: 18, gapAfter: 10 });
  }

  const source = input.markdown ?? input.content ?? "";
  for (const block of parseMarkdownBlocks(source)) {
    switch (block.kind) {
      case "heading": {
        const size = block.level === 1 ? 15 : block.level === 2 ? 13 : 11.5;
        cursorY -= 4;
        drawWrapped(block.text, { font: boldFont, size, gapAfter: 5 });
        break;
      }
      case "bullet": {
        drawWrapped(block.text, {
          font: regularFont,
          size: 10.5,
          indent: 14,
          prefix: "- ",
          gapAfter: 3,
        });
        break;
      }
      case "paragraph": {
        drawWrapped(block.text, { font: regularFont, size: 10.5, gapAfter: 6 });
        break;
      }
      default: {
        const _exhaustive: never = block;
        throw new Error(`unsupported_markdown_block:${String(_exhaustive)}`);
      }
    }
  }

  for (const table of input.tables ?? []) {
    const allRows: readonly (readonly CellScalar[])[] = [
      ...(table.headers ? [table.headers] : []),
      ...table.rows,
    ];
    const colCount = allRows.reduce((max, row) => Math.max(max, row.length), 0);
    if (colCount === 0) continue;

    cursorY -= 6;
    const colWidth = maxWidth / colCount;
    const fontSize = 9.5;
    const lineHeight = fontSize * 1.35;
    const cellPadY = 4;
    const cellPadX = 4;

    for (let rIdx = 0; rIdx < allRows.length; rIdx++) {
      const row = allRows[rIdx]!;
      const isHeader = Boolean(table.headers) && rIdx === 0;
      const cellFont = isHeader ? boldFont : regularFont;
      const wrappedCells = Array.from({ length: colCount }, (_, cIdx) =>
        wrapLines(formatCellText(row[cIdx]), cellFont, fontSize, Math.max(24, colWidth - cellPadX * 2)),
      );
      const maxLines = Math.max(1, ...wrappedCells.map((c) => c.length));
      const rowHeight = maxLines * lineHeight + cellPadY * 2;
      ensureSpace(rowHeight);

      if (isHeader) {
        page.drawRectangle({
          x: marginX,
          y: cursorY - rowHeight,
          width: maxWidth,
          height: rowHeight,
          color: rgb(0.93, 0.94, 0.96),
        });
      }

      for (let cIdx = 0; cIdx < colCount; cIdx++) {
        const lines = wrappedCells[cIdx]!;
        for (let lIdx = 0; lIdx < lines.length; lIdx++) {
          page.drawText(lines[lIdx]!, {
            x: marginX + cIdx * colWidth + cellPadX,
            y: cursorY - cellPadY - (lIdx + 1) * lineHeight + 2,
            size: fontSize,
            font: cellFont,
            color: rgb(0.1, 0.1, 0.12),
          });
        }
      }

      cursorY -= rowHeight;
      page.drawLine({
        start: { x: marginX, y: cursorY },
        end: { x: marginX + maxWidth, y: cursorY },
        thickness: 0.5,
        color: rgb(0.82, 0.84, 0.87),
      });
    }
    cursorY -= 8;
  }

  return pdfDoc.save();
}

function docxParagraphXml(
  text: string,
  opts?: { readonly style?: string; readonly bold?: boolean },
): string {
  const pPr = opts?.style ? `<w:pPr><w:pStyle w:val="${opts.style}"/></w:pPr>` : "";
  const rPr = opts?.bold ? "<w:rPr><w:b/></w:rPr>" : "";
  const escaped = escapeXml(text);
  const preserve = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : "";
  return `<w:p>${pPr}<w:r>${rPr}<w:t${preserve}>${escaped}</w:t></w:r></w:p>`;
}

function buildDocxBytes(input: ArtifactInput): Uint8Array {
  const bodyParts: string[] = [];

  if (input.title?.trim()) {
    bodyParts.push(docxParagraphXml(input.title.trim(), { style: "Title", bold: true }));
  }

  const source = input.markdown ?? input.content ?? "";
  for (const block of parseMarkdownBlocks(source)) {
    switch (block.kind) {
      case "heading": {
        const style = block.level === 1 ? "Heading1" : block.level === 2 ? "Heading2" : "Heading3";
        bodyParts.push(docxParagraphXml(block.text, { style, bold: true }));
        break;
      }
      case "bullet": {
        bodyParts.push(docxParagraphXml(`• ${block.text}`));
        break;
      }
      case "paragraph": {
        bodyParts.push(docxParagraphXml(block.text));
        break;
      }
      default: {
        const _exhaustive: never = block;
        throw new Error(`unsupported_markdown_block:${String(_exhaustive)}`);
      }
    }
  }

  for (const table of input.tables ?? []) {
    const allRows: readonly (readonly CellScalar[])[] = [
      ...(table.headers ? [table.headers] : []),
      ...table.rows,
    ];
    const colCount = allRows.reduce((max, row) => Math.max(max, row.length), 0);
    if (colCount === 0) continue;

    const rowsXml = allRows
      .map((row, rIdx) => {
        const isHeader = Boolean(table.headers) && rIdx === 0;
        const trPr = isHeader ? "<w:trPr><w:tblHeader/></w:trPr>" : "";
        const cellsXml = Array.from({ length: colCount }, (_, cIdx) => {
          const text = formatCellText(row[cIdx]);
          return `<w:tc>${docxParagraphXml(text, { bold: isHeader })}</w:tc>`;
        }).join("");
        return `<w:tr>${trPr}${cellsXml}</w:tr>`;
      })
      .join("");

    bodyParts.push(
      `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>` +
        `<w:top w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/>` +
        `<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/>` +
        `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/>` +
        `</w:tblBorders></w:tblPr>${rowsXml}</w:tbl>`,
    );
  }

  if (bodyParts.length === 0) {
    bodyParts.push(docxParagraphXml(""));
  }

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `</Types>`;

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const docRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>` +
    `</w:styles>`;

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${bodyParts.join("")}<w:sectPr/></w:body>` +
    `</w:document>`;

  return zipSync(
    {
      "[Content_Types].xml": utf8Encoder.encode(contentTypes),
      "_rels/.rels": utf8Encoder.encode(rootRels),
      "word/_rels/document.xml.rels": utf8Encoder.encode(docRels),
      "word/styles.xml": utf8Encoder.encode(stylesXml),
      "word/document.xml": utf8Encoder.encode(documentXml),
    },
    { level: 1 },
  );
}

async function buildZipBytes(
  entries: readonly ZipEntrySpec[],
  resolvers: ArtifactResolvers,
): Promise<Uint8Array> {
  const resolved = await Promise.all(
    entries.map(async (entry): Promise<readonly [string, Uint8Array]> => {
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
        return [sanitizeZipEntryName(entry.name || basenameOf(entry.workspacePath)), utf8Encoder.encode(text)];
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
    }),
  );

  const archive: Zippable = {};
  for (const [entryName, bytes] of resolved) {
    archive[entryName] = bytes;
  }
  return zipSync(archive, { level: 1 });
}

function buildCsvText(input: ArtifactInput, delimiter: "," | "\t"): string {
  if (input.rows !== undefined) {
    return Papa.unparse([...input.rows], { delimiter });
  }
  if (Array.isArray(input.data)) {
    return Papa.unparse([...input.data], { delimiter });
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
      return { name, mime, bytes: utf8Encoder.encode(jsonText), format };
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
      return { name, mime, bytes: utf8Encoder.encode(text), format };
    }
    case "csv":
    case "tsv": {
      const csvText = buildCsvText(input, format === "tsv" ? "\t" : ",");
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
      const bytes = buildXlsxBytes(normalizeXlsxSheets(input));
      return { name, mime, bytes, format };
    }
    case "pdf": {
      const bytes = await buildPdfBytes(input);
      return { name, mime, bytes, format };
    }
    case "docx": {
      const bytes = await buildDocxBytes(input);
      return { name, mime, bytes, format };
    }
    default: {
      const _exhaustive: never = format;
      throw new Error(`unsupported_artifact_format:${String(_exhaustive)}`);
    }
  }
}
