import { describe, expect, it } from "vitest";

import { videoMimeType } from "./video";

describe("videoMimeType", () => {
  it("keeps a definite video type and infers one from the name only when the type is missing or generic", () => {
    expect(videoMimeType({ name: "clip", mimeType: "Video/MP4" })).toBe("video/mp4");
    expect(videoMimeType({ name: "clip.MOV", mimeType: "" })).toBe("video/quicktime");
    expect(videoMimeType({ name: "clip.webm", mimeType: "application/octet-stream" })).toBe("video/webm");
    expect(videoMimeType({ name: "index.ts", mimeType: "video/mp2t" })).toBeNull();
    expect(videoMimeType({ name: "clip.mp4", mimeType: "text/plain" })).toBeNull();
    expect(videoMimeType({ name: "clip", mimeType: "" })).toBeNull();
  });
});
