import type ICAL from "ical.js";
import * as Effect from "effect/Effect";
import * as Csv from "effect/encoding/Csv";
import * as Xml from "effect/encoding/Xml";
import * as Stream from "effect/Stream";
import { runBounded } from "../lib/effect.js";
import { DOCX_MIME, extensionOf, isExplicitBinary, normalizeMime, XLSX_MIME } from "./mime.js";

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
const PDF_PAGE_CONCURRENCY = 4;
const MAX_OOXML_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_OOXML_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_SHEET_ROWS = 200;
const MAX_SHEET_COLS = 30;
const MAX_SHEETS = 10;
const MAX_CSV_ROWS = 500;
const MAX_CSV_COLS = 50;
const MAX_ICS_EVENTS = 200;
const MAX_ICS_DESCRIPTION_CHARS = 1000;

const utf8Decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: false });
const strictUtf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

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

function capText(text: string, maxChars = MAX_EXTRACTED_CHARS): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars), truncated: true };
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

async function extractPdf(bytes: Uint8Array): Promise<ExtractedDocument> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes.slice());
  try {
    const totalPages = pdf.numPages;
    const pagesToExtract = Math.min(totalPages, MAX_PDF_PAGES);
    const pageNumbers = Array.from({ length: pagesToExtract }, (_, idx) => idx + 1);

    const pageTexts = await runBounded(pageNumbers, PDF_PAGE_CONCURRENCY, async (pageNumber) => {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        return content.items
          .map((item) => ("str" in item ? `${item.str}${item.hasEOL ? "\n" : ""}` : ""))
          .join("");
      } finally {
        page.cleanup();
      }
    });

    const rawText = pageTexts
      .join("\n")
      .replace(/[^\S\n]+/g, " ")
      .replace(/ ?\n ?/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const capped = capText(rawText);
    const truncated = totalPages > MAX_PDF_PAGES || capped.truncated;
    return {
      kind: "pdf",
      text: capped.text,
      metadata: {
        pages: totalPages,
        extractedPages: pagesToExtract,
        ...(truncated ? { truncated: true } : {}),
      },
    };
  } finally {
    await pdf.cleanup(false);
    await pdf.loadingTask.destroy();
  }
}

function xmlLocalName(name: string): string {
  const idx = name.indexOf(":");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

async function forEachXmlEvent(
  xml: string,
  onEvent: (event: Xml.Event) => void,
): Promise<void> {
  await Effect.runPromise(
    Stream.make(xml).pipe(
      Stream.pipeThroughChannel(Xml.decodeString({ maxDepth: 64, maxTokenSize: 512 * 1024 })),
      Stream.runForEach((event) =>
        Effect.sync(() => {
          onEvent(event);
        }),
      ),
    ),
  );
}

async function extractWordXmlBlocks(
  xml: string,
): Promise<{ text: string; paragraphs: number; tables: number }> {
  const blocks: string[] = [];
  let paragraphs = 0;
  let tables = 0;

  let tableDepth = 0;
  let currentTableRows: string[][] = [];
  let inRow = false;
  let currentRowCells: string[] = [];
  let inCell = false;
  let currentCellParagraphs: string[] = [];
  const paragraphStack: string[][] = [];
  let textDepth = 0;

  await forEachXmlEvent(xml, (event) => {
    const activeParagraph = paragraphStack[paragraphStack.length - 1];
    if (event._tag === "StartElement") {
      const local = xmlLocalName(event.name);
      if (local === "tbl") {
        if (tableDepth === 0) currentTableRows = [];
        tableDepth += 1;
      } else if (local === "tr" && tableDepth === 1) {
        inRow = true;
        currentRowCells = [];
      } else if (local === "tc" && tableDepth === 1 && inRow) {
        inCell = true;
        currentCellParagraphs = [];
      } else if (local === "p") {
        paragraphStack.push([]);
      } else if (local === "t" && activeParagraph) {
        textDepth += 1;
      } else if (local === "tab" && activeParagraph) {
        activeParagraph.push("\t");
      } else if ((local === "br" || local === "cr") && activeParagraph) {
        activeParagraph.push("\n");
      }
    } else if (event._tag === "Text") {
      if (textDepth > 0 && activeParagraph) activeParagraph.push(event.text);
    } else if (event._tag === "EndElement") {
      const local = xmlLocalName(event.name);
      if (local === "t" && textDepth > 0) {
        textDepth -= 1;
      } else if (local === "p" && paragraphStack.length > 0) {
        const parts = paragraphStack.pop()!;
        const pText = parts.join("").replace(/[ \t]+\n/g, "\n").trim();
        if (pText) {
          if (tableDepth > 0 && inCell) {
            currentCellParagraphs.push(pText);
          } else if (tableDepth === 0) {
            paragraphs += 1;
            blocks.push(pText);
          }
        }
      } else if (local === "tc" && tableDepth === 1 && inCell) {
        inCell = false;
        currentRowCells.push(currentCellParagraphs.join(" "));
      } else if (local === "tr" && tableDepth === 1 && inRow) {
        inRow = false;
        if (currentRowCells.length > 0) currentTableRows.push(currentRowCells);
      } else if (local === "tbl" && tableDepth > 0) {
        tableDepth -= 1;
        if (tableDepth === 0 && currentTableRows.length > 0) {
          tables += 1;
          blocks.push(formatMarkdownTable(currentTableRows, MAX_SHEET_COLS));
        }
      }
    }
  });

  return { text: blocks.join("\n\n"), paragraphs, tables };
}

async function extractDocx(bytes: Uint8Array): Promise<ExtractedDocument> {
  const { unzipFiltered } = await import("./zip.js");
  const entries = await unzipFiltered(bytes, {
    acceptName: (name) =>
      name === "word/document.xml" ||
      /^word\/header\d+\.xml$/i.test(name) ||
      /^word\/footer\d+\.xml$/i.test(name),
    maxEntryBytes: MAX_OOXML_ENTRY_BYTES,
    maxTotalBytes: MAX_OOXML_TOTAL_BYTES,
  });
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
    const header = await extractWordXmlBlocks(utf8Decoder.decode(entries[name]!));
    if (header.text) sections.push(header.text);
  }

  const main = await extractWordXmlBlocks(utf8Decoder.decode(docEntry));
  if (main.text) sections.push(main.text);

  for (const name of footerNames) {
    const footer = await extractWordXmlBlocks(utf8Decoder.decode(entries[name]!));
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

async function parseSharedStrings(xml: string): Promise<string[]> {
  const strings: string[] = [];
  let inSi = false;
  let phoneticDepth = 0;
  let inT = false;
  let parts: string[] = [];

  await forEachXmlEvent(xml, (event) => {
    if (event._tag === "StartElement") {
      const local = xmlLocalName(event.name);
      if (local === "si") {
        inSi = true;
        parts = [];
      } else if (local === "rPh" && inSi) {
        phoneticDepth += 1;
      } else if (local === "t" && inSi && phoneticDepth === 0) {
        inT = true;
      }
    } else if (event._tag === "Text") {
      if (inT) parts.push(event.text);
    } else if (event._tag === "EndElement") {
      const local = xmlLocalName(event.name);
      if (local === "t") {
        inT = false;
      } else if (local === "rPh" && phoneticDepth > 0) {
        phoneticDepth -= 1;
      } else if (local === "si" && inSi) {
        inSi = false;
        phoneticDepth = 0;
        inT = false;
        strings.push(parts.join(""));
      }
    }
  });
  return strings;
}

async function parseWorkbookSheetNames(xml: string): Promise<string[]> {
  const names: string[] = [];
  await forEachXmlEvent(xml, (event) => {
    if (event._tag === "StartElement" && xmlLocalName(event.name) === "sheet") {
      const name = event.attributes["name"];
      if (name !== undefined) names.push(name);
    }
  });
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

async function parseWorksheetRows(
  xml: string,
  sharedStrings: readonly string[],
): Promise<{ rows: string[][]; totalRows: number; truncated: boolean }> {
  const rows: string[][] = [];
  let totalRows = 0;
  let truncated = false;

  let inRow = false;
  let skipRow = false;
  let rowCells: string[] = [];
  let fallbackCol = 0;
  let inCell = false;
  let cellCol = -1;
  let cellType = "";
  let inV = false;
  let inT = false;
  let valueParts: string[] = [];

  await forEachXmlEvent(xml, (event) => {
    if (event._tag === "StartElement") {
      const local = xmlLocalName(event.name);
      if (local === "row") {
        totalRows += 1;
        inRow = true;
        if (rows.length >= MAX_SHEET_ROWS) {
          truncated = true;
          skipRow = true;
        } else {
          skipRow = false;
          rowCells = [];
          fallbackCol = 0;
        }
      } else if (local === "c" && inRow && !skipRow) {
        const ref = event.attributes["r"];
        const colIdx = ref ? columnRefToIndex(ref) : fallbackCol;
        const targetCol = colIdx >= 0 ? colIdx : fallbackCol;
        fallbackCol = targetCol + 1;
        if (targetCol >= MAX_SHEET_COLS) {
          truncated = true;
          inCell = false;
          cellCol = -1;
        } else {
          inCell = true;
          cellCol = targetCol;
          cellType = event.attributes["t"] ?? "";
          valueParts = [];
        }
      } else if (inCell && local === "v") {
        inV = true;
      } else if (inCell && cellType === "inlineStr" && local === "t") {
        inT = true;
      }
    } else if (event._tag === "Text") {
      if (inV || inT) valueParts.push(event.text);
    } else if (event._tag === "EndElement") {
      const local = xmlLocalName(event.name);
      if (local === "v") {
        inV = false;
      } else if (local === "t") {
        inT = false;
      } else if (local === "c" && inCell) {
        inCell = false;
        inV = false;
        inT = false;
        const raw = valueParts.join("");
        let value = "";
        if (cellType === "s") {
          const idx = raw ? Number.parseInt(raw.trim(), 10) : -1;
          value = Number.isFinite(idx) && idx >= 0 ? (sharedStrings[idx] ?? "") : "";
        } else if (cellType === "inlineStr") {
          value = raw;
        } else if (cellType === "b") {
          value = raw.trim() === "1" ? "TRUE" : "FALSE";
        } else {
          value = raw;
        }
        while (rowCells.length < cellCol) {
          rowCells.push("");
        }
        rowCells[cellCol] = value;
      } else if (local === "row" && inRow) {
        inRow = false;
        if (!skipRow && rowCells.some((cell) => cell.trim().length > 0)) {
          rows.push(rowCells);
        }
      }
    }
  });

  return { rows, totalRows, truncated };
}

async function extractXlsx(bytes: Uint8Array): Promise<ExtractedDocument> {
  const { unzipFiltered } = await import("./zip.js");
  const entries = await unzipFiltered(bytes, {
    acceptName: (name) =>
      name === "xl/sharedStrings.xml" ||
      name === "xl/workbook.xml" ||
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(name),
    maxEntryBytes: MAX_OOXML_ENTRY_BYTES,
    maxTotalBytes: MAX_OOXML_TOTAL_BYTES,
  });

  const sheetPaths = Object.keys(entries)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => sheetNumberOf(a) - sheetNumberOf(b));

  if (sheetPaths.length === 0) {
    throw new Error("invalid_xlsx_missing_worksheets");
  }

  const sharedStringsEntry = entries["xl/sharedStrings.xml"];
  const sharedStrings = sharedStringsEntry
    ? await parseSharedStrings(utf8Decoder.decode(sharedStringsEntry))
    : [];

  const workbookEntry = entries["xl/workbook.xml"];
  const declaredNames = workbookEntry
    ? await parseWorkbookSheetNames(utf8Decoder.decode(workbookEntry))
    : [];

  const sections: string[] = [];
  const sheetNames: string[] = [];
  let totalRows = 0;
  let truncated = sheetPaths.length > MAX_SHEETS;

  const limit = Math.min(sheetPaths.length, MAX_SHEETS);
  for (let i = 0; i < limit; i++) {
    const path = sheetPaths[i]!;
    const sheetName = declaredNames[i] || `Sheet ${i + 1}`;
    sheetNames.push(sheetName);
    const parsed = await parseWorksheetRows(utf8Decoder.decode(entries[path]!), sharedStrings);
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

async function extractCsv(bytes: Uint8Array, isTsv: boolean): Promise<ExtractedDocument> {
  const raw = utf8Decoder.decode(bytes).replace(/^\uFEFF/, "");
  const delimiter = isTsv ? "\t" : ",";
  const collected = await Effect.runPromise(
    Stream.make(raw).pipe(
      Stream.pipeThroughChannel(Csv.decodeString({ delimiter, ignoreEmptyLines: true })),
      Stream.filter((row) => row.some((cell) => cell.trim().length > 0)),
      Stream.take(MAX_CSV_ROWS + 1),
      Stream.runCollect,
    ),
  );
  const allRows = [...collected].map((row) => row.map((cell) => String(cell ?? "")));
  const hitRowCap = allRows.length > MAX_CSV_ROWS;
  const visibleRows = hitRowCap ? allRows.slice(0, MAX_CSV_ROWS) : allRows;
  const rowCount = visibleRows.length;
  const colCount = visibleRows.reduce((max, row) => Math.max(max, row.length), 0);
  const truncated = hitRowCap || colCount > MAX_CSV_COLS;
  const table = formatMarkdownTable(visibleRows, MAX_CSV_COLS);
  const capped = capText(table);

  return {
    kind: "csv",
    text: capped.text,
    metadata: {
      rows: rowCount,
      columns: colCount,
      delimiter,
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

async function extractIcs(bytes: Uint8Array): Promise<ExtractedDocument> {
  const mod = await import("ical.js");
  const ical = mod.default ?? mod;
  const raw = utf8Decoder.decode(bytes);
  const jcal = ical.parse(raw);
  const root = new ical.Component(jcal);
  const vevents = root.getAllSubcomponents("vevent");

  const blocks: string[] = [];
  const eventsMeta: IcsEventSummary[] = [];

  const limit = Math.min(vevents.length, MAX_ICS_EVENTS);
  for (let i = 0; i < limit; i++) {
    const vevent = vevents[i]!;
    const event = new ical.Event(vevent);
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
