import type { Element, Root } from "hast";
import { describe, expect, it } from "vitest";
import { wordsHast } from "./markdown/wordsHast";

const render = (markdown: string) =>
  wordsHast(markdown, { math: false, breaks: false, escapeHtml: false, insights: false, extensions: {} });

const headingIds = (markdown: string) =>
  (render(markdown) as Root).children
    .filter((node): node is Element => node.type === "element" && /^h[1-6]$/.test(node.tagName))
    .map((heading) => heading.properties.id);

describe("chat heading ids", () => {
  it("slugs each heading's whole text as GitHub does, behind the sanitizer's prefix", () => {
    expect(headingIds("# Hello **World**\n\n### `code` & stuff\n\n## Ünïcode Title!")).toEqual([
      "user-content-hello-world",
      "user-content-code--stuff",
      "user-content-ünïcode-title",
    ]);
  });

  it("numbers repeated headings in order", () => {
    expect(headingIds("# Intro\n\n## Intro\n\n## intro!")).toEqual([
      "user-content-intro",
      "user-content-intro-1",
      "user-content-intro-2",
    ]);
  });

  it("skips ids already in the message, written or numbered", () => {
    expect(headingIds('<h2 id="intro">Intro</h2>\n\n# Intro\n\n# Intro')).toEqual([
      "user-content-intro",
      "user-content-intro-1",
      "user-content-intro-2",
    ]);
    expect(headingIds("# Intro\n\n# Intro-1\n\n# Intro")).toEqual([
      "user-content-intro",
      "user-content-intro-1",
      "user-content-intro-2",
    ]);
  });

  it("gives no id to a heading with nothing to slug", () => {
    expect(headingIds("# !!!")).toEqual([undefined]);
  });
});
