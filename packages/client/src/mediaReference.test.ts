import { describe, expect, it } from "vitest";

import { mediaFileReference, mediaReferenceFileName, mediaUrlReference } from "./mediaReference";

describe("mediaFileReference", () => {
  it("names a file inside the workspace by its workspace-relative path", () => {
    expect(mediaFileReference("/repo/assets/../img/./shot.png", "/repo")).toEqual({
      kind: "file",
      path: "/repo/assets/../img/./shot.png",
      relativePath: "img/shot.png",
    });
  });

  it("compares Windows paths case-insensitively with either slash", () => {
    expect(mediaFileReference("C:\\Repo\\img\\shot.png", "c:/repo")).toEqual({
      kind: "file",
      path: "C:\\Repo\\img\\shot.png",
      relativePath: "img/shot.png",
    });
  });

  it("keeps only the path for a file outside the workspace or without one", () => {
    expect(mediaFileReference("/other/shot.png", "/repo")).toEqual({ kind: "file", path: "/other/shot.png" });
    expect(mediaFileReference("/repo", "/repo")).toEqual({ kind: "file", path: "/repo" });
    expect(mediaFileReference("C:\\repo\\shot.png", "/repo")).toEqual({ kind: "file", path: "C:\\repo\\shot.png" });
    expect(mediaFileReference("img/shot.png", "/repo")).toEqual({ kind: "file", path: "img/shot.png" });
    expect(mediaFileReference("/repo/shot.png")).toEqual({ kind: "file", path: "/repo/shot.png" });
  });
});

describe("mediaUrlReference", () => {
  it("accepts http, https and protocol-relative URLs as authored", () => {
    expect(mediaUrlReference("https://cdn.example.com/a.mp4")).toEqual({ kind: "url", url: "https://cdn.example.com/a.mp4" });
    expect(mediaUrlReference("//cdn.example.com/a.mp4")).toEqual({ kind: "url", url: "//cdn.example.com/a.mp4" });
  });

  it("rejects other schemes and unparseable URLs", () => {
    expect(mediaUrlReference("file:///tmp/a.mp4")).toBeUndefined();
    expect(mediaUrlReference("https://exa mple.com/a.mp4")).toBeUndefined();
  });
});

describe("mediaReferenceFileName", () => {
  it("names a local file by its last path segment, on either platform", () => {
    expect(mediaReferenceFileName({ kind: "file", path: "/repo/img/my shot.png" })).toBe("my shot.png");
    expect(mediaReferenceFileName({ kind: "file", path: "C:\\repo\\img\\shot.png" })).toBe("shot.png");
    expect(mediaReferenceFileName({ kind: "file", path: "/repo/img/" })).toBeUndefined();
  });

  it("decodes a URL's file name once and has none for a bare directory", () => {
    expect(mediaReferenceFileName({ kind: "url", url: "https://cdn.example.com/a/my%2520shot.png?x=1" })).toBe("my%20shot.png");
    expect(mediaReferenceFileName({ kind: "url", url: "//cdn.example.com/clip.mp4" })).toBe("clip.mp4");
    expect(mediaReferenceFileName({ kind: "url", url: "https://cdn.example.com/" })).toBeUndefined();
  });
});
