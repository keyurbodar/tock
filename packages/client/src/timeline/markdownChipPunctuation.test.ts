import type { Element, ElementContent, Root } from "hast";
import { describe, expect, it } from "vitest";
import { wordsHast } from "./markdown/wordsHast";

const render = (markdown: string) =>
  wordsHast(markdown, { math: false, breaks: false, escapeHtml: false, insights: false, extensions: {} });

const shape = (node: ElementContent): unknown =>
  node.type === "text" ? node.value : node.type === "element" ? { [node.tagName]: node.children.map(shape) } : null;
const firstBlock = (markdown: string) => ((render(markdown) as Root).children[0] as Element).children.map(shape);

describe("chat chip punctuation", () => {
  it("keeps punctuation right after a link or inline code with it on one line", () => {
    expect(firstBlock("see [docs](https://example.com), then `npm i`...; done")).toEqual([
      "see ",
      { span: [{ a: ["docs"] }, ","] },
      " then ",
      { span: [{ code: ["npm i"] }, "...;"] },
      " done",
    ]);
  });

  it("groups punctuation that ends the text without leaving an empty text", () => {
    expect(firstBlock("run `npm i`.")).toEqual(["run ", { span: [{ code: ["npm i"] }, "."] }]);
  });

  it("leaves text after other elements, and text without leading punctuation, alone", () => {
    expect(firstBlock("**bold**, [a](https://example.com) b")).toEqual([
      { strong: ["bold"] },
      ", ",
      { a: ["a"] },
      " b",
    ]);
  });

  it("reaches links nested in other inline elements", () => {
    expect(firstBlock("**[a](https://example.com)!**")).toEqual([{ strong: [{ span: [{ a: ["a"] }, "!"] }] }]);
  });
});
