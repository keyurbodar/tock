import { describe, expect, it } from "vitest";

import { formatWorkspaceRelativePath } from "./filePathDisplay";

describe("formatWorkspaceRelativePath", () => {
  it("shows a path inside the workspace under the workspace name, keeping its position", () => {
    expect(formatWorkspaceRelativePath("/home/me/repo/src/app.ts:12:3", "/home/me/repo")).toBe(
      "repo/src/app.ts:12:3",
    );
    expect(formatWorkspaceRelativePath("/home/me/repo/src/app.ts", "/home/me/repo//")).toBe(
      "repo/src/app.ts",
    );
  });

  it("shows the workspace itself as its name", () => {
    expect(formatWorkspaceRelativePath("/home/me/repo", "/home/me/repo/")).toBe("repo");
  });

  it("keeps a host path outside the workspace as written", () => {
    expect(formatWorkspaceRelativePath("/etc/hosts:4", "/home/me/repo")).toBe("/etc/hosts:4");
  });

  it("keeps the path as written when there is no workspace", () => {
    expect(formatWorkspaceRelativePath("./src/app.ts:7", undefined)).toBe("./src/app.ts:7");
  });

  it("roots a relative path at the workspace name", () => {
    expect(formatWorkspaceRelativePath("./src/app.ts:7", "/home/me/repo")).toBe(
      "repo/src/app.ts:7",
    );
    expect(formatWorkspaceRelativePath(".//src/app.ts", "/home/me/repo")).toBe("repo/src/app.ts");
    expect(formatWorkspaceRelativePath("src/app.ts", "/home/me/repo")).toBe("repo/src/app.ts");
  });

  it("does not repeat the workspace name on a path that already starts with it", () => {
    expect(formatWorkspaceRelativePath("repo/src/app.ts", "/home/me/repo")).toBe("repo/src/app.ts");
  });

  it("reads Windows paths with backslashes and compares them case-insensitively", () => {
    expect(formatWorkspaceRelativePath("C:\\Code\\Repo\\src\\app.ts:2", "C:\\Code\\Repo\\")).toBe(
      "Repo/src/app.ts:2",
    );
    expect(formatWorkspaceRelativePath("c:\\code\\repo\\src\\app.ts", "C:\\Code\\Repo")).toBe(
      "Repo/src/app.ts",
    );
    expect(formatWorkspaceRelativePath("/C:/Code/Repo/src/app.ts", "/C:/Code/Repo")).toBe(
      "Repo/src/app.ts",
    );
    expect(formatWorkspaceRelativePath("src\\app.ts", "C:\\Code\\Repo")).toBe("Repo/src/app.ts");
  });
});
