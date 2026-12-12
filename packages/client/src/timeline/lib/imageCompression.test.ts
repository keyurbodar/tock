import { afterEach, describe, expect, it, vi } from "vitest";

import { readImageDimensions } from "../../shared/imageDimensions";
import { readImageColorSpace } from "./imageCanvas";
import {
  createComposerImageThumbnail,
  createImageWorker,
  prepareImageForAttachment,
  readComposerImageThumbnail,
  type CompressImageFileResult,
} from "./imageCompression";
import {
  canvasEncodes,
  dataUrlBytes,
  DISPLAY_P3_PRIMARIES,
  heicBytes,
  iccProfile,
  installFakeBrowser,
  installInProcessWorker,
  jpegBytes,
  pngBytes,
} from "./test-fixtures";

const MB = 1024 * 1024;

function inFreshPage() {
  const worker = createImageWorker(
    () => new Worker(new URL("./imageCompression.worker.ts", import.meta.url), { type: "module" }),
  );
  return {
    prepareImageForAttachment: (file: File, maxBytes: number) => prepareImageForAttachment(file, maxBytes, worker),
    createComposerImageThumbnail: (file: File) => createComposerImageThumbnail(file, worker),
    readComposerImageThumbnail,
  };
}

const imageSizeOf = async (file: Blob) => readImageDimensions(new Uint8Array(await file.arrayBuffer()));

function prepared(result: CompressImageFileResult): File {
  if (!result.ok) throw new Error(`expected a prepared image, got ${result.reason}`);
  return result.file;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("prepareImageForAttachment", () => {
  it("attaches an image within both the byte limit and the 2000px edge unchanged", async () => {
    installFakeBrowser();
    const { prepareImageForAttachment } = inFreshPage();
    const file = new File([pngBytes(800, 600)], "shot.png", { type: "image/png" });

    expect(await prepareImageForAttachment(file, 10 * MB)).toEqual({ ok: true, file, recompressed: false });
  });

  it("scales a PNG with an edge over 2000px down, keeping its name and type", async () => {
    installFakeBrowser();
    const { prepareImageForAttachment } = inFreshPage();
    const file = new File([pngBytes(4000, 3000)], "shot.png", { type: "image/png", lastModified: 5 });

    const result = await prepareImageForAttachment(file, 100 * MB);
    const attached = prepared(result);

    expect([attached.name, attached.type, attached.lastModified]).toEqual(["shot.png", "image/png", 5]);
    expect(await imageSizeOf(attached)).toEqual({ width: 2000, height: 1500 });
    expect(result).toMatchObject({ recompressed: true, imageSize: { width: 2000, height: 1500 } });
  });

  it("re-encodes an image over the byte limit as a WebP that fits the limit", async () => {
    installFakeBrowser();
    const { prepareImageForAttachment } = inFreshPage();
    const maxBytes = 1.5 * MB;
    const file = new File([jpegBytes(1600, 1200, undefined, 2 * MB)], "photo.jpeg", { type: "image/jpeg" });

    const result = await prepareImageForAttachment(file, maxBytes);
    const attached = prepared(result);

    expect([attached.name, attached.type]).toEqual(["photo.webp", "image/webp"]);
    expect(attached.size).toBeLessThanOrEqual(maxBytes);
    expect(await imageSizeOf(attached)).toEqual({ width: 1600, height: 1200 });
    expect(result).toMatchObject({ recompressed: true, imageSize: { width: 1600, height: 1200 } });
  });

  it("re-encodes as a .jpg where the browser cannot encode WebP", async () => {
    installFakeBrowser({ encodes: ["image/png", "image/jpeg"] });
    const { prepareImageForAttachment } = inFreshPage();
    const maxBytes = 1.5 * MB;
    const file = new File([pngBytes(1600, 1200, {}, 3 * MB)], "photo.final.png", { type: "image/png" });

    const attached = prepared(await prepareImageForAttachment(file, maxBytes));

    expect([attached.name, attached.type]).toEqual(["photo.final.jpg", "image/jpeg"]);
    expect(attached.size).toBeLessThanOrEqual(maxBytes);
  });

  it("calls an image over the limit too large where the browser cannot re-encode images", async () => {
    const { prepareImageForAttachment } = inFreshPage();
    const file = new File([pngBytes(800, 600, {}, 2 * MB)], "shot.png", { type: "image/png" });

    expect(await prepareImageForAttachment(file, MB)).toEqual({ ok: false, reason: "too-large" });
  });

  it("converts a HEIC photo to a JPEG in the photo's own color space", async () => {
    installFakeBrowser({ decodesHeic: true });
    const { prepareImageForAttachment } = inFreshPage();
    const heic = (name: string, bytes: Uint8Array<ArrayBuffer>) => new File([bytes], name, { type: "image/heic" });

    const p3 = prepared(await prepareImageForAttachment(heic("IMG_1.HEIC", heicBytes(4032, 3024, { nclxPrimaries: 12 })), 100 * MB));
    const p3Profile = prepared(
      await prepareImageForAttachment(heic("IMG_2.heic", heicBytes(4032, 3024, { icc: iccProfile(DISPLAY_P3_PRIMARIES) })), 100 * MB),
    );
    const srgb = prepared(await prepareImageForAttachment(heic("IMG_3.heic", heicBytes(1200, 900, { nclxPrimaries: 1 })), 100 * MB));

    expect([p3.name, p3.type, await readImageColorSpace(p3), await imageSizeOf(p3)]).toEqual([
      "IMG_1.jpg",
      "image/jpeg",
      "display-p3",
      { width: 2000, height: 1500 },
    ]);
    expect(await readImageColorSpace(p3Profile)).toBe("display-p3");
    expect([await readImageColorSpace(srgb), await imageSizeOf(srgb)]).toEqual(["srgb", { width: 1200, height: 900 }]);
  });

  it("refuses a HEIC photo too large to decode and one with no readable metadata", async () => {
    installFakeBrowser({ decodesHeic: true });
    const { prepareImageForAttachment } = inFreshPage();

    expect(await prepareImageForAttachment(new File([heicBytes(10_000, 10_000)], "huge.heic", { type: "image/heic" }), 100 * MB)).toEqual({
      ok: false,
      reason: "too-large",
    });
    expect(await prepareImageForAttachment(new File([pngBytes(10, 10)], "fake.heic", { type: "image/heic" }), 100 * MB)).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });
});

describe("composer image thumbnails", () => {
  it("renders a 256px square thumbnail once per file and reads it back after it settles", async () => {
    installFakeBrowser();
    const { createComposerImageThumbnail, readComposerImageThumbnail } = inFreshPage();
    const file = new File([pngBytes(1200, 800)], "shot.png", { type: "image/png" });

    expect(readComposerImageThumbnail(file)).toBeUndefined();
    const thumbnail = createComposerImageThumbnail(file);
    expect(createComposerImageThumbnail(file)).toBe(thumbnail);
    const src = await thumbnail;

    expect(src?.startsWith("data:image/png;base64,")).toBe(true);
    expect(readImageDimensions(dataUrlBytes(src!))).toEqual({ width: 256, height: 256 });
    expect(readComposerImageThumbnail(file)).toBe(src);
  });
});

describe("image work in a worker", () => {
  it("renders thumbnails and encodes images off the page when the browser has workers", async () => {
    installFakeBrowser();
    installInProcessWorker(() => import("./imageCompression.worker"));
    const { createComposerImageThumbnail, prepareImageForAttachment } = inFreshPage();

    const src = await createComposerImageThumbnail(new File([pngBytes(1200, 800)], "shot.png", { type: "image/png" }));
    const attached = prepared(
      await prepareImageForAttachment(new File([jpegBytes(1600, 1200, undefined, 2 * MB)], "photo.jpeg", { type: "image/jpeg" }), 1.5 * MB),
    );

    expect(readImageDimensions(dataUrlBytes(src!))).toEqual({ width: 256, height: 256 });
    expect(attached.size).toBeLessThanOrEqual(1.5 * MB);
    expect(canvasEncodes.map((encode) => encode.thread)).toContain("worker");
    expect(canvasEncodes.filter((encode) => encode.thread === "page")).toEqual([]);
  });
});
