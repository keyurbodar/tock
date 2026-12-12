import { describe, expect, it } from "vitest";
import {
  absoluteFilePathMatches,
  classifyMarkdownImageSource,
  isWindowsDrivePathHref,
  parseMarkdownFileLink,
  parseMarkdownSandboxFileLink,
} from "./markdownLinks";

describe("parseMarkdownFileLink", () => {
  it("reads relative file paths with their position", () => {
    expect(parseMarkdownFileLink("src/app.ts:12")).toEqual({ path: "src/app.ts", line: 12 });
    expect(parseMarkdownFileLink("<src/app.ts>")).toEqual({ path: "src/app.ts" });
    expect(parseMarkdownFileLink("README.md#L4")).toEqual({ path: "README.md", line: 4 });
    expect(parseMarkdownFileLink("Makefile")).toEqual({ path: "Makefile" });
  });

  it("reads POSIX paths under a filesystem root or with a file name", () => {
    expect(parseMarkdownFileLink("/home/me/notes")).toEqual({ path: "/home/me/notes" });
    expect(parseMarkdownFileLink("/srv/app/Dockerfile")).toEqual({ path: "/srv/app/Dockerfile" });
    expect(parseMarkdownFileLink("/src/app.ts")).toEqual({ path: "/src/app.ts" });
    expect(parseMarkdownFileLink("/api/users:3")).toEqual({ path: "/api/users", line: 3 });
  });

  it("leaves routes, words and URLs as links", () => {
    expect(parseMarkdownFileLink("/api/users")).toBeNull();
    expect(parseMarkdownFileLink("hello")).toBeNull();
    expect(parseMarkdownFileLink("https://example.com/app.ts")).toBeNull();
    expect(parseMarkdownFileLink("mailto:me@example.com")).toBeNull();
    expect(parseMarkdownFileLink("#section")).toBeNull();
  });

  it("reads a name with more position parts than a line and column as no file", () => {
    expect(parseMarkdownFileLink("app.ts:1:2:3")).toBeNull();
  });

  it("reads a Windows drive path, though it looks like a scheme", () => {
    expect(parseMarkdownFileLink("C:\\work\\app.ts:3")).toEqual({ path: "C:\\work\\app.ts", line: 3 });
  });

  it("reads sandbox file links on the thread host", () => {
    expect(parseMarkdownFileLink("sandbox:/mnt/data/report.csv")).toEqual({ path: "/mnt/data/report.csv" });
  });
});

describe("parseMarkdownSandboxFileLink", () => {
  it("reads the path and its line from a sandbox URI", () => {
    expect(parseMarkdownSandboxFileLink("sandbox:/tmp/a%20b.ts#L3")).toEqual({ path: "/tmp/a b.ts", line: 3 });
  });

  it("is null for anything that is not a local sandbox file", () => {
    expect(parseMarkdownSandboxFileLink("src/a.ts")).toBeNull();
    expect(parseMarkdownSandboxFileLink("sandbox://server/share/a.ts")).toBeNull();
    expect(parseMarkdownSandboxFileLink("sandbox:/tmp/.../a.ts")).toBeNull();
  });
});

describe("classifyMarkdownImageSource", () => {
  it("joins a relative image onto the workspace root with its separator", () => {
    expect(classifyMarkdownImageSource("img/chart.png", "/repo/")).toEqual({
      _tag: "WorkspaceFile",
      path: "/repo/img/chart.png",
      relative: true,
    });
    expect(classifyMarkdownImageSource("./img/chart.png", "C:\\repo\\")).toEqual({
      _tag: "WorkspaceFile",
      path: "C:\\repo\\.\\img\\chart.png",
      relative: true,
    });
  });
});

describe("isWindowsDrivePathHref", () => {
  it("recognises drive paths, percent-encoded too", () => {
    expect(isWindowsDrivePathHref("C:\\work\\a.png")).toBe(true);
    expect(isWindowsDrivePathHref("d:/work/a.png")).toBe(true);
    expect(isWindowsDrivePathHref("C%3A%5Cwork%5Ca.png")).toBe(true);
    expect(isWindowsDrivePathHref("https://example.com/a.png")).toBe(false);
    expect(isWindowsDrivePathHref("img/a.png")).toBe(false);
  });
});

describe("absoluteFilePathMatches", () => {
  it("finds rooted file paths in prose, without trailing punctuation", () => {
    expect(absoluteFilePathMatches("See /tmp/build.log, then (/home/me/app.ts:12).")).toEqual([
      { index: 4, path: "/tmp/build.log" },
      { index: 26, path: "/home/me/app.ts:12" },
    ]);
  });

  it("skips routes and folders", () => {
    expect(absoluteFilePathMatches("GET /api/users.json and /home/me/projects")).toEqual([]);
  });
});
