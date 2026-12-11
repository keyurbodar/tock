import type { Element, Root } from "hast";
import { describe, expect, it } from "vitest";
import { markdownTree } from "../timeline/markdown/wordsHast";
import { codexFileCitationMarkdown, resolveCodexFileCitationLink } from "./codexFileCitations";
import { parseMarkdownFileLink } from "./markdownLinks";

const linkOf = (markdown: string) => {
  const paragraph = (markdownTree(markdown) as Root).children[0] as Element;
  const anchor = paragraph.children[0] as Element;
  return {
    tag: anchor.tagName,
    href: String(anchor.properties.href),
    children: anchor.children.map((child) => (child.type === "text" ? child.value : child.type)),
  };
};

describe("resolveCodexFileCitationLink", () => {
  it("is null without a path", () => {
    expect(resolveCodexFileCitationLink(null)).toBeNull();
    expect(resolveCodexFileCitationLink({ path: "  " })).toBeNull();
  });

  it("links the file, labelled by its name, at the cited line", () => {
    expect(resolveCodexFileCitationLink({ path: "src/app.ts", line_range_start: "12" })).toEqual({
      path: "src/app.ts",
      href: "src/app.ts#L12",
      label: "app.ts",
      lineRangeStart: 12,
    });
  });

  it("ignores a line that is not a positive whole number", () => {
    for (const line of ["0", "-3", "1.5", "  ", "twelve", null, undefined]) {
      const link = resolveCodexFileCitationLink({ path: "src/app.ts", line_range_start: line });
      expect(link?.href).toBe("src/app.ts");
      expect(link).not.toHaveProperty("lineRangeStart");
    }
  });

  it("escapes characters that would end the path early, so the link opens that file", () => {
    const link = resolveCodexFileCitationLink({ path: "docs/a#b?.md", line_range_start: "3" })!;
    expect(parseMarkdownFileLink(link.href)).toEqual({ path: "./docs/a#b?.md", line: 3 });
  });

  it("writes a forward-slash network path as a Windows share", () => {
    expect(resolveCodexFileCitationLink({ path: "//server/share/a.ts" })?.href).toBe("\\\\server\\share\\a.ts");
  });

  it("keeps a relative path with a colon from reading as a URL scheme", () => {
    expect(resolveCodexFileCitationLink({ path: "notes:2024/a.md" })?.href).toBe("./notes:2024/a.md");
  });
});

describe("codexFileCitationMarkdown", () => {
  it("reads back as a link whose text is the label, with Markdown syntax kept literal", () => {
    const citation = resolveCodexFileCitationLink({ path: "src/*draft*.md" })!;
    expect(linkOf(codexFileCitationMarkdown(citation))).toEqual({
      tag: "a",
      href: citation.href,
      children: ["*draft*.md"],
    });
  });

  it("reads back as one link even when the path holds a closing angle bracket", () => {
    const citation = resolveCodexFileCitationLink({ path: "a>b/c.ts", line_range_start: "3" })!;
    const link = linkOf(codexFileCitationMarkdown(citation));
    expect(link.tag).toBe("a");
    expect(link.children).toEqual(["c.ts"]);
    expect(parseMarkdownFileLink(link.href)).toEqual({ path: "./a>b/c.ts", line: 3 });
  });
});
