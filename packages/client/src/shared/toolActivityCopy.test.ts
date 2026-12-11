import { describe, expect, it } from "vitest";
import { dynamicToolTitle, formatReadToolLabel, formatSearchToolLabel } from "./toolActivityCopy";

describe("formatSearchToolLabel", () => {
  it("says what was searched and where", () => {
    expect(formatSearchToolLabel({ input: { pattern: "TODO", glob: "*.ts", path: "/repo/src" } })).toBe("Searched TODO in src");
    expect(formatSearchToolLabel({ input: { glob: "*.ts", path: "/repo/src" } })).toBe("Searched files *.ts in src");
    expect(formatSearchToolLabel({ input: { glob: "*.ts", pattern: "TODO" } })).toBe("Searched files *.ts");
    expect(formatSearchToolLabel({ input: { pattern: "TODO" } })).toBe("Searched TODO");
    expect(formatSearchToolLabel({ input: { path: "/repo/src" } })).toBe("Searched in src");
  });

  it("has no label without a query, glob or target", () => {
    expect(formatSearchToolLabel({ input: { command: "ls" } })).toBeUndefined();
    expect(formatSearchToolLabel(undefined)).toBeUndefined();
  });

  it("resolves the label through the given resolver", () => {
    expect(formatSearchToolLabel({ input: { pattern: "TODO" } }, (message) => `[${message}]`)).toMatch(/^\[/);
  });
});

describe("formatReadToolLabel", () => {
  it("names the file read and how many more", () => {
    expect(formatReadToolLabel(" src/a.ts ")).toBe("Read src/a.ts");
    expect(formatReadToolLabel("src/a.ts", 2)).toBe("Read src/a.ts +2 more");
    expect(formatReadToolLabel("  ")).toBe("Read file");
    expect(formatReadToolLabel("", 3)).toBe("Read file +3 more");
  });
});

describe("dynamicToolTitle", () => {
  it("titles REPL and skill calls", () => {
    expect(dynamicToolTitle("js", { title: "Resize" })).toBe("Resize");
    expect(dynamicToolTitle("cua_repl.js", {})).toBe("Computer use");
    expect(dynamicToolTitle("js", {})).toBe("Run JavaScript");
    expect(dynamicToolTitle("Skill", { skill: "deploy" })).toBe("Skill: deploy");
    expect(dynamicToolTitle("Bash", {})).toBeUndefined();
  });
});
