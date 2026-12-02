import { describe, expect, it } from "vitest";
import { readStoredFile } from "../src/runtime/tools";

describe("file_read on a stored file", () => {
  it("returns UTF-8 text as text", () => {
    expect(readStoredFile(new TextEncoder().encode("hello · world"))).toEqual({ binary: false, text: "hello · world" });
  });

  it("returns a PNG as binary with its pixel size, never its bytes", () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 1170);
    new DataView(png.buffer).setUint32(20, 2532);
    expect(readStoredFile(png)).toEqual({ binary: true, dimensions: { width: 1170, height: 2532 } });
  });

  it("returns a JPEG's size from its frame header", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0x00, 0x00]);
    expect(readStoredFile(jpeg)).toEqual({ binary: true, dimensions: { width: 640, height: 480 } });
  });

  it("treats invalid UTF-8 without an image header as binary with no size", () => {
    expect(readStoredFile(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe, 0x00, 0x01]))).toEqual({ binary: true, dimensions: {} });
  });
});
