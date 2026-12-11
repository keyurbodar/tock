import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Xml from "effect/encoding/Xml";
import * as Stream from "effect/Stream";
import type { ExtractedDocument } from "./file-model.js";
import type { UnzipFilteredOptions } from "./zip.js";

const MAX_EXTRACTED_CHARS = 128 * 1024;
const MAX_OOXML_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_OOXML_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_SHEET_ROWS = 200;
const MAX_SHEET_COLS = 30;
const MAX_SHEETS = 10;

const utf8Decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: false });

/** A document the extractor could not read; the message is the reason. */
export class ExtractFailed extends Schema.TaggedError<ExtractFailed>()("ExtractFailed", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export const extractFailed = (cause: unknown): ExtractFailed =>
  new ExtractFailed({
    detail: Predicate.isObject(cause) && typeof cause.message === "string" ? cause.message : String(cause),
  });

/** Reads the selected ZIP entries; the ZIP codec loads only when an Office document is first read. */
const unzip = (bytes: Uint8Array, opts: UnzipFilteredOptions) =>
  Effect.tryPromise({
    try: () => import("./zip.js").then((zip) => zip.unzipFiltered(bytes, opts)),
    catch: extractFailed,
  });

export function capText(text: string, maxChars = MAX_EXTRACTED_CHARS): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars), truncated: true };
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

export function formatMarkdownTable(rows: readonly (readonly string[])[], maxCols: number): string {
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

function xmlLocalName(name: string): string {
  const idx = name.indexOf(":");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function forEachXmlEvent(xml: string, onEvent: (event: Xml.Event) => void): Effect.Effect<void, ExtractFailed> {
  return Stream.make(xml).pipe(
    Stream.pipeThroughChannel(Xml.decodeString({ maxDepth: 64, maxTokenSize: 512 * 1024 })),
    Stream.runForEach((event) => Effect.sync(() => onEvent(event))),
    Effect.mapError(extractFailed),
  );
}

function extractWordXmlBlocks(
  xml: string,
): Effect.Effect<{ text: string; paragraphs: number; tables: number }, ExtractFailed> {
  return Effect.gen(function* () {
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

    yield* forEachXmlEvent(xml, (event) => {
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
  });
}

export function extractDocx(bytes: Uint8Array): Effect.Effect<ExtractedDocument, ExtractFailed> {
  return Effect.gen(function* () {
    const entries = yield* unzip(bytes, {
      acceptName: (name) =>
        name === "word/document.xml" ||
        /^word\/header\d+\.xml$/i.test(name) ||
        /^word\/footer\d+\.xml$/i.test(name),
      maxEntryBytes: MAX_OOXML_ENTRY_BYTES,
      maxTotalBytes: MAX_OOXML_TOTAL_BYTES,
    });
    const docEntry = entries["word/document.xml"];
    if (!docEntry) {
      return yield* new ExtractFailed({ detail: "invalid_docx_missing_document_xml" });
    }

    const headerNames = Object.keys(entries)
      .filter((name) => /^word\/header\d+\.xml$/i.test(name))
      .sort();
    const footerNames = Object.keys(entries)
      .filter((name) => /^word\/footer\d+\.xml$/i.test(name))
      .sort();

    const sections: string[] = [];
    for (const name of headerNames) {
      const header = yield* extractWordXmlBlocks(utf8Decoder.decode(entries[name]!));
      if (header.text) sections.push(header.text);
    }

    const main = yield* extractWordXmlBlocks(utf8Decoder.decode(docEntry));
    if (main.text) sections.push(main.text);

    for (const name of footerNames) {
      const footer = yield* extractWordXmlBlocks(utf8Decoder.decode(entries[name]!));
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
  });
}

function parseSharedStrings(xml: string): Effect.Effect<string[], ExtractFailed> {
  return Effect.gen(function* () {
    const strings: string[] = [];
    let inSi = false;
    let phoneticDepth = 0;
    let inT = false;
    let parts: string[] = [];

    yield* forEachXmlEvent(xml, (event) => {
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
  });
}

function parseWorkbookSheetNames(xml: string): Effect.Effect<string[], ExtractFailed> {
  return Effect.gen(function* () {
    const names: string[] = [];
    yield* forEachXmlEvent(xml, (event) => {
      if (event._tag === "StartElement" && xmlLocalName(event.name) === "sheet") {
        const name = event.attributes["name"];
        if (name !== undefined) names.push(name);
      }
    });
    return names;
  });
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
): Effect.Effect<{ rows: string[][]; totalRows: number; truncated: boolean }, ExtractFailed> {
  return Effect.gen(function* () {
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

    yield* forEachXmlEvent(xml, (event) => {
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
  });
}

export function extractXlsx(bytes: Uint8Array): Effect.Effect<ExtractedDocument, ExtractFailed> {
  return Effect.gen(function* () {
    const entries = yield* unzip(bytes, {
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
      return yield* new ExtractFailed({ detail: "invalid_xlsx_missing_worksheets" });
    }

    const sharedStringsEntry = entries["xl/sharedStrings.xml"];
    const sharedStrings = sharedStringsEntry
      ? yield* parseSharedStrings(utf8Decoder.decode(sharedStringsEntry))
      : [];

    const workbookEntry = entries["xl/workbook.xml"];
    const declaredNames = workbookEntry
      ? yield* parseWorkbookSheetNames(utf8Decoder.decode(workbookEntry))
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
      const parsed = yield* parseWorksheetRows(utf8Decoder.decode(entries[path]!), sharedStrings);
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
  });
}
