import { describe, expect, it } from "vitest";
import {
  fileBasename,
  isAbsolutePath,
  isHostPath,
  isNetworkPath,
  isWindowsAbsolutePath,
  stripSlashPrefixedWindowsDrive,
  workspaceRelativeFilePath,
} from "./path";

describe("absolute paths", () => {
  it("counts POSIX roots, drive letters and UNC shares as absolute, and nothing relative", () => {
    expect(isAbsolutePath("/home/me/a.ts")).toBe(true);
    expect(isAbsolutePath("C:\\work\\a.ts")).toBe(true);
    expect(isAbsolutePath("d:/work")).toBe(true);
    expect(isAbsolutePath("C:")).toBe(true);
    expect(isAbsolutePath("\\\\server\\share")).toBe(true);
    expect(isAbsolutePath("src/a.ts")).toBe(false);
    expect(isAbsolutePath("C:a.ts")).toBe(false);
  });

  it("treats only drive letters and backslash UNC shares as Windows-absolute", () => {
    expect(isWindowsAbsolutePath("C:\\work")).toBe(true);
    expect(isWindowsAbsolutePath("\\\\server\\share")).toBe(true);
    expect(isWindowsAbsolutePath("/home/me")).toBe(false);
    expect(isWindowsAbsolutePath("//server/share")).toBe(false);
  });

  it("flags any two leading separators as a network path", () => {
    expect(isNetworkPath("//server/share")).toBe(true);
    expect(isNetworkPath("\\\\server\\share")).toBe(true);
    expect(isNetworkPath("/\\server")).toBe(true);
    expect(isNetworkPath("/home/me")).toBe(false);
  });

  it("expands home prefixes in either separator, not a bare tilde name", () => {
    expect(isHostPath("~/notes.md")).toBe(true);
    expect(isHostPath("~\\notes.md")).toBe(true);
    expect(isHostPath("/etc/hosts")).toBe(true);
    expect(isHostPath("~notes.md")).toBe(false);
  });
});

describe("stripSlashPrefixedWindowsDrive", () => {
  it("drops the slash a file URL puts before a drive letter", () => {
    expect(stripSlashPrefixedWindowsDrive("/C:/work/a.ts")).toBe("C:/work/a.ts");
    expect(stripSlashPrefixedWindowsDrive("/c:\\work")).toBe("c:\\work");
  });

  it("leaves other paths as written", () => {
    expect(stripSlashPrefixedWindowsDrive("/home/me")).toBe("/home/me");
    expect(stripSlashPrefixedWindowsDrive("/C:")).toBe("/C:");
  });
});

describe("fileBasename", () => {
  it("names the last segment for either separator", () => {
    expect(fileBasename("/home/me/a.ts")).toBe("a.ts");
    expect(fileBasename("C:\\work\\notes.md")).toBe("notes.md");
    expect(fileBasename("docs/guide/")).toBe("guide");
    expect(fileBasename("README")).toBe("README");
  });

  it("keeps a path that is only separators", () => {
    expect(fileBasename("/")).toBe("/");
  });
});

describe("workspaceRelativeFilePath", () => {
  it("is null without a workspace", () => {
    expect(workspaceRelativeFilePath("/repo/a.ts", null)).toBeNull();
    expect(workspaceRelativeFilePath("/repo/a.ts", "")).toBeNull();
  });

  it("resolves POSIX paths under the root, case-sensitively", () => {
    expect(workspaceRelativeFilePath("/repo/src/a.ts", "/repo")).toBe("src/a.ts");
    expect(workspaceRelativeFilePath("/repo/src/a.ts", "/repo/")).toBe("src/a.ts");
    expect(workspaceRelativeFilePath("/Repo/src/a.ts", "/repo")).toBeNull();
    expect(workspaceRelativeFilePath("/repository/a.ts", "/repo")).toBeNull();
  });

  it("names the root itself as the current directory", () => {
    expect(workspaceRelativeFilePath("/repo/", "/repo")).toBe(".");
  });

  it("refuses paths that climb out of the root", () => {
    expect(workspaceRelativeFilePath("/repo/../etc/passwd", "/repo")).toBeNull();
    expect(workspaceRelativeFilePath("/repo/src/../../x", "/repo")).toBeNull();
    expect(workspaceRelativeFilePath("/repo/src/../a.ts", "/repo")).toBe("src/../a.ts");
  });

  it("compares Windows drive paths case-insensitively with either separator", () => {
    expect(workspaceRelativeFilePath("c:\\Work\\src\\A.ts", "C:\\work")).toBe("src/A.ts");
    expect(workspaceRelativeFilePath("/C:/work/a.ts", "/c:/work/")).toBe("a.ts");
  });

  it("compares a UNC path against a network root case-insensitively", () => {
    expect(workspaceRelativeFilePath("\\\\SERVER\\share\\a.ts", "//server/share")).toBe("a.ts");
  });
});
