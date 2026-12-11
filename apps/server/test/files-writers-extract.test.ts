import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { Writers } from "../src/files/Writers.js";
import { inferFilename, isGzipTarBytes, isLikelyText } from "../src/files/downloaded-file.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { extractDocument, runtimeFor } from "./support/domain.js";

const testEnv = env as unknown as Env;
const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));

describe("downloaded files", () => {
  const url = new URL("https://files.example.com/download");

  it("takes the server's file name, decoding an RFC 5987 name, and keeps only a safe base name", () => {
    expect(inferFilename(undefined, 'attachment; filename="Q4 report.pdf"', url, "application/pdf")).toBe("Q4 report.pdf");
    expect(inferFilename(undefined, "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf", url, "application/pdf")).toBe("résumé.pdf");
    expect(inferFilename("../../etc/pass?wd", null, url, "text/plain")).toBe("pass_wd");
  });

  it("treats bytes as text only when they are NUL-free UTF-8", () => {
    expect(isLikelyText(new TextEncoder().encode("plain notes ✓"))).toBe(true);
    expect(isLikelyText(new Uint8Array([0x68, 0x00, 0x69]))).toBe(false);
    expect(isLikelyText(new Uint8Array([0xff, 0xfe, 0xfd]))).toBe(false);
  });

  it("unpacks a tarball only when the bytes are gzip, whatever the name says", () => {
    const gzip = new Uint8Array([0x1f, 0x8b, 0x08, 0x00]);
    expect(isGzipTarBytes(gzip, "site.tar.gz", "application/octet-stream")).toBe(true);
    expect(isGzipTarBytes(new TextEncoder().encode("not gzip"), "site.tgz", "application/gzip")).toBe(false);
  });
});

describe("generated files", () => {
  it("refuses a CSV with neither rows nor content", () =>
    inDO("writers-csv-empty@test", async (state) => {
      const failure = await runtimeFor(state).runPromise(Effect.flip(Writers.use((writers) => writers.generate({ name: "empty.csv", format: "csv" }))));
      expect(failure).toMatchObject({ _tag: "WriterFailed", detail: "csv_rows_or_content_required" });
    }));

  it("refuses a file too large to store", () =>
    inDO("writers-store@test", async (state) => {
      const tooBig = await runtimeFor(state).runPromise(
        Effect.flip(Writers.use((writers) => writers.createStored([{ name: "huge.txt", format: "text", content: "x".repeat(5 * 1024 * 1024) }], null))),
      );
      expect(tooBig).toMatchObject({ _tag: "FileTooLarge" });
    }));
});

function pdfWithSecondKid(kidsExtra: string): Uint8Array {
  const parts: string[] = [];
  const offsets: number[] = [0];
  let pos = 0;
  const push = (s: string) => { parts.push(s); pos += new TextEncoder().encode(s).byteLength; };
  const obj = (id: number, body: string) => { offsets[id] = pos; push(`${id} 0 obj\n${body}\nendobj\n`); };
  push("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [4 0 R ${kidsExtra}] /Count 2 >>`);
  obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const stream = "BT\n/F1 12 Tf\n72 720 Td\n(Page one) Tj\nET\n";
  obj(4, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>");
  obj(5, `<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  const xref = pos;
  push(`xref\n0 6\n0000000000 65535 f \n`);
  for (let i = 1; i < 6; i++) push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new TextEncoder().encode(parts.join(""));
}
describe("reading documents", () => {
  it("reads a PDF by its bytes even when its name and type say nothing", () =>
    inDO("extract-pdf-magic@test", async (state) => {
      const pdf = await runtimeFor(state).runPromise(
        Writers.use((writers) => writers.generate({ name: "q.pdf", format: "pdf", content: "Quarterly plan" })),
      );
      const read = await extractDocument(pdf.bytes, "upload", "application/octet-stream");
      expect(read.kind).toBe("pdf");
      expect(read.text).toContain("Quarterly plan");
    }));

  it("fails on a damaged PDF instead of reading it as empty or binary", async () => {
    const damaged = new TextEncoder().encode("%PDF-1.7\nthis is not a pdf body\n%%EOF");
    await expect(extractDocument(damaged, "broken.pdf", "application/pdf")).rejects.toMatchObject({ _tag: "ExtractFailed" });
    await expect(extractDocument(pdfWithSecondKid("99 0 R"), "missing-page.pdf", "application/pdf")).rejects.toMatchObject({
      _tag: "ExtractFailed",
    });
  });
});
