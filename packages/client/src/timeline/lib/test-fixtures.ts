// Image bytes and a stand-in browser for the media tests: Node has no createImageBitmap, OffscreenCanvas,
// FileReader or Worker. The stand-in decodes the headers real images carry and encodes images whose headers
// carry the canvas's size and color space, so a test can read its output back like a real file.
import { AsyncLocalStorage } from "node:async_hooks";
import { vi } from "vitest";

import { readImageDimensions } from "../../shared/imageDimensions";

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const be16 = (value: number) => [(value >> 8) & 0xff, value & 0xff];
const be32 = (value: number) => [...be16(value >>> 16), ...be16(value & 0xffff)];
const le24 = (value: number) => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff];
const le32 = (value: number) => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, value >>> 24];

type Bytes = ArrayLike<number>;

function concat(...parts: Bytes[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

type Primaries = readonly (readonly [number, number, number])[];

export const DISPLAY_P3_PRIMARIES: Primaries = [
  [0.5151, 0.2412, -0.0011],
  [0.292, 0.6922, 0.0419],
  [0.1571, 0.0666, 0.7841],
];
export const SRGB_PRIMARIES: Primaries = [
  [0.4361, 0.2225, 0.0139],
  [0.3851, 0.7169, 0.0971],
  [0.1431, 0.0606, 0.7141],
];

/** An ICC profile whose rXYZ, gXYZ and bXYZ tags carry the given primaries. */
export function iccProfile(primaries: Primaries = DISPLAY_P3_PRIMARIES): Uint8Array<ArrayBuffer> {
  const signatures = [0x7258595a, 0x6758595a, 0x6258595a];
  const tableEnd = 132 + signatures.length * 12;
  const profile = new Uint8Array(tableEnd + signatures.length * 20);
  const view = new DataView(profile.buffer);
  view.setUint32(0, profile.length);
  view.setUint32(128, signatures.length);
  signatures.forEach((signature, index) => {
    const entry = 132 + index * 12;
    const tag = tableEnd + index * 20;
    view.setUint32(entry, signature);
    view.setUint32(entry + 4, tag);
    view.setUint32(entry + 8, 20);
    view.setUint32(tag, 0x58595a20);
    primaries[index]!.forEach((value, axis) => view.setInt32(tag + 8 + axis * 4, Math.round(value * 65536)));
  });
  return profile;
}

function pngChunk(type: string, data: Bytes): Uint8Array<ArrayBuffer> {
  return concat(be32(data.length), ascii(type), data, [0, 0, 0, 0]);
}

export async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
}

export function pngBytes(
  width: number,
  height: number,
  color: { readonly cicpPrimaries?: number; readonly deflatedIcc?: Uint8Array } = {},
  padding = 0,
): Uint8Array<ArrayBuffer> {
  return concat(
    [0x89, ...ascii("PNG\r\n\x1a\n")],
    pngChunk("IHDR", [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
    color.cicpPrimaries === undefined ? [] : pngChunk("cICP", [color.cicpPrimaries, 13, 0, 1]),
    color.deflatedIcc === undefined ? [] : pngChunk("iCCP", concat(ascii("ICC Profile"), [0, 0], color.deflatedIcc)),
    pngChunk("IDAT", new Uint8Array(padding)),
  );
}

/** A JPEG whose ICC profile, when given, is split across APP2 segments of at most `segmentBytes`. */
export function jpegBytes(
  width: number,
  height: number,
  icc?: Uint8Array,
  padding = 0,
  segmentBytes = 60_000,
): Uint8Array<ArrayBuffer> {
  const segments: Bytes[] = [];
  const count = icc ? Math.ceil(icc.length / segmentBytes) : 0;
  for (let index = 0; index < count; index += 1) {
    const part = icc!.subarray(index * segmentBytes, (index + 1) * segmentBytes);
    segments.push([0xff, 0xe2, ...be16(2 + 14 + part.length), ...ascii("ICC_PROFILE\0"), index + 1, count], part);
  }
  return concat(
    [0xff, 0xd8],
    ...segments,
    [0xff, 0xc0, ...be16(17), 8, ...be16(height), ...be16(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1],
    [0xff, 0xda, ...be16(2)],
    new Uint8Array(padding),
    [0xff, 0xd9],
  );
}

function riffChunk(type: string, data: Bytes): Uint8Array<ArrayBuffer> {
  return concat(ascii(type), le32(data.length), data, data.length % 2 ? [0] : []);
}

export function webpBytes(width: number, height: number, icc?: Uint8Array, padding = 0): Uint8Array<ArrayBuffer> {
  const chunks = concat(
    riffChunk("VP8X", [icc ? 0x20 : 0, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)]),
    icc ? riffChunk("ICCP", icc) : [],
    riffChunk("VP8L", concat([0x2f], new Uint8Array(4 + padding))),
  );
  return concat(ascii("RIFF"), le32(4 + chunks.length), ascii("WEBP"), chunks);
}

function isoBox(type: string, payload: Bytes): Uint8Array<ArrayBuffer> {
  return concat(be32(8 + payload.length), ascii(type), payload);
}

export type HeicColor = { readonly nclxPrimaries: number } | { readonly icc: Uint8Array };

/** A HEIC file's metadata: its image size (`ispe`) and, when given, its color (`colr`). */
export function heicBytes(width: number, height: number, color?: HeicColor): Uint8Array<ArrayBuffer> {
  const colr =
    color === undefined
      ? []
      : "icc" in color
        ? isoBox("colr", concat(ascii("prof"), color.icc))
        : isoBox("colr", [...ascii("nclx"), ...be16(color.nclxPrimaries), ...be16(13), ...be16(0), 0x80]);
  const ipco = isoBox("ipco", concat(isoBox("ispe", [0, 0, 0, 0, ...be32(width), ...be32(height)]), colr));
  return concat(
    isoBox("ftyp", [...ascii("heic"), 0, 0, 0, 0, ...ascii("mif1heic")]),
    isoBox("meta", concat([0, 0, 0, 0], isoBox("hdlr", concat(new Uint8Array(8), ascii("pict"), new Uint8Array(13))), isoBox("iprp", ipco))),
    isoBox("mdat", [1, 2, 3, 4]),
  );
}

function heicImageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 0; offset + 20 <= bytes.length; offset += 1) {
    if (view.getUint32(offset) === 0x69737065) {
      return { width: view.getUint32(offset + 8), height: view.getUint32(offset + 12) };
    }
  }
  return null;
}

/** Bytes are base64 in a data URL; this reads them back. */
export function dataUrlBytes(dataUrl: string): Uint8Array {
  return Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
}

const thread = new AsyncLocalStorage<"worker">();

/** Where each canvas encode ran: on the page or inside a worker. */
export const canvasEncodes: { readonly mimeType: string; readonly thread: "page" | "worker" }[] = [];

export interface FakeBrowserOptions {
  /** Encodable output types; others fall back to PNG, as browsers do. Defaults to PNG, JPEG and WebP. */
  readonly encodes?: readonly string[];
  /** Whether createImageBitmap decodes HEIC itself, as Safari does. */
  readonly decodesHeic?: boolean;
  /** Encoded bytes per pixel at quality 1 for lossy types. */
  readonly lossyBytesPerPixel?: number;
}

class FakeBitmap {
  closed = false;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  close() {
    this.closed = true;
  }
}

/** Installs the stand-in browser for the current test; `vi.unstubAllGlobals()` removes it. */
export function installFakeBrowser(options: FakeBrowserOptions = {}) {
  const encodes = options.encodes ?? ["image/png", "image/jpeg", "image/webp"];
  const lossyBytesPerPixel = options.lossyBytesPerPixel ?? 1;
  canvasEncodes.length = 0;

  class FakeContext {
    fillStyle = "#000000";
    imageSmoothingQuality = "low";
    readonly draws: unknown[][] = [];
    constructor(readonly canvas: FakeOffscreenCanvas) {}
    drawImage(...args: unknown[]) {
      this.draws.push(args);
    }
    fillRect() {}
  }

  class FakeOffscreenCanvas {
    colorSpace: PredefinedColorSpace = "srgb";
    context: FakeContext | null = null;
    constructor(
      readonly width: number,
      readonly height: number,
    ) {}
    getContext(_type: "2d", settings?: { colorSpace?: PredefinedColorSpace }) {
      this.colorSpace = settings?.colorSpace ?? "srgb";
      this.context ??= new FakeContext(this);
      return this.context;
    }
    async convertToBlob({ type = "image/png", quality = 0.92 }: { type?: string; quality?: number } = {}) {
      const mimeType = encodes.includes(type) ? type : "image/png";
      canvasEncodes.push({ mimeType, thread: thread.getStore() ?? "page" });
      const icc = this.colorSpace === "display-p3" ? iccProfile(DISPLAY_P3_PRIMARIES) : undefined;
      const pixels = this.width * this.height;
      const padding = mimeType === "image/png" ? pixels * 4 : Math.round(pixels * quality * lossyBytesPerPixel);
      const bytes =
        mimeType === "image/jpeg"
          ? jpegBytes(this.width, this.height, icc, padding)
          : mimeType === "image/webp"
            ? webpBytes(this.width, this.height, icc, padding)
            : pngBytes(this.width, this.height, icc ? { cicpPrimaries: 12 } : {}, padding);
      return new Blob([bytes], { type: mimeType });
    }
  }

  const bitmaps: FakeBitmap[] = [];
  async function createImageBitmap(source: unknown) {
    let size: { width: number; height: number } | null = null;
    if (source instanceof FakeOffscreenCanvas) size = source;
    else if (source instanceof Blob) {
      const bytes = new Uint8Array(await source.arrayBuffer());
      size = readImageDimensions(bytes) ?? (options.decodesHeic ? heicImageSize(bytes) : null);
    }
    if (!size) throw new DOMException("The source image could not be decoded.", "InvalidStateError");
    const bitmap = new FakeBitmap(size.width, size.height);
    bitmaps.push(bitmap);
    return bitmap;
  }

  class FakeFileReader extends EventTarget {
    result: string | null = null;
    error: DOMException | null = null;
    readAsDataURL(blob: Blob) {
      void blob.arrayBuffer().then((buffer) => {
        const binary = Array.from(new Uint8Array(buffer), (byte) => String.fromCharCode(byte)).join("");
        this.result = `data:${blob.type || "application/octet-stream"};base64,${btoa(binary)}`;
        this.dispatchEvent(new Event("load"));
      });
    }
  }

  vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
  vi.stubGlobal("createImageBitmap", createImageBitmap);
  vi.stubGlobal("FileReader", FakeFileReader);
  return { bitmaps };
}

/**
 * Runs a worker module in this process: `self` is the worker's scope, and work it does runs as "worker"
 * for `canvasEncodes`. Only one worker of the stubbed kind runs at a time.
 */
export function installInProcessWorker(load: () => Promise<unknown>) {
  const page: { worker: EventTarget | null } = { worker: null };
  const scope = Object.assign(new EventTarget(), {
    postMessage(data: unknown) {
      queueMicrotask(() => page.worker?.dispatchEvent(new MessageEvent("message", { data })));
    },
  });
  vi.stubGlobal("self", scope);
  vi.stubGlobal(
    "Worker",
    class extends EventTarget {
      readonly ready: Promise<unknown>;
      constructor(readonly url: URL) {
        super();
        page.worker = this;
        this.ready = load();
      }
      postMessage(data: unknown) {
        void this.ready.then(() => thread.run("worker", () => scope.dispatchEvent(new MessageEvent("message", { data }))));
      }
      terminate() {
        if (page.worker === this) page.worker = null;
      }
    },
  );
}
