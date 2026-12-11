import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { zipEntries } from "../src/files/zip.js";
import { extractDocument } from "./support/domain.js";

const zip = (entries: Record<string, string | Uint8Array>) => Effect.runPromise(zipEntries(entries));
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const BROKEN_XML = "<root><open></root>";
const photo = (bytes: number) => {
  const noise = new Uint8Array(bytes);
  for (let at = 0; at < bytes; at += 65_536) crypto.getRandomValues(noise.subarray(at, Math.min(bytes, at + 65_536)));
  return noise;
};
const PAST_ENTRY_LIMIT = 10 * 1024 * 1024 + 1;

const paragraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const document = (body: string) => `<w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`;
const sheet = (...cells: string[]) =>
  `<worksheet><sheetData><row r="1">${cells.map((v, i) => `<c r="${String.fromCharCode(65 + i)}1" t="inlineStr"><is><t>${v}</t></is></c>`).join("")}</row></sheetData></worksheet>`;
const workbook = (...names: string[]) => `<workbook><sheets>${names.map((n) => `<sheet name="${n}"/>`).join("")}</sheets></workbook>`;
const sharedSheet = `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>`;

describe("reading Word documents", () => {
  it("reads the body text and ignores parts it does not need, however large", async () => {
    const bytes = await zip({
      "word/document.xml": document(paragraph("Quarterly plan")),
      "word/media/scan.jpg": photo(PAST_ENTRY_LIMIT),
    });
    expect((await extractDocument(bytes, "plan.docx", DOCX)).text).toBe("Quarterly plan");
  });

  it("fails on a document whose XML is broken, and says a missing body is missing", async () => {
    await expect(extractDocument(await zip({ "word/document.xml": BROKEN_XML }), "broken.docx", DOCX)).rejects.toMatchObject({
      _tag: "ExtractFailed",
    });
    await expect(extractDocument(await zip({ "word/styles.xml": "<styles/>" }), "empty.docx", DOCX)).rejects.toMatchObject({
      _tag: "ExtractFailed",
      detail: "invalid_docx_missing_document_xml",
    });
  });

  it("fails on bytes that are not an archive, without blaming a missing part", async () => {
    const notZip = new TextEncoder().encode("plain text pretending to be a document");
    const docx = await extractDocument(notZip, "fake.docx", DOCX).catch((error: unknown) => error);
    const xlsx = await extractDocument(notZip, "fake.xlsx", XLSX).catch((error: unknown) => error);
    expect(docx).toMatchObject({ _tag: "ExtractFailed" });
    expect(xlsx).toMatchObject({ _tag: "ExtractFailed" });
    expect((docx as { detail: string }).detail).not.toBe("invalid_docx_missing_document_xml");
    expect((xlsx as { detail: string }).detail).not.toBe("invalid_xlsx_missing_worksheets");
  });
});

describe("reading spreadsheets", () => {
  it("lists sheets in their numeric order with the workbook's names, escaping cell pipes and newlines", async () => {
    const bytes = await zip({
      "xl/workbook.xml": workbook("Summary", "Detail", "Archive"),
      "xl/worksheets/sheet10.xml": sheet("tenth"),
      "xl/worksheets/sheet2.xml": sheet("a|b", "line one\nline two"),
      "xl/worksheets/sheet1.xml": sheet("first"),
      "xl/media/logo.png": photo(PAST_ENTRY_LIMIT),
    });
    const read = await extractDocument(bytes, "book.xlsx", XLSX);
    expect(read.metadata).toMatchObject({ sheetCount: 3, sheets: ["Summary", "Detail", "Archive"] });
    expect(read.text).toBe(
      ["## Summary\n| first |\n| --- |", "## Detail\n| a\\|b | line one line two |\n| --- | --- |", "## Archive\n| tenth |\n| --- |"].join("\n\n"),
    );
  });

  it("fails when the shared strings, the workbook or a sheet is broken XML", async () => {
    const parts = { "xl/workbook.xml": workbook("Only"), "xl/sharedStrings.xml": "<sst><si><t>x</t></si></sst>", "xl/worksheets/sheet1.xml": sharedSheet };
    expect((await extractDocument(await zip(parts), "ok.xlsx", XLSX)).text).toBe("## Only\n| x |\n| --- |");
    for (const broken of ["xl/sharedStrings.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"]) {
      await expect(extractDocument(await zip({ ...parts, [broken]: BROKEN_XML }), "broken.xlsx", XLSX)).rejects.toMatchObject({
        _tag: "ExtractFailed",
      });
    }
  });
});
