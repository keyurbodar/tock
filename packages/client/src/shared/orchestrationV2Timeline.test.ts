import { describe, expect, it } from "vitest";
import { looksLikeInterimNarration } from "./orchestrationV2Timeline";

describe("looksLikeInterimNarration", () => {
  it.each([
    "Let me check the logs.",
    "  I'll run the tests now.",
    "I’m going to inspect the config",
    "I am now reading the file",
    "Now I'm still checking the build",
    "Now let me look at it",
    "Checking the deploy status…",
  ])("treats %j as work-in-progress narration", (text) => {
    expect(looksLikeInterimNarration(text)).toBe(true);
  });

  it.each([
    "Let me know if you need anything else.",
    "The tests pass and the fix is merged.",
    "I'll be honest: this is done.",
    "Done. Checked everything.",
    "",
  ])("treats %j as an answer", (text) => {
    expect(looksLikeInterimNarration(text)).toBe(false);
  });
});
