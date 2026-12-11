import { describe, expect, it } from "vitest";
import { markdownProseDirection, textDirection } from "./textDirection";

describe("textDirection", () => {
  it("is ltr for text with only left-to-right letters and undefined without letters", () => {
    expect(textDirection("hello world")).toBe("ltr");
    expect(textDirection("42 + 7 = 49")).toBeUndefined();
  });

  it("is rtl for Hebrew and Arabic prose", () => {
    expect(textDirection("שלום עולם")).toBe("rtl");
    expect(textDirection("مرحبا بكم")).toBe("rtl");
  });

  it("follows the sentence's main language when it opens with an English term", () => {
    expect(textDirection("API هي واجهة برمجة التطبيقات")).toBe("rtl");
    expect(textDirection("Use the API ثم")).toBe("ltr");
  });

  it("ignores words without letters when counting", () => {
    expect(textDirection("1 2 3 4 שלום")).toBe("rtl");
  });

  it("lets most sentences win over one long English sentence", () => {
    expect(textDirection("This sentence has many more English words than the rest. مرحبا بكم. كيف حالك؟")).toBe(
      "rtl",
    );
  });

  it("breaks a sentence tie by the whole text's words, then by the first word", () => {
    expect(textDirection("Hi. مرحبا بكم اليوم")).toBe("rtl");
    expect(textDirection("Hi there friends. مرحبا")).toBe("ltr");
    expect(textDirection("Hello world. مرحبا بكم")).toBe("ltr");
    expect(textDirection("مرحبا بكم. Hello world")).toBe("rtl");
  });
});

describe("markdownProseDirection", () => {
  it("reads only prose, not code or URLs", () => {
    expect(markdownProseDirection("`const answer = compute(value)` مرحبا")).toBe("rtl");
    expect(markdownProseDirection("مرحبا https://example.com/an/english/path/with/words")).toBe("rtl");
    expect(markdownProseDirection("שלום <https://example.com/english/words/here>")).toBe("rtl");
    expect(markdownProseDirection("```\nlots of english code words here\n```\nשלום")).toBe("rtl");
  });

  it("is undefined when everything is code", () => {
    expect(markdownProseDirection("`npm install`")).toBeUndefined();
  });

  it("is ltr for English prose", () => {
    expect(markdownProseDirection("Run the **tests** first.")).toBe("ltr");
  });
});
