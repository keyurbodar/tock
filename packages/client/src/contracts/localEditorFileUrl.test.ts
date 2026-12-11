import { describe, expect, it } from "vitest";
import { isLocalEditorFileUrl } from ".";

describe("isLocalEditorFileUrl", () => {
  it.each([
    "vscode://file/Users/me/app/src/main.ts",
    "vscode://file/Users/me/app/src/main.ts:12:4",
    "cursor://file/home/me/app.ts:3",
    "vscode-insiders://file/tmp/a.ts",
    "vscodium://file/tmp/a.ts",
    "vscode://FILE/tmp/a.ts",
  ])("opens %s as a local editor file", (href) => {
    expect(isLocalEditorFileUrl(new URL(href))).toBe(true);
  });

  it.each([
    ["a non-editor scheme", "https://file/tmp/a.ts"],
    ["an editor without file:line:col addressing", "zed://file/tmp/a.ts"],
    ["an editor link to another host", "vscode://vscode-remote/ssh-remote+box/tmp/a.ts"],
    ["a port", "vscode://file:8080/tmp/a.ts"],
    ["a username", "vscode://me@file/tmp/a.ts"],
    ["a password", "vscode://:secret@file/tmp/a.ts"],
    ["no path", "vscode://file/"],
  ])("rejects %s", (_reason, href) => {
    expect(isLocalEditorFileUrl(new URL(href))).toBe(false);
  });
});
