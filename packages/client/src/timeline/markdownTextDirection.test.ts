import type { Element, ElementContent, Root } from "hast";
import { describe, expect, it } from "vitest";
import { wordsHast } from "./markdown/wordsHast";

const render = (markdown: string) =>
  wordsHast(markdown, { math: false, breaks: false, escapeHtml: false, insights: false, extensions: {} });

const blocks = (markdown: string) =>
  (render(markdown) as Root).children.filter((node): node is Element => node.type === "element");
const codeDirections = (node: Root | Element): unknown[] =>
  (node.children as ElementContent[]).flatMap((child) =>
    child.type !== "element"
      ? []
      : child.tagName === "code"
        ? [child.properties.dir ?? null]
        : codeDirections(child),
  );

describe("chat text direction", () => {
  it("gives each top-level block the direction of its own words", () => {
    expect(blocks("مرحبا بكم\n\nhello world\n\n- שלום\n- hello").map((block) => block.properties.dir)).toEqual([
      "rtl",
      "ltr",
      "rtl",
    ]);
  });

  it("counts words, not the language the block opens with", () => {
    expect(blocks("API هو واجهة برمجة\n\nUse the API ثم").map((block) => block.properties.dir)).toEqual([
      "rtl",
      "ltr",
    ]);
  });

  it("leaves inline code out of the count", () => {
    expect(blocks("`one two three four` مرحبا").map((block) => block.properties.dir)).toEqual(["rtl"]);
    expect(blocks("`שלום עולם` hi").map((block) => block.properties.dir)).toEqual(["ltr"]);
  });

  it("keeps words in separate raw HTML blocks apart", () => {
    expect(blocks("<ul><li>English</li><li>שלום</li><li>עולם</li></ul>")[0]!.properties.dir).toBe("rtl");
  });

  it("gives no direction to blocks without letters or to code blocks", () => {
    const [codeOnly, fenced] = blocks("`npm`\n\n```\nשלום\n```");
    expect(codeOnly!.properties).not.toHaveProperty("dir");
    expect(fenced!.tagName).toBe("pre");
    expect(fenced!.properties).not.toHaveProperty("dir");
  });

  it("isolates inline code left to right, but not code blocks", () => {
    const tree = render("مرحبا `a.b()` بكم\n\n```\ncode\n```") as Root;
    expect(codeDirections(tree)).toEqual(["ltr", null]);
  });
});
