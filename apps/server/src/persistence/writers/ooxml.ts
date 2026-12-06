import type { Zippable } from "fflate";
import { escapeXml } from "../../lib/text.js";
import type { ExtractedDocument } from "../documents.js";
import {
  formatCellText,
  formatMarkdownTable,
  parseMarkdownBlocks,
  type ArtifactInput,
  type ArtifactSheet,
  type CellScalar,
} from "./shared.js";

const utf8Encoder = new TextEncoder();
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const DOC_RELS_BASE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const relXml = (id: string, kind: string, target: string) =>
  `<Relationship Id="${id}" Type="${DOC_RELS_BASE}/${kind}" Target="${target}"/>`;
const relsDoc = (items: readonly string[]) =>
  `${XML_DECL}<Relationships xmlns="${RELS_NS}">${items.join("")}</Relationships>`;
const contentTypesDoc = (overrides: readonly string[]) =>
  `${XML_DECL}<Types xmlns="${CONTENT_TYPES_NS}">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>${overrides.join("")}</Types>`;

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

function escapeOoxml(value: string): string {
  return escapeXml(stripInvalidXmlChars(value));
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

export async function buildXlsxArtifact(
  sheets: readonly ArtifactSheet[],
): Promise<{ readonly bytes: Uint8Array; readonly preExtracted: ExtractedDocument }> {
  if (sheets.length === 0) {
    throw new Error("xlsx_sheets_required");
  }
  const { strToU8, zipSync } = await import("fflate");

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
    rows: [...(sheet.headers ? [sheet.headers] : []), ...sheet.rows],
  }));

  const archive: Zippable = {};
  const sheetOverrides: string[] = [];
  const workbookRels: string[] = [];
  const workbookSheets: string[] = [];
  const extractedSections: string[] = [];
  let totalRows = 0;

  for (let sIdx = 0; sIdx < normalizedSheets.length; sIdx++) {
    const sheetNum = sIdx + 1;
    const sheet = normalizedSheets[sIdx]!;
    const rowXmls: string[] = [];
    const textRows: string[][] = [];

    for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
      const row = sheet.rows[rIdx]!;
      const rowNum = rIdx + 1;
      const cellXmls: string[] = [];
      const textRow: string[] = [];

      for (let cIdx = 0; cIdx < row.length; cIdx++) {
        const val = row[cIdx];
        if (val === null || val === undefined) {
          textRow.push("");
          continue;
        }
        const cellRef = `${columnIndexToRef(cIdx)}${rowNum}`;
        if (typeof val === "number" && Number.isFinite(val)) {
          cellXmls.push(`<c r="${cellRef}"><v>${val}</v></c>`);
          textRow.push(String(val));
        } else if (typeof val === "boolean") {
          cellXmls.push(`<c r="${cellRef}" t="b"><v>${val ? 1 : 0}</v></c>`);
          textRow.push(val ? "TRUE" : "FALSE");
        } else {
          const text = String(val);
          textRow.push(text);
          if (text.length === 0) continue;
          const ssIdx = internString(text);
          cellXmls.push(`<c r="${cellRef}" t="s"><v>${ssIdx}</v></c>`);
        }
      }

      if (cellXmls.length > 0) {
        rowXmls.push(`<row r="${rowNum}">${cellXmls.join("")}</row>`);
        totalRows += 1;
      }
      if (textRow.some((cell) => cell.trim().length > 0)) {
        textRows.push(textRow);
      }
    }

    const tableMd = formatMarkdownTable(textRows);
    if (tableMd) extractedSections.push(`## ${sheet.name}\n${tableMd}`);

    archive[`xl/worksheets/sheet${sheetNum}.xml`] = strToU8(
      `${XML_DECL}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXmls.join("")}</sheetData></worksheet>`,
    );
    sheetOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
    workbookRels.push(relXml(`rId${sheetNum}`, "worksheet", `worksheets/sheet${sheetNum}.xml`));
    workbookSheets.push(
      `<sheet name="${escapeOoxml(sheet.name)}" sheetId="${sheetNum}" r:id="rId${sheetNum}"/>`,
    );
  }

  workbookRels.push(
    relXml(`rId${normalizedSheets.length + 1}`, "sharedStrings", "sharedStrings.xml"),
    relXml(`rId${normalizedSheets.length + 2}`, "styles", "styles.xml"),
  );

  const siXml = sharedStrings
    .map((text) => {
      const preserve = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : "";
      return `<si><t${preserve}>${escapeOoxml(text)}</t></si>`;
    })
    .join("");

  archive["[Content_Types].xml"] = strToU8(
    contentTypesDoc([
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`,
      `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>`,
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`,
      ...sheetOverrides,
    ]),
  );
  archive["_rels/.rels"] = strToU8(relsDoc([relXml("rId1", "officeDocument", "xl/workbook.xml")]));
  archive["xl/workbook.xml"] = strToU8(
    `${XML_DECL}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${DOC_RELS_BASE}"><sheets>${workbookSheets.join("")}</sheets></workbook>`,
  );
  archive["xl/_rels/workbook.xml.rels"] = strToU8(relsDoc(workbookRels));
  archive["xl/sharedStrings.xml"] = strToU8(
    `${XML_DECL}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${siXml}</sst>`,
  );
  archive["xl/styles.xml"] = strToU8(
    `${XML_DECL}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
      `<fills count="1"><fill><patternFill patternType="none"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`,
  );

  return {
    bytes: zipSync(archive, { level: 1 }),
    preExtracted: {
      kind: "xlsx",
      text: extractedSections.join("\n\n").trim(),
      metadata: {
        sheetCount: normalizedSheets.length,
        sheets: normalizedSheets.map((s) => s.name),
        totalRows,
      },
    },
  };
}

function docxParagraphXml(
  text: string,
  opts?: { readonly style?: string; readonly bold?: boolean },
): string {
  const pPr = opts?.style ? `<w:pPr><w:pStyle w:val="${opts.style}"/></w:pPr>` : "";
  const rPr = opts?.bold ? "<w:rPr><w:b/></w:rPr>" : "";
  const preserve = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : "";
  return `<w:p>${pPr}<w:r>${rPr}<w:t${preserve}>${escapeOoxml(text)}</w:t></w:r></w:p>`;
}

export async function buildDocxArtifact(
  input: ArtifactInput,
): Promise<{ readonly bytes: Uint8Array; readonly preExtracted: ExtractedDocument }> {
  const { zipSync } = await import("fflate");
  const bodyParts: string[] = [];
  const extractedBlocks: string[] = [];
  let paragraphs = 0;
  let tables = 0;

  if (input.title?.trim()) {
    const title = input.title.trim();
    bodyParts.push(docxParagraphXml(title, { style: "Title", bold: true }));
    extractedBlocks.push(title);
    paragraphs += 1;
  }

  for (const block of parseMarkdownBlocks(input.markdown ?? input.content ?? "")) {
    switch (block.kind) {
      case "heading": {
        const style = block.level === 1 ? "Heading1" : block.level === 2 ? "Heading2" : "Heading3";
        bodyParts.push(docxParagraphXml(block.text, { style, bold: true }));
        extractedBlocks.push(block.text);
        paragraphs += 1;
        break;
      }
      case "bullet": {
        const bulletText = `• ${block.text}`;
        bodyParts.push(docxParagraphXml(bulletText));
        extractedBlocks.push(bulletText);
        paragraphs += 1;
        break;
      }
      case "paragraph": {
        bodyParts.push(docxParagraphXml(block.text));
        extractedBlocks.push(block.text);
        paragraphs += 1;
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

    const textRows = allRows.map((row) =>
      Array.from({ length: colCount }, (_, cIdx) => formatCellText(row[cIdx])),
    );
    const tableMd = formatMarkdownTable(textRows);
    if (tableMd) {
      extractedBlocks.push(tableMd);
      tables += 1;
    }

    const rowsXml = allRows
      .map((row, rIdx) => {
        const isHeader = Boolean(table.headers) && rIdx === 0;
        const trPr = isHeader ? "<w:trPr><w:tblHeader/></w:trPr>" : "";
        const cellsXml = Array.from(
          { length: colCount },
          (_, cIdx) => `<w:tc>${docxParagraphXml(formatCellText(row[cIdx]), { bold: isHeader })}</w:tc>`,
        ).join("");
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

  if (bodyParts.length === 0) bodyParts.push(docxParagraphXml(""));

  const bytes = zipSync(
    {
      "[Content_Types].xml": utf8Encoder.encode(
        contentTypesDoc([
          `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>`,
          `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>`,
        ]),
      ),
      "_rels/.rels": utf8Encoder.encode(relsDoc([relXml("rId1", "officeDocument", "word/document.xml")])),
      "word/_rels/document.xml.rels": utf8Encoder.encode(relsDoc([relXml("rId1", "styles", "styles.xml")])),
      "word/styles.xml": utf8Encoder.encode(
        `${XML_DECL}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
          `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>` +
          `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>` +
          `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>` +
          `<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style></w:styles>`,
      ),
      "word/document.xml": utf8Encoder.encode(
        `${XML_DECL}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyParts.join("")}<w:sectPr/></w:body></w:document>`,
      ),
    },
    { level: 1 },
  );

  return {
    bytes,
    preExtracted: {
      kind: "docx",
      text: extractedBlocks.join("\n\n").trim(),
      metadata: { paragraphs, tables },
    },
  };
}
