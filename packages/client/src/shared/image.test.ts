import { describe, expect, it } from "vitest";

import { imageMimeType } from "./image";

describe("imageMimeType", () => {
  it("keeps a supported image type and infers one from the name only when the type is missing or generic", () => {
    expect(imageMimeType({ name: "photo", mimeType: "image/PNG; charset=binary" })).toBe("image/png");
    expect(imageMimeType({ name: "photo.JPG", mimeType: "" })).toBe("image/jpeg");
    expect(imageMimeType({ name: "photo.webp", mimeType: "application/octet-stream" })).toBe("image/webp");
    expect(imageMimeType({ name: "photo.png", mimeType: "text/plain" })).toBeNull();
    expect(imageMimeType({ name: "scan.tiff", mimeType: "image/tiff" })).toBeNull();
  });
});
