import { describe, expect, it } from "vitest";

import { audioMimeTypeFromExtension, mediaMimeType, mediaMimeTypeFromExtension } from "./mediaPreview";

describe("mediaMimeType", () => {
  it("classifies an authored path, URL or data URL by its media type", () => {
    expect(mediaMimeType("https://cdn.example.com/shots/a%20b.PNG?size=2#top")).toBe("image/png");
    expect(mediaMimeType("<./clips/demo.mov>")).toBe("video/quicktime");
    expect(mediaMimeType("C:\\music\\song.mp3")).toBe("audio/mpeg");
    expect(mediaMimeType("data:Image/WebP;base64,AAAA")).toBe("image/webp");
  });

  it("has no media type for documents, extensionless names or broken URLs", () => {
    expect(mediaMimeType("notes/readme.txt")).toBeNull();
    expect(mediaMimeType("Makefile")).toBeNull();
    expect(mediaMimeType("https://exa mple.com/a.png")).toBeNull();
  });
});

describe("mediaMimeTypeFromExtension", () => {
  it("classifies image and video extensions, leaving audio to its own lookup", () => {
    expect(mediaMimeTypeFromExtension(".HEIC")).toBe("image/heic");
    expect(mediaMimeTypeFromExtension(".webm")).toBe("video/webm");
    expect(mediaMimeTypeFromExtension(".mp3")).toBeNull();
    expect(mediaMimeTypeFromExtension("png")).toBeNull();
  });
});

describe("audioMimeTypeFromExtension", () => {
  it("classifies audio extensions only", () => {
    expect(audioMimeTypeFromExtension(".M4A")).toBe("audio/mp4");
    expect(audioMimeTypeFromExtension(".webm-audio")).toBe("audio/webm");
    expect(audioMimeTypeFromExtension(".png")).toBeNull();
    expect(audioMimeTypeFromExtension("mp3")).toBeNull();
  });
});
