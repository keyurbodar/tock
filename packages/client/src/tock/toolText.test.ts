import { describe, expect, it } from "vitest";
import { presentToolText } from "./toolText";

describe("presentToolText", () => {
  it("keeps text and JSON as they are", () => {
    expect(presentToolText("line 1\nline 2")).toBe("line 1\nline 2");
    expect(presentToolText('{"ok":true}')).toBe('{"ok":true}');
  });

  it("shows raw bytes as their size", () => {
    expect(presentToolText("\u0089PNG\r\n\u001a\n\u0000\u0000\u0000\rIHDR")).toBe("Binary data, 17 B");
  });

  it("replaces a binary string inside a JSON result and keeps its metadata", () => {
    const text = JSON.stringify({ meta: { name: "shot.png", mime: "image/png" }, text: "\uFFFDPNG\r\n\u001a\n\u0000\u0000\u0000" });
    expect(JSON.parse(presentToolText(text))).toEqual({ meta: { name: "shot.png", mime: "image/png" }, text: "Binary data, 13 B" });
  });
});
