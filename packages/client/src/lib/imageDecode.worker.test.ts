import { beforeAll, describe, expect, it, vi } from "vitest";

type WorkerReply = { readonly blob?: Blob; readonly message?: string };

const scope = Object.assign(new EventTarget(), {
  reply: (_data: WorkerReply) => {},
  postMessage(data: WorkerReply) {
    scope.reply(data);
  },
});

beforeAll(async () => {
  vi.stubGlobal("self", scope);
  await import("./imageDecode.worker");
  return () => vi.unstubAllGlobals();
});

function decode(bytes: Uint8Array<ArrayBuffer>, heif: boolean): Promise<WorkerReply> {
  return new Promise((resolve) => {
    scope.reply = resolve;
    scope.dispatchEvent(new MessageEvent("message", { data: { bytes: bytes.buffer, heif } }));
  });
}

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const le16 = (value: number) => [value & 0xff, (value >> 8) & 0xff];
const le32 = (value: number) => [...le16(value & 0xffff), ...le16(value >>> 16)];
const be32 = (value: number) => [value >>> 24, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];

/** A little-endian grayscale TIFF with one strip. */
function tiff(options: { width: number; height: number; strip: number[]; compression?: number; ifdOffset?: number }): Uint8Array<ArrayBuffer> {
  const SHORT = 3;
  const LONG = 4;
  const entries: [tag: number, type: number, value: number][] = [
    [256, SHORT, options.width],
    [257, SHORT, options.height],
    [258, SHORT, 8],
    [259, SHORT, options.compression ?? 1],
    [262, SHORT, 1],
    [273, LONG, 8 + 2 + 9 * 12 + 4],
    [277, SHORT, 1],
    [278, SHORT, options.height],
    [279, LONG, options.strip.length],
  ];
  return Uint8Array.from([
    ...ascii("II"),
    ...le16(42),
    ...le32(options.ifdOffset ?? 8),
    ...le16(entries.length),
    ...entries.flatMap(([tag, type, value]) => [...le16(tag), ...le16(type), ...le32(1), ...le32(value)]),
    ...le32(0),
    ...options.strip,
  ]);
}

function isoBox(type: string, payload: number[]): number[] {
  return [...be32(8 + payload.length), ...ascii(type), ...payload];
}

function heif(width: number, height: number): Uint8Array<ArrayBuffer> {
  const ispe = isoBox("ispe", [0, 0, 0, 0, ...be32(width), ...be32(height)]);
  return Uint8Array.from([
    ...isoBox("ftyp", [...ascii("heic"), 0, 0, 0, 0]),
    ...isoBox("meta", [0, 0, 0, 0, ...isoBox("iprp", isoBox("ipco", ispe))]),
  ]);
}

describe("image decode worker", () => {
  it("rejects a TIFF with an unknown byte order as damaged", async () => {
    const bytes = tiff({ width: 2, height: 2, strip: [0, 0, 0, 0] });
    bytes.set(ascii("XX"), 0);

    expect(await decode(bytes, false)).toEqual({ message: "This TIFF file is damaged." });
  });

  it("rejects a TIFF whose directory lies past the end of the file as damaged", async () => {
    expect(await decode(tiff({ width: 2, height: 2, strip: [0, 0, 0, 0], ifdOffset: 4096 }), false)).toEqual({
      message: "This TIFF file is damaged.",
    });
  });

  it("refuses to preview a TIFF wider than 16384px", async () => {
    expect(await decode(tiff({ width: 20_000, height: 1, strip: Array.from({ length: 20_000 }, () => 0) }), false)).toEqual({
      message: "This image is too large to preview.",
    });
  });

  it("rejects an LZW strip that does not decode before handing it to the decoder", async () => {
    expect(await decode(tiff({ width: 2, height: 2, strip: [0xff, 0xff, 0xff, 0xff], compression: 5 }), false)).toEqual({
      message: "This TIFF strip is invalid or too large.",
    });
  });

  it("refuses to preview a HEIC image wider than 16384px before decoding it", async () => {
    expect(await decode(heif(20_000, 20_000), true)).toEqual({ message: "This image is too large to preview." });
  });
});
