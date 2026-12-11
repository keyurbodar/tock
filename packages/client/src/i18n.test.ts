import { describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, getActiveLocale, m, msg } from "./i18n";

describe("getActiveLocale", () => {
  it("is always English, the only language Kiko ships", () => {
    expect(getActiveLocale()).toBe("en");
    expect(getActiveLocale()).toBe(DEFAULT_LOCALE);
  });
});

describe("m", () => {
  it("returns a message without arguments unchanged", () => {
    expect(m("Hello")).toBe("Hello");
    expect(m("Issue #4")).toBe("Issue #4");
  });

  it("fills simple arguments and formats numbers with grouping", () => {
    expect(m("Hi {name}, welcome", { name: "Ada" })).toBe("Hi Ada, welcome");
    expect(m("{count} files", { count: 1234 })).toBe("1,234 files");
    expect(m("{a} and {b}", { a: "x", b: "y" })).toBe("x and y");
  });

  it("keeps a placeholder whose value is missing", () => {
    expect(m("Hi {name}")).toBe("Hi {name}");
    expect(m("Hi {name} and {other}", { other: "Bo" })).toBe("Hi {name} and Bo");
  });

  it("formats a number argument", () => {
    expect(m("Total: {n, number}", { n: "1500" })).toBe("Total: 1,500");
  });

  it("picks the plural case and substitutes # with the count", () => {
    const source = "{count, plural, one {# file} other {# files}} changed";
    expect(m(source, { count: 1 })).toBe("1 file changed");
    expect(m(source, { count: 2 })).toBe("2 files changed");
    expect(m(source, { count: 1000 })).toBe("1,000 files changed");
  });

  it("prefers an exact =N case over the plural keyword", () => {
    const source = "{count, plural, =0 {no files} one {# file} other {# files}}";
    expect(m(source, { count: 0 })).toBe("no files");
    expect(m(source, { count: 1 })).toBe("1 file");
  });

  it("applies a plural offset to keyword selection and #, but not to exact cases", () => {
    const source = "{n, plural, offset:1 =1 {just you} one {you and # other} other {you and # others}}";
    expect(m(source, { n: 1 })).toBe("just you");
    expect(m(source, { n: 2 })).toBe("you and 1 other");
    expect(m(source, { n: 3 })).toBe("you and 2 others");
  });

  it("uses ordinal rules for selectordinal", () => {
    const source = "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
    expect([1, 2, 3, 4, 11, 22].map((n) => m(source, { n }))).toEqual(["1st", "2nd", "3rd", "4th", "11th", "22nd"]);
  });

  it("selects a case by value and falls back to other, then to nothing", () => {
    const source = "{who, select, female {She} male {He} other {They}} replied";
    expect(m(source, { who: "female" })).toBe("She replied");
    expect(m(source, { who: "male" })).toBe("He replied");
    expect(m(source, { who: "robot" })).toBe("They replied");
    expect(m("[{who, select, a {A}}]", { who: "b" })).toBe("[]");
  });

  it("renders nested arguments inside a chosen case", () => {
    const source = "{kind, select, file {{count, plural, one {# file by {author}} other {# files by {author}}}} other {nothing}}";
    expect(m(source, { kind: "file", count: 3, author: "Ada" })).toBe("3 files by Ada");
    expect(m(source, { kind: "dir", count: 3, author: "Ada" })).toBe("nothing");
  });

  it("leaves # literal outside a plural", () => {
    expect(m("Issue #{n}", { n: 5 })).toBe("Issue #5");
  });

  it("returns the source when its braces are unbalanced", () => {
    expect(m("broken {name", { name: "x" })).toBe("broken {name");
    expect(m("{n, plural, one {# x other {y}}", { n: 1 })).toBe("{n, plural, one {# x other {y}}");
  });
});

describe("msg", () => {
  it("returns the source as is when there is nothing to carry", () => {
    expect(msg("Plain")).toBe("Plain");
    expect(msg("Hi {name}", { $context: "greeting" })).toBe("Hi {name}");
  });

  it("carries its variables until m formats it, and m's variables win", () => {
    const marked = msg("Hi {name}, {count, plural, one {# task} other {# tasks}}", { name: "Ada", count: 2, $context: "x" });
    expect(marked).not.toBe("Hi {name}, {count, plural, one {# task} other {# tasks}}");
    expect(m(marked)).toBe("Hi Ada, 2 tasks");
    expect(m(marked, { name: "Bo" })).toBe("Hi Bo, 2 tasks");
  });
});
