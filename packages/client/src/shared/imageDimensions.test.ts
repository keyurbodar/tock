import { describe, expect, it } from "vitest";

import { readImageDimensions } from "./imageDimensions";

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const be16 = (value: number) => [value >> 8, value & 0xff];
const be32 = (value: number) => [...be16(value >>> 16), ...be16(value & 0xffff)];
const le16 = (value: number) => [value & 0xff, value >> 8];
const le24 = (value: number) => [value & 0xff, (value >> 8) & 0xff, value >> 16];
const le32 = (value: number) => [...le16(value & 0xffff), ...le16(value >>> 16)];

function png(width: number, height: number): Uint8Array {
  return Uint8Array.from([0x89, ...ascii("PNG\r\n\x1a\n"), ...be32(13), ...ascii("IHDR"), ...be32(width), ...be32(height), 8, 6, 0, 0, 0]);
}

function gif(width: number, height: number): Uint8Array {
  return Uint8Array.from([...ascii("GIF89a"), ...le16(width), ...le16(height), 0, 0, 0]);
}

function webp(chunk: string, payload: number[]): Uint8Array {
  return Uint8Array.from([...ascii("RIFF"), ...le32(4 + 8 + payload.length), ...ascii("WEBP"), ...ascii(chunk), ...le32(payload.length), ...payload]);
}

function jpeg(width: number, height: number, exif?: { readonly orientation: number; readonly littleEndian: boolean }): Uint8Array {
  const bytes = [0xff, 0xd8];
  if (exif) {
    const u16 = exif.littleEndian ? le16 : be16;
    const u32 = exif.littleEndian ? le32 : (value: number) => be32(value);
    const tiff = [
      ...ascii(exif.littleEndian ? "II" : "MM"),
      ...u16(42),
      ...u32(8),
      ...u16(1),
      ...u16(0x0112),
      ...u16(3),
      ...u32(1),
      ...u16(exif.orientation),
      0,
      0,
      ...u32(0),
    ];
    const payload = [...ascii("Exif"), 0, 0, ...tiff];
    bytes.push(0xff, 0xe1, ...be16(payload.length + 2), ...payload);
  }
  bytes.push(0xff, 0xc0, ...be16(17), 8, ...be16(height), ...be16(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
  return Uint8Array.from(bytes);
}

describe("readImageDimensions", () => {
  it("reads a PNG's size from its header", () => {
    expect(readImageDimensions(png(640, 480))).toEqual({ width: 640, height: 480 });
  });

  it("reads a GIF's size from its header", () => {
    expect(readImageDimensions(gif(320, 200))).toEqual({ width: 320, height: 200 });
  });

  it("reads lossy, lossless and extended WebP sizes", () => {
    const lossy = webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(1024), ...le16(768)]);
    const lossless = webp("VP8L", [0x2f, ...le32((800 - 1) | ((600 - 1) << 14))]);
    const extended = webp("VP8X", [0, 0, 0, 0, ...le24(4096 - 1), ...le24(3072 - 1)]);

    expect(readImageDimensions(lossy)).toEqual({ width: 1024, height: 768 });
    expect(readImageDimensions(lossless)).toEqual({ width: 800, height: 600 });
    expect(readImageDimensions(extended)).toEqual({ width: 4096, height: 3072 });
  });

  it("reads a JPEG's frame size", () => {
    expect(readImageDimensions(jpeg(1920, 1080))).toEqual({ width: 1920, height: 1080 });
  });

  it("swaps a JPEG's axes when its EXIF orientation turns it sideways, in either byte order", () => {
    expect(readImageDimensions(jpeg(1920, 1080, { orientation: 6, littleEndian: false }))).toEqual({ width: 1080, height: 1920 });
    expect(readImageDimensions(jpeg(1920, 1080, { orientation: 8, littleEndian: true }))).toEqual({ width: 1080, height: 1920 });
    expect(readImageDimensions(jpeg(1920, 1080, { orientation: 3, littleEndian: true }))).toEqual({ width: 1920, height: 1080 });
  });

  it("has no size for an empty image or bytes that are not an image", () => {
    expect(readImageDimensions(png(0, 480))).toBeNull();
    expect(readImageDimensions(Uint8Array.from(ascii("plain text, not an image")))).toBeNull();
  });
});
