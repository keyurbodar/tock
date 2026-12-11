import { describe, expect, it } from "vitest";
import { formatFilePathPosition, splitFilePathPosition } from "./fileLinks";

describe("formatFilePathPosition", () => {
  it("writes the path alone when there is no line", () => {
    expect(formatFilePathPosition({ path: "src/a.ts" })).toBe("src/a.ts");
  });

  it("appends the line, and the column when there is one", () => {
    expect(formatFilePathPosition({ path: "src/a.ts", line: 12 })).toBe("src/a.ts:12");
    expect(formatFilePathPosition({ path: "src/a.ts", line: 12, column: 4 })).toBe("src/a.ts:12:4");
  });

  it("round-trips what splitFilePathPosition reads", () => {
    expect(formatFilePathPosition(splitFilePathPosition("/tmp/x.rs:7:3"))).toBe("/tmp/x.rs:7:3");
  });
});
