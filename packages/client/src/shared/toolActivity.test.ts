import { describe, expect, it } from "vitest";
import {
  claudeSkillInvocation,
  classifyToolActivity,
  collectToolFilePaths,
  describeDynamicToolTitle,
  dynamicToolSurface,
  isJavaScriptReplTool,
  searchToolLabelParts,
} from "./toolActivity";

describe("claudeSkillInvocation", () => {
  it("reads the skill name and arguments of Claude's Skill tool", () => {
    expect(claudeSkillInvocation("Skill", { skill: " deploy ", args: " --prod " })).toEqual({ name: "deploy", args: "--prod" });
    expect(claudeSkillInvocation("Skill", { skill: "deploy" })).toEqual({ name: "deploy", args: undefined });
  });

  it("is absent for other tools or a Skill call without a name", () => {
    expect(claudeSkillInvocation("Bash", { skill: "deploy" })).toBeUndefined();
    expect(claudeSkillInvocation("Skill", { skill: "  " })).toBeUndefined();
    expect(claudeSkillInvocation("Skill", "deploy")).toBeUndefined();
  });
});

describe("JavaScript REPL tools", () => {
  it("recognises the REPL tool names only", () => {
    expect(["js", "cua_repl.js", "node_repl.js"].map(isJavaScriptReplTool)).toEqual([true, true, true]);
    expect(["javascript", "JS", "bash", null, undefined].map(isJavaScriptReplTool)).toEqual([false, false, false, false, false]);
  });

  it("puts REPL code that drives the computer on the computer surface", () => {
    expect(dynamicToolSurface("cua_repl.js", {})).toBe("computer");
    expect(dynamicToolSurface("js", { code: "await sky.click(1, 2)" })).toBe("computer");
    expect(dynamicToolSurface("node_repl.js", { code: "import x from '@oai/sky'" })).toBe("computer");
    expect(dynamicToolSurface("js", { code: "console.log(1)" })).toBeUndefined();
    expect(dynamicToolSurface("bash", { code: "sky.click()" })).toBeUndefined();
  });

  it("titles a REPL call by its own title, a meaningful retained title, or what it drives", () => {
    expect(describeDynamicToolTitle("js", { title: " Resize image " }, "Old")).toEqual({ kind: "title", title: "Resize image" });
    expect(describeDynamicToolTitle("js", {}, "Parse logs")).toEqual({ kind: "title", title: "Parse logs" });
    expect(describeDynamicToolTitle("node_repl.js", {}, "NODE_REPL.JS")).toEqual({ kind: "run-javascript" });
    expect(describeDynamicToolTitle("js", {}, "JS")).toEqual({ kind: "run-javascript" });
    expect(describeDynamicToolTitle("cua_repl.js", {}, null)).toEqual({ kind: "computer-use" });
    expect(describeDynamicToolTitle("Skill", { skill: "deploy" })).toEqual({ kind: "skill", name: "deploy" });
    expect(describeDynamicToolTitle("Bash", {})).toBeUndefined();
  });
});

describe("collectToolFilePaths", () => {
  it("collects the file paths a tool call names, nested ones included, each once", () => {
    expect(
      collectToolFilePaths({
        path: " src/a.ts ",
        input: { file_path: "src/b.ts", oldPath: "src/a.ts" },
        changes: [{ newPath: "src/c.ts" }, { filename: "src/d.ts" }],
        locations: [{ relativePath: "src/e.ts" }],
      }),
    ).toEqual(["src/a.ts", "src/e.ts", "src/b.ts", "src/c.ts", "src/d.ts"]);
    expect(collectToolFilePaths({ item: { result: { data: { fileName: "deep.ts" } } } })).toEqual(["deep.ts"]);
    expect(collectToolFilePaths({ rawInput: { filePath: "raw.ts" } })).toEqual(["raw.ts"]);
  });

  it("collects nothing from data without paths", () => {
    expect(collectToolFilePaths(undefined)).toEqual([]);
    expect(collectToolFilePaths({ command: "ls", path: "  " })).toEqual([]);
    expect(collectToolFilePaths("src/a.ts")).toEqual([]);
  });

  it("stops at eight paths and at five levels of nesting", () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ path: `f${index}.ts` }));
    expect(collectToolFilePaths({ changes: many })).toEqual(many.slice(0, 8).map((entry) => entry.path));
    expect(collectToolFilePaths({ item: { input: { result: { data: { path: "four.ts" } } } } })).toEqual(["four.ts"]);
    expect(collectToolFilePaths({ item: { input: { result: { data: { item: { path: "five.ts" } } } } } })).toEqual([]);
  });
});

describe("searchToolLabelParts", () => {
  it("reads the query, glob and the target folder's name from the call's input", () => {
    expect(searchToolLabelParts({ rawInput: { pattern: " TODO ", glob: "*.ts", path: "/repo/src/" } })).toEqual({
      query: "TODO",
      glob: "*.ts",
      target: "src",
    });
    expect(searchToolLabelParts({ input: { query: "fetch", include: "**/*.tsx", cwd: "C:\\work\\app" } })).toEqual({
      query: "fetch",
      glob: "**/*.tsx",
      target: "app",
    });
  });

  it("takes the first input that has fields: rawInput, then input, then the item's input, then the data itself", () => {
    expect(searchToolLabelParts({ rawInput: {}, input: { regex: "a+" }, item: { input: { regex: "b+" } } }).query).toBe("a+");
    expect(searchToolLabelParts({ rawInput: {}, input: {}, item: { input: { needle: "b+" } } }).query).toBe("b+");
    expect(searchToolLabelParts({ searchTerm: "c+", directory: "./" })).toEqual({ query: "c+", glob: undefined, target: undefined });
  });

  it("skips blank keys and finds nothing without a search", () => {
    expect(searchToolLabelParts({ input: { pattern: " ", query: "real", globPattern: "*.md", root: "." } })).toEqual({
      query: "real",
      glob: "*.md",
      target: undefined,
    });
    expect(searchToolLabelParts(undefined)).toEqual({ query: undefined, glob: undefined, target: undefined });
  });
});

describe("classifyToolActivity", () => {
  it("classifies by item type, request kind, ACP kind, then tool name", () => {
    expect(classifyToolActivity({ itemType: "command_execution" })).toBe("command");
    expect(classifyToolActivity({ itemType: "image_view" })).toBe("read");
    expect(classifyToolActivity({ itemType: "file_change" })).toBe("file_change");
    expect(classifyToolActivity({ itemType: "web_search" })).toBe("search");
    expect(classifyToolActivity({ requestKind: " Command " })).toBe("command");
    expect(classifyToolActivity({ data: { kind: "execute" } })).toBe("command");
    expect(classifyToolActivity({ requestKind: "file-change" })).toBe("file_change");
    expect(classifyToolActivity({ data: { kind: "Delete" } })).toBe("file_change");
    expect(classifyToolActivity({ data: { kind: "search" } })).toBe("search");
    expect(classifyToolActivity({ data: { toolName: "Grep" } })).toBe("search");
    expect(classifyToolActivity({ requestKind: "file-read" })).toBe("read");
    expect(classifyToolActivity({ data: { item: { tool: "run_shell" } } })).toBe("other");
    expect(classifyToolActivity({ data: { item: { tool: "Bash" } } })).toBe("command");
    expect(classifyToolActivity({ data: { toolName: "read_file" } })).toBe("read");
    expect(classifyToolActivity({ data: { toolName: "mcp__fs__read" } })).toBe("other");
    expect(classifyToolActivity({})).toBe("other");
  });
});
