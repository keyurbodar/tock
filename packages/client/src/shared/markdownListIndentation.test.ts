import { describe, expect, it } from "vitest";
import { expandIndentedCodeTabs } from "./markdownListIndentation";

describe("expandIndentedCodeTabs", () => {
  it("leaves text without tabs as written", () => {
    expect(expandIndentedCodeTabs("  foo", "-       foo", 0)).toBe("  foo");
  });

  it("expands a leading tab to the columns left before its tab stop past the marker", () => {
    expect(expandIndentedCodeTabs("\tfoo", "- \t\tfoo", 0)).toBe("  foo");
  });

  it("measures the marker from its own line, whatever precedes it", () => {
    const source = "intro\r  - \t\tfoo";
    expect(expandIndentedCodeTabs("\tfoo", source, source.indexOf("-"))).toBe("    foo");
  });

  it("expands later lines only up to the first line's content column", () => {
    expect(expandIndentedCodeTabs("\tfoo\n\t\tbar", "- \t\tfoo\n\t\t\tbar", 0)).toBe("  foo\n  \tbar");
  });
});
