import { describe, expect, it } from "vitest";
import { sniffImageDimensions } from "../src/files/file-model.js";
import { extractDocument as extractDocumentText } from "./support/domain.js";

describe("file_read on a stored file", () => {
  it("extracts UTF-8 text as text", async () => {
    const res = await extractDocumentText(
      new TextEncoder().encode("hello · world"),
      "note.txt",
      "text/plain",
    );
    expect(res).toEqual({ kind: "text", text: "hello · world" });
  });

  it("sniffs a PNG's pixel size and classifies it as binary", async () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 1170);
    new DataView(png.buffer).setUint32(20, 2532);
    expect(sniffImageDimensions(png)).toEqual({ width: 1170, height: 2532 });
    expect(await extractDocumentText(png, "photo.png", "image/png")).toEqual({
      kind: "binary",
      text: null,
    });
  });

  it("sniffs a JPEG's pixel size from its frame header", async () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0,
      0x02, 0x80, 0x03, 0x00, 0x00,
    ]);
    expect(sniffImageDimensions(jpeg)).toEqual({ width: 640, height: 480 });
    expect(await extractDocumentText(jpeg, "frame.jpg", "image/jpeg")).toEqual({
      kind: "binary",
      text: null,
    });
  });

  it("treats invalid UTF-8 without an image header as binary with no dimensions", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe, 0x00, 0x01]);
    expect(sniffImageDimensions(bytes)).toBeUndefined();
    expect(await extractDocumentText(bytes, "blob.bin", "application/octet-stream")).toEqual({
      kind: "binary",
      text: null,
    });
  });
});
