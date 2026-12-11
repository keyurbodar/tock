import { describe, expect, it } from "vitest";
import { htmlRenderReferencesEqual, readHtmlRenderReference, type HtmlRenderReference } from "./htmlRender";

describe("readHtmlRenderReference", () => {
  it("rejects values without an attachment, a title and a finite height", () => {
    expect(readHtmlRenderReference(null)).toBeUndefined();
    expect(readHtmlRenderReference({ attachmentId: "", title: "t", height: 100 })).toBeUndefined();
    expect(readHtmlRenderReference({ attachmentId: "a", height: 100 })).toBeUndefined();
    expect(readHtmlRenderReference({ attachmentId: "a", title: "t", height: Number.NaN })).toBeUndefined();
  });

  it("keeps the height within the frame's bounds, rounded", () => {
    expect(readHtmlRenderReference({ attachmentId: "a", title: "Chart", height: 300.6 })?.height).toBe(301);
    expect(readHtmlRenderReference({ attachmentId: "a", title: "Chart", height: 10 })?.height).toBe(80);
    expect(readHtmlRenderReference({ attachmentId: "a", title: "Chart", height: 9_000 })?.height).toBe(2000);
  });

  it("names an untitled render HTML", () => {
    expect(readHtmlRenderReference({ attachmentId: "a", title: "  ", height: 100 })?.title).toBe("HTML");
  });

  it("reads measured heights per width, sorted by width and clamped", () => {
    expect(
      readHtmlRenderReference({
        attachmentId: "a",
        title: "Chart",
        height: 100,
        heights: [
          [800, 300.4],
          [400, 5_000],
        ],
      }),
    ).toEqual({
      attachmentId: "a",
      title: "Chart",
      height: 100,
      heights: [
        [400, 2000],
        [800, 300],
      ],
    });
  });

  it("drops measured heights when any entry is malformed, or there are none or too many", () => {
    const heightsOf = (heights: unknown) =>
      readHtmlRenderReference({ attachmentId: "a", title: "Chart", height: 100, heights });
    expect(heightsOf([[800, 300], [0, 300]])).not.toHaveProperty("heights");
    expect(heightsOf([[800.5, 300]])).not.toHaveProperty("heights");
    expect(heightsOf([[800, "300"]])).not.toHaveProperty("heights");
    expect(heightsOf([])).not.toHaveProperty("heights");
    expect(heightsOf(Array.from({ length: 25 }, (_, index) => [index + 1, 300]))).not.toHaveProperty("heights");
    expect(heightsOf(Array.from({ length: 24 }, (_, index) => [index + 1, 300]))?.heights).toHaveLength(24);
  });
});

describe("htmlRenderReferencesEqual", () => {
  const reference: HtmlRenderReference = {
    attachmentId: "a",
    title: "Chart",
    height: 300,
    heights: [
      [400, 500],
      [800, 300],
    ],
  };

  it("is true for the same render read twice", () => {
    expect(htmlRenderReferencesEqual(reference, { ...reference, heights: [[400, 500], [800, 300]] })).toBe(true);
  });

  it("is false when any field or measured height differs", () => {
    expect(htmlRenderReferencesEqual(reference, { ...reference, attachmentId: "b" })).toBe(false);
    expect(htmlRenderReferencesEqual(reference, { ...reference, title: "Other" })).toBe(false);
    expect(htmlRenderReferencesEqual(reference, { ...reference, height: 301 })).toBe(false);
    expect(htmlRenderReferencesEqual(reference, { ...reference, heights: [[400, 500]] })).toBe(false);
    expect(htmlRenderReferencesEqual(reference, { ...reference, heights: [[400, 500], [800, 301]] })).toBe(false);
    expect(htmlRenderReferencesEqual(reference, { ...reference, heights: [[400, 500], [900, 300]] })).toBe(false);
  });
});
