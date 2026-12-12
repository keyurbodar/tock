import { describe, expect, it } from "vitest";
import { markdownImageSourceFragment } from "./markdownImages";

describe("markdownImageSourceFragment", () => {
  it("reads the fragment after any query, inside angle brackets too", () => {
    expect(markdownImageSourceFragment("chart.png?v=2#gh-dark-mode-only")).toBe("#gh-dark-mode-only");
    expect(markdownImageSourceFragment(" <my chart.png#light> ")).toBe("#light");
  });

  it("is empty when the source has no fragment", () => {
    expect(markdownImageSourceFragment("chart.png?v=2")).toBe("");
  });
});
