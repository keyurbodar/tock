import { afterEach, describe, expect, it, vi } from "vitest";

import { readImageColorSpace, renderThumbnailFromBitmap } from "./imageCanvas";
import {
  canvasEncodes,
  deflate,
  DISPLAY_P3_PRIMARIES,
  iccProfile,
  installFakeBrowser,
  jpegBytes,
  pngBytes,
  SRGB_PRIMARIES,
  webpBytes,
} from "./test-fixtures";

const colorSpaceOf = (bytes: Uint8Array<ArrayBuffer>) => readImageColorSpace(new Blob([bytes]));

describe("readImageColorSpace", () => {
  it("re-encodes a JPEG in Display P3 only when its ICC profile carries the P3 primaries", async () => {
    expect(await colorSpaceOf(jpegBytes(640, 480, iccProfile(DISPLAY_P3_PRIMARIES)))).toBe("display-p3");
    expect(await colorSpaceOf(jpegBytes(640, 480, iccProfile(DISPLAY_P3_PRIMARIES), 0, 100))).toBe("display-p3");
    expect(await colorSpaceOf(jpegBytes(640, 480, iccProfile(SRGB_PRIMARIES)))).toBe("srgb");
    expect(await colorSpaceOf(jpegBytes(640, 480))).toBe("srgb");
  });

  it("reads a WebP's ICC chunk", async () => {
    expect(await colorSpaceOf(webpBytes(640, 480, iccProfile(DISPLAY_P3_PRIMARIES)))).toBe("display-p3");
    expect(await colorSpaceOf(webpBytes(640, 480, iccProfile(SRGB_PRIMARIES)))).toBe("srgb");
    expect(await colorSpaceOf(webpBytes(640, 480))).toBe("srgb");
  });

  it("reads a PNG's cICP chunk or its compressed ICC profile", async () => {
    expect(await colorSpaceOf(pngBytes(640, 480, { cicpPrimaries: 12 }))).toBe("display-p3");
    expect(await colorSpaceOf(pngBytes(640, 480, { cicpPrimaries: 1 }))).toBe("srgb");
    expect(await colorSpaceOf(pngBytes(640, 480, { deflatedIcc: await deflate(iccProfile(DISPLAY_P3_PRIMARIES)) }))).toBe("display-p3");
    expect(await colorSpaceOf(pngBytes(640, 480, { deflatedIcc: await deflate(iccProfile(SRGB_PRIMARIES)) }))).toBe("srgb");
    expect(await colorSpaceOf(pngBytes(640, 480))).toBe("srgb");
  });

  it("does not trust a profile whose primaries point outside it", async () => {
    const profile = iccProfile(DISPLAY_P3_PRIMARIES);
    new DataView(profile.buffer).setUint32(132 + 4, profile.length);

    expect(await colorSpaceOf(jpegBytes(640, 480, profile))).toBe("srgb");
  });
});

describe("renderThumbnailFromBitmap", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("draws the centred square of an image into a 256px PNG in the image's color space", async () => {
    installFakeBrowser();
    const drawn: unknown[][] = [];
    const encodeCalls: { width: number; height: number; colorSpace: string; quality: number; mimeType: string }[] = [];

    const thumbnail = await renderThumbnailFromBitmap(
      { width: 1200, height: 800 } as ImageBitmap,
      "display-p3",
      async (canvas, colorSpace, quality, mimeType) => {
        encodeCalls.push({ width: canvas.width, height: canvas.height, colorSpace, quality, mimeType });
        drawn.push(...(canvas as unknown as { context: { draws: unknown[][] } }).context.draws.map((args) => args.slice(1)));
        return new Blob(["png"], { type: mimeType });
      },
    );

    expect(await thumbnail?.text()).toBe("png");
    expect(drawn).toEqual([[200, 0, 800, 800, 0, 0, 256, 256]]);
    expect(encodeCalls).toEqual([{ width: 256, height: 256, colorSpace: "display-p3", quality: 1, mimeType: "image/png" }]);
    expect(canvasEncodes).toEqual([]);
  });
});
