import { describe, expect, it } from "vitest";

import { downscalableImageMimeType, fitImageAttachmentSize } from "./imageAttachmentSize";

describe("downscalableImageMimeType", () => {
  it("downscales PNG and JPEG under their canonical types and leaves other formats alone", () => {
    expect(downscalableImageMimeType("image/PNG")).toBe("image/png");
    expect(downscalableImageMimeType("image/jpg")).toBe("image/jpeg");
    expect(downscalableImageMimeType("image/jpeg")).toBe("image/jpeg");
    expect(downscalableImageMimeType("image/webp")).toBeNull();
  });
});

describe("fitImageAttachmentSize", () => {
  it("scales the longest edge down to 2000px and keeps the aspect ratio", () => {
    expect(fitImageAttachmentSize({ width: 4000, height: 3000 })).toEqual({ width: 2000, height: 1500 });
    expect(fitImageAttachmentSize({ width: 1000, height: 8000 })).toEqual({ width: 250, height: 2000 });
  });

  it("leaves an image that already fits unchanged", () => {
    expect(fitImageAttachmentSize({ width: 2000, height: 1200 })).toBeNull();
  });
});
