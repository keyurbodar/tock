import { unzipSync, type Unzipped } from "fflate";
import ICAL from "ical.js";
import Papa from "papaparse";

export type DocumentKind = "pdf" | "docx" | "xlsx" | "csv" | "ics" | "text" | "binary";

export interface IcsEventSummary {
  readonly summary: string;
  readonly start: string | null;
  readonly end: string | null;
  readonly location: string | null;
  readonly organizer: string | null;
  readonly attendees: readonly string[];
}

export type DocumentMetadataValue =
  | string
  | number
  | boolean
  | null
  | readonly string[]
  | readonly IcsEventSummary[];

export type DocumentMetadata = Record<string, DocumentMetadataValue>;

export interface ExtractedDocument {
  readonly kind: DocumentKind;
  readonly text: string | null;
  readonly metadata?: DocumentMetadata;
}

const MAX_EXTRACTED_CHARS = 128 * 1024;
const MAX_PDF_PAGES = 50;
const MAX_OOXML_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_OOXML_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_SHEET_ROWS = 200;
const MAX_SHEET_COLS = 30;
const MAX_SHEETS = 10;
const MAX_CSV_ROWS = 500;
const MAX_CSV_COLS = 50;
const MAX_ICS_EVENTS = 200;
const MAX_ICS_DESCRIPTION_CHARS = 1000;

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const BINARY_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
  "tif",
  "tiff",
  "heic",
  "heif",
  "mp3",
  "wav",
  "ogg",
  "flac",
  "m4a",
  "aac",
  "mp4",
  "mov",
  "webm",
  "avi",
  "mkv",
  "zip",
  "gz",
  "tgz",
  "tar",
  "bz2",
  "xz",
  "7z",
  "rar",
  "wasm",
  "exe",
  "dll",
  "so",
  "dylib",
  "bin",
  "dmg",
  "iso",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
]);

const BINARY_MIMES = new Set([
  "application/zip",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/wasm",
  "application/x-executable",
  "application/x-mach-binary",
  "application/x-dosexec",
  "application/vnd.microsoft.portable-executable",
]);

const utf8Decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: false });
const strictUtf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function normalizeMime(mime: string): string {
  return mime.split(";")[0]?.trim().toLowerCase() ?? "";
}

function hasPdfMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function isExplicitBinary(ext: string, cleanMime: string): boolean {
  if (BINARY_EXTENSIONS.has(ext)) return true;
  if (BINARY_MIMES.has(cleanMime)) return true;
  if (cleanMime.startsWith("image/") && cleanMime !== "image/svg+xml") return true;
  if (cleanMime.startsWith("audio/") || cleanMime.startsWith("video/") || cleanMime.startsWith("font/")) {
    return true;
  }
  return false;
}

function capText(text: string, maxChars = MAX_EXTRACTED_CHARS): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars), truncated: true };
}

function decodeXmlEntities(input: string): string {
  return input.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g, (match, hex, dec, named) => {
    if (hex) {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (dec) {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    switch (named) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default:
        return match;
    }
  });
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function formatMarkdownTable(rows: readonly (readonly string[])[], maxCols: number): string {
  const colCount = Math.min(
    maxCols,
    rows.reduce((max, row) => Math.max(max, row.length), 0),
  );
  if (rows.length === 0 || colCount === 0) return "";

  const padRow = (row: readonly string[]): string => {
    const cells: string[] = [];
    for (let i = 0; i < colCount; i++) {
      cells.push(escapeMarkdownCell(row[i] ?? ""));
    }
    return `| ${cells.join(" | ")} |`;
  };

  const lines: string[] = [
    padRow(rows[0]!),
    `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`,
  ];
  for (let i = 1; i < rows.length; i++) {
    lines.push(padRow(rows[i]!));
  }
  return lines.join("\n");
}

function unzipFiltered(bytes: Uint8Array, acceptName: (name: string) => boolean): Unzipped {
  let totalDecompressed = 0;
  let sizeViolation: string | null = null;
  const entries = unzipSync(bytes, {
    filter: (file) => {
      if (sizeViolation !== null || !acceptName(file.name)) return false;
      if (file.originalSize > MAX_OOXML_ENTRY_BYTES) {
        sizeViolation = `ooxml_entry_too_large:${file.name}`;
        return false;
      }
      if (totalDecompressed + file.originalSize > MAX_OOXML_TOTAL_BYTES) {
        sizeViolation = "ooxml_total_xml_too_large";
        return false;
      }
      totalDecompressed += file.originalSize;
      return true;
    },
  });
  if (sizeViolation !== null) {
    throw new Error(sizeViolation);
  }
  return entries;
}

async function extractPdf(bytes: Uint8Array): Promise<ExtractedDocument> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes.slice());
  try {
    const totalPages = pdf.numPages;
    const pagesToExtract = Math.min(totalPages, MAX_PDF_PAGES);
    let rawText: string;
    let extractedPages = pagesToExtract;
    let truncated = totalPages > MAX_PDF_PAGES;

    if (totalPages <= MAX_PDF_PAGES) {
      const result = await extractText(pdf, { mergePages: true });
      rawText = result.text;
    } else {
      const pageTexts: string[] = [];
      let charBudget = 0;
      extractedPages = 0;
      for (let pageNumber = 1; pageNumber <= pagesToExtract; pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        try {
          const content = await page.getTextContent();
          const pageText = content.items
            .map((item) => ("str" in item ? `${item.str}${item.hasEOL ? "\n" : ""}` : ""))
            .join("");
          pageTexts.push(pageText);
          charBudget += pageText.length;
          extractedPages = pageNumber;
        } finally {
          page.cleanup();
        }
        if (charBudget >= MAX_EXTRACTED_CHARS) {
          truncated = true;
          break;
        }
      }
      rawText = pageTexts
        .join("\n")
        .replace(/[^\S\n]+/g, " ")
        .replace(/ ?\n ?/g, "\n")
        .replace(/\n{3,}/g, "\n\n");
    }

    const capped = capText(rawText.trim());
    return {
      kind: "pdf",
      text: capped.text,
      metadata: {
        pages: totalPages,
        extractedPages,
        ...(truncated || capped.truncated ? { truncated: true } : {}),
      },
    };
  } finally {
    await pdf.cleanup(false);
    await pdf.loadingTask.destroy();
  }
}

function extractParagraphText(paragraphXml: string): string {
  const normalized = paragraphXml
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n");
  const parts: string[] = [];
  for (const match of normalized.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|\t|\n/g)) {
    if (match[1] !== undefined) {
      parts.push(decodeXmlEntities(match[1]));
    } else {
      parts.push(match[0]);
    }
  }
  return parts.join("").replace(/[ \t]+\n/g, "\n").trim();
}

function extractWordXmlBlocks(xml: string): { text: string; paragraphs: number; tables: number } {
  const blocks: string[] = [];
  let paragraphs = 0;
  let tables = 0;

  const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const content = bodyMatch ? bodyMatch[1]! : xml;

  const tokenRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  for (const match of content.matchAll(tokenRe)) {
    const token = match[0];
    if (token.startsWith("<w:tbl")) {
      const tableRows: string[][] = [];
      for (const rowMatch of token.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)) {
        const cells: string[] = [];
        for (const cellMatch of rowMatch[1]!.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
          const cellParagraphs: string[] = [];
          for (const pMatch of cellMatch[1]!.matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)) {
            const pText = extractParagraphText(pMatch[0]);
            if (pText) cellParagraphs.push(pText);
          }
          cells.push(cellParagraphs.join(" "));
        }
        if (cells.length > 0) tableRows.push(cells);
      }
      if (tableRows.length > 0) {
        tables += 1;
        blocks.push(formatMarkdownTable(tableRows, MAX_SHEET_COLS));
      }
    } else {
      const pText = extractParagraphText(token);
      if (pText) {
        paragraphs += 1;
        blocks.push(pText);
      }
    }
  }

  return { text: blocks.join("\n\n"), paragraphs, tables };
}

function extractDocx(bytes: Uint8Array): ExtractedDocument {
  const entries = unzipFiltered(
    bytes,
    (name) =>
      name === "word/document.xml" ||
      /^word\/header\d+\.xml$/i.test(name) ||
      /^word\/footer\d+\.xml$/i.test(name),
  );
  const docEntry = entries["word/document.xml"];
  if (!docEntry) {
    throw new Error("invalid_docx_missing_document_xml");
  }

  const headerNames = Object.keys(entries)
    .filter((name) => /^word\/header\d+\.xml$/i.test(name))
    .sort();
  const footerNames = Object.keys(entries)
    .filter((name) => /^word\/footer\d+\.xml$/i.test(name))
    .sort();

  const sections: string[] = [];
  for (const name of headerNames) {
    const header = extractWordXmlBlocks(utf8Decoder.decode(entries[name]!));
    if (header.text) sections.push(header.text);
  }

  const main = extractWordXmlBlocks(utf8Decoder.decode(docEntry));
  if (main.text) sections.push(main.text);

  for (const name of footerNames) {
    const footer = extractWordXmlBlocks(utf8Decoder.decode(entries[name]!));
    if (footer.text) sections.push(footer.text);
  }

  const capped = capText(sections.join("\n\n").trim());
  return {
    kind: "docx",
    text: capped.text,
    metadata: {
      paragraphs: main.paragraphs,
      tables: main.tables,
      ...(capped.truncated ? { truncated: true } : {}),
    },
  };
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  for (const siMatch of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const parts: string[] = [];
    for (const tMatch of siMatch[1]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
      parts.push(decodeXmlEntities(tMatch[1]!));
    }
    strings.push(parts.join(""));
  }
  return strings;
}

function parseWorkbookSheetNames(xml: string): string[] {
  const names: string[] = [];
  for (const match of xml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"[^>]*\/?>/g)) {
    names.push(decodeXmlEntities(match[1]!));
  }
  return names;
}

function columnRefToIndex(ref: string): number {
  const letters = ref.match(/^[A-Za-z]+/)?.[0]?.toUpperCase();
  if (!letters) return -1;
  let index = 0;
  for (let i = 0; i < letters.length; i++) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1;
}

function sheetNumberOf(path: string): number {
  const m = path.match(/sheet(\d+)\.xml$/i);
  return m ? Number.parseInt(m[1]!, 10) : Number.MAX_SAFE_INTEGER;
}

function parseWorksheetRows(
  xml: string,
  sharedStrings: readonly string[],
): { rows: string[][]; totalRows: number; truncated: boolean } {
  const rows: string[][] = [];
  let totalRows = 0;
  let truncated = false;

  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    totalRows += 1;
    if (rows.length >= MAX_SHEET_ROWS) {
      truncated = true;
      continue;
    }

    const rowCells: string[] = [];
    let fallbackCol = 0;
    for (const cellMatch of rowMatch[1]!.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1]!;
      const body = cellMatch[2]!;
      const refMatch = attrs.match(/\br="([^"]+)"/);
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const colIdx = refMatch ? columnRefToIndex(refMatch[1]!) : fallbackCol;
      const targetCol = colIdx >= 0 ? colIdx : fallbackCol;
      fallbackCol = targetCol + 1;

      if (targetCol >= MAX_SHEET_COLS) {
        truncated = true;
        continue;
      }

      const cellType = typeMatch?.[1] ?? "";
      let value = "";
      if (cellType === "s") {
        const idxStr = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
        const idx = idxStr !== undefined ? Number.parseInt(idxStr.trim(), 10) : -1;
        value = Number.isFinite(idx) && idx >= 0 ? (sharedStrings[idx] ?? "") : "";
      } else if (cellType === "inlineStr") {
        const parts: string[] = [];
        for (const tMatch of body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
          parts.push(decodeXmlEntities(tMatch[1]!));
        }
        value = parts.join("");
      } else if (cellType === "b") {
        const raw = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1]?.trim();
        value = raw === "1" ? "TRUE" : "FALSE";
      } else {
        const raw = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
        value = raw !== undefined ? decodeXmlEntities(raw) : "";
      }

      while (rowCells.length < targetCol) {
        rowCells.push("");
      }
      rowCells[targetCol] = value;
    }

    if (rowCells.some((cell) => cell.trim().length > 0)) {
      rows.push(rowCells);
    }
  }

  return { rows, totalRows, truncated };
}

function extractXlsx(bytes: Uint8Array): ExtractedDocument {
  const entries = unzipFiltered(
    bytes,
    (name) =>
      name === "xl/sharedStrings.xml" ||
      name === "xl/workbook.xml" ||
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(name),
  );

  const sheetPaths = Object.keys(entries)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => sheetNumberOf(a) - sheetNumberOf(b));

  if (sheetPaths.length === 0) {
    throw new Error("invalid_xlsx_missing_worksheets");
  }

  const sharedStringsEntry = entries["xl/sharedStrings.xml"];
  const sharedStrings = sharedStringsEntry ? parseSharedStrings(utf8Decoder.decode(sharedStringsEntry)) : [];

  const workbookEntry = entries["xl/workbook.xml"];
  const declaredNames = workbookEntry ? parseWorkbookSheetNames(utf8Decoder.decode(workbookEntry)) : [];

  const sections: string[] = [];
  const sheetNames: string[] = [];
  let totalRows = 0;
  let truncated = sheetPaths.length > MAX_SHEETS;

  const limit = Math.min(sheetPaths.length, MAX_SHEETS);
  for (let i = 0; i < limit; i++) {
    const path = sheetPaths[i]!;
    const sheetName = declaredNames[i] || `Sheet ${i + 1}`;
    sheetNames.push(sheetName);
    const parsed = parseWorksheetRows(utf8Decoder.decode(entries[path]!), sharedStrings);
    totalRows += parsed.totalRows;
    if (parsed.truncated) truncated = true;
    const table = formatMarkdownTable(parsed.rows, MAX_SHEET_COLS);
    if (table) {
      sections.push(`## ${sheetName}\n${table}`);
    }
  }

  const capped = capText(sections.join("\n\n").trim());
  return {
    kind: "xlsx",
    text: capped.text,
    metadata: {
      sheetCount: sheetPaths.length,
      sheets: sheetNames,
      totalRows,
      ...(truncated || capped.truncated ? { truncated: true } : {}),
    },
  };
}

function extractCsv(bytes: Uint8Array, isTsv: boolean): ExtractedDocument {
  const raw = utf8Decoder.decode(bytes).replace(/^\uFEFF/, "");
  const parsed = Papa.parse<string[]>(raw, {
    skipEmptyLines: "greedy",
    ...(isTsv ? { delimiter: "\t" } : {}),
  });

  const allRows = parsed.data.map((row) => row.map((cell) => String(cell ?? "")));
  const rowCount = allRows.length;
  const colCount = allRows.reduce((max, row) => Math.max(max, row.length), 0);
  const truncated = rowCount > MAX_CSV_ROWS || colCount > MAX_CSV_COLS;
  const visibleRows = allRows.slice(0, MAX_CSV_ROWS);
  const table = formatMarkdownTable(visibleRows, MAX_CSV_COLS);
  const capped = capText(table);

  return {
    kind: "csv",
    text: capped.text,
    metadata: {
      rows: rowCount,
      columns: colCount,
      delimiter: parsed.meta.delimiter,
      ...(truncated || capped.truncated ? { truncated: true } : {}),
    },
  };
}

function formatIcalAddress(prop: ICAL.Property): string {
  const rawVal = prop.getFirstValue();
  const address = typeof rawVal === "string" ? rawVal.replace(/^mailto:/i, "").trim() : "";
  const cn = prop.getParameter("cn");
  const cnText = typeof cn === "string" ? cn.trim() : "";
  const partstat = prop.getParameter("partstat");
  const statusText = typeof partstat === "string" && partstat.trim() ? ` (${partstat.trim()})` : "";
  if (cnText && address) return `${cnText} <${address}>${statusText}`;
  return `${cnText || address}${statusText}`.trim();
}

function extractIcs(bytes: Uint8Array): ExtractedDocument {
  const raw = utf8Decoder.decode(bytes);
  const jcal = ICAL.parse(raw);
  const root = new ICAL.Component(jcal);
  const vevents = root.getAllSubcomponents("vevent");

  const blocks: string[] = [];
  const eventsMeta: IcsEventSummary[] = [];

  const limit = Math.min(vevents.length, MAX_ICS_EVENTS);
  for (let i = 0; i < limit; i++) {
    const vevent = vevents[i]!;
    const event = new ICAL.Event(vevent);
    const summary = event.summary?.trim() || "(Untitled event)";
    const start = event.startDate ? event.startDate.toString() : null;
    const end = event.endDate ? event.endDate.toString() : null;
    const location = event.location?.trim() || null;

    const organizerProp = vevent.getFirstProperty("organizer");
    const organizer = organizerProp ? formatIcalAddress(organizerProp) || null : null;

    const attendees = vevent
      .getAllProperties("attendee")
      .map((prop) => formatIcalAddress(prop))
      .filter((entry) => entry.length > 0);

    const description = event.description?.trim().slice(0, MAX_ICS_DESCRIPTION_CHARS) || null;

    eventsMeta.push({ summary, start, end, location, organizer, attendees });

    const lines: string[] = [`Event: ${summary}`];
    if (start) lines.push(`Start: ${start}`);
    if (end) lines.push(`End: ${end}`);
    if (location) lines.push(`Location: ${location}`);
    if (organizer) lines.push(`Organizer: ${organizer}`);
    if (attendees.length > 0) lines.push(`Attendees: ${attendees.join(", ")}`);
    if (description) lines.push(`Description: ${description}`);
    blocks.push(lines.join("\n"));
  }

  const capped = capText(blocks.join("\n\n"));
  return {
    kind: "ics",
    text: capped.text,
    metadata: {
      eventCount: vevents.length,
      events: eventsMeta,
      ...(vevents.length > MAX_ICS_EVENTS || capped.truncated ? { truncated: true } : {}),
    },
  };
}

function extractPlainText(bytes: Uint8Array): ExtractedDocument {
  if (bytes.includes(0)) {
    return { kind: "binary", text: null };
  }
  try {
    const decoded = strictUtf8Decoder.decode(bytes);
    const capped = capText(decoded);
    return {
      kind: "text",
      text: capped.text,
      ...(capped.truncated ? { metadata: { truncated: true } } : {}),
    };
  } catch {
    return { kind: "binary", text: null };
  }
}

export async function extractDocumentText(
  bytes: Uint8Array,
  name: string,
  mime: string,
): Promise<ExtractedDocument> {
  const ext = extensionOf(name);
  const cleanMime = normalizeMime(mime);

  if (ext === "pdf" || cleanMime === "application/pdf" || hasPdfMagic(bytes)) {
    return extractPdf(bytes);
  }
  if (ext === "docx" || cleanMime === DOCX_MIME) {
    return extractDocx(bytes);
  }
  if (ext === "xlsx" || cleanMime === XLSX_MIME) {
    return extractXlsx(bytes);
  }
  if (
    ext === "csv" ||
    ext === "tsv" ||
    cleanMime === "text/csv" ||
    cleanMime === "text/tab-separated-values"
  ) {
    return extractCsv(bytes, ext === "tsv" || cleanMime === "text/tab-separated-values");
  }
  if (ext === "ics" || cleanMime === "text/calendar") {
    return extractIcs(bytes);
  }
  if (isExplicitBinary(ext, cleanMime)) {
    return { kind: "binary", text: null };
  }
  return extractPlainText(bytes);
}
