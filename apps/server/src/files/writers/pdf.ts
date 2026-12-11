import type { ExtractedDocument } from "../file-model.js";
import {
  formatCellText,
  parseMarkdownBlocks,
  type ArtifactInput,
  type CellScalar,
} from "./shared.js";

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

export async function buildPdfArtifact(
  input: ArtifactInput,
): Promise<{ readonly bytes: Uint8Array; readonly preExtracted: ExtractedDocument }> {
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
  const drawnLines: string[] = [];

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
      drawnLines.push(line);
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
        wrapLines(
          formatCellText(row[cIdx]),
          cellFont,
          fontSize,
          Math.max(24, colWidth - cellPadX * 2),
        ),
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

      const rowTextCells: string[] = [];
      for (let cIdx = 0; cIdx < colCount; cIdx++) {
        const lines = wrappedCells[cIdx]!;
        rowTextCells.push(lines.join(" "));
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
      drawnLines.push(rowTextCells.filter(Boolean).join(" "));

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

  const pageCount = pdfDoc.getPageCount();
  const bytes = await pdfDoc.save();
  return {
    bytes,
    preExtracted: {
      kind: "pdf",
      text: drawnLines.join("\n").trim(),
      metadata: {
        pages: pageCount,
        extractedPages: pageCount,
      },
    },
  };
}
