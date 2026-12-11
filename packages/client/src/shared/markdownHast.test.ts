import type { Element, ElementContent, Root } from "hast";
import { describe, expect, it } from "vitest";
import { wordsHast } from "../timeline/markdown/wordsHast";

const render = (markdown: string) =>
  wordsHast(markdown, { math: false, breaks: false, escapeHtml: false, insights: false, extensions: {} });

const elements = (node: Root | Element, tagName: string): Element[] =>
  (node.children as ElementContent[]).flatMap((child) =>
    child.type !== "element" ? [] : [...(child.tagName === tagName ? [child] : []), ...elements(child, tagName)],
  );
const images = (markdown: string) => elements(render(markdown) as Root, "img").map((image) => image.properties);
const hrefs = (markdown: string) => elements(render(markdown) as Root, "a").map((anchor) => anchor.properties.href);

describe("chat images", () => {
  it("marks an image that is alone in its block, through a link or emphasis", () => {
    const standalone = images(
      "![a](https://x.test/a.png)\n\n[![b](https://x.test/b.png)](https://x.test)\n\n**![c](https://x.test/c.png)**\n\n- ![d](https://x.test/d.png)\n\n> ![e](https://x.test/e.png)",
    ).map((image) => image.dataStandalone);
    expect(standalone).toEqual([true, true, true, true, true]);
  });

  it("does not mark an image beside text or inside other inline elements", () => {
    expect(images("text ![a](https://x.test/a.png)")[0]).not.toHaveProperty("dataStandalone");
    expect(images('<div><span><img src="https://x.test/b.png"></span></div>')[0]).not.toHaveProperty(
      "dataStandalone",
    );
    expect(images("![a](https://x.test/a.png) ![b](https://x.test/b.png)")).toEqual([
      expect.not.objectContaining({ dataStandalone: true }),
      expect.not.objectContaining({ dataStandalone: true }),
    ]);
  });

  it("keeps an upper-case scheme's image and its title", () => {
    expect(images('![a](HTTPS://x.test/a.png "Chart")')[0]).toMatchObject({
      src: "https://x.test/a.png",
      dataMarkdownTitle: "Chart",
    });
  });

  it("keeps a Windows drive image's path for the renderer to resolve", () => {
    const [image] = images("![a](C:\\img\\a.png)");
    expect(image).toMatchObject({ dataLocalSrc: "C:\\img\\a.png" });
    expect(image).not.toHaveProperty("src");
  });

  it("moves the first dark and light sources of a picture onto its image and drops every source", () => {
    const tree = render(
      '<picture><source media="(prefers-color-scheme: dark)" srcset="HTTPS://x.test/dark.png 2x, https://x.test/d2.png"><source media="(prefers-color-scheme: dark)" srcset="https://x.test/dark2.png"><source media="print" srcset="https://x.test/print.png"><source media="(prefers-color-scheme: light)" srcset="C:\\img\\light.png"><img src="https://x.test/a.png"></picture>',
    ) as Root;
    const [picture] = elements(tree, "picture");
    expect(picture!.children.filter((child) => child.type === "element").map((child) => (child as Element).tagName)).toEqual([
      "img",
    ]);
    expect(elements(picture!, "img")[0]!.properties).toMatchObject({
      src: "https://x.test/a.png",
      dataDarkSrc: "https://x.test/dark.png",
      dataLightSrc: "file:///C:/img/light.png",
    });
  });
});

describe("chat links", () => {
  it("lower-cases accepted file link schemes so the sanitizer keeps them", () => {
    expect(hrefs("[f](FILE:///tmp/a.ts) [s](SANDBOX:/tmp/a.ts) [v](VSCODE://file/tmp/a.ts) [h](HTTPS://x.test/a)")).toEqual([
      "file:///tmp/a.ts",
      "sandbox:/tmp/a.ts",
      "vscode://file/tmp/a.ts",
      "https://x.test/a",
    ]);
  });

  it("empties a sandbox link that names no local file", () => {
    expect(hrefs("[s](sandbox://server/share/a.ts)")).toEqual([""]);
  });

  it("keeps relative links as written", () => {
    expect(hrefs("[r](docs/a.md#intro)")).toEqual(["docs/a.md#intro"]);
  });
});

describe("chat sanitizing", () => {
  it("drops event handlers and script URLs from raw HTML", () => {
    const tree = render('a <b onclick="steal()">b</b> <img src="javascript:alert(1)"> <a href="javascript:x">c</a>') as Root;
    expect(elements(tree, "b")[0]!.properties).toEqual({});
    expect(elements(tree, "img")[0]!.properties).not.toHaveProperty("src");
    expect(elements(tree, "a")[0]!.properties).not.toHaveProperty("href");
  });
});
