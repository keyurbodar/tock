import { describe, expect, it } from "vitest";
import { classify } from "../src/channels/namer.js";

describe("channel tone", () => {
  it("is shared by chats of one kind and differs between kinds", () => {
    const crash = classify("There's a crash when I log in on Safari");
    const failingTest = classify("The checkout test keeps failing on CI");
    const refactor = classify("Refactor the billing function in typescript");
    const budget = classify("Draft a budget for the offsite");
    expect([crash.icon, failingTest.icon, refactor.icon, budget.icon]).toEqual(["bug", "bug", "code", "currency-dollar"]);
    expect(failingTest.tone).toBe(crash.tone);
    expect(new Set([crash.tone, refactor.tone, budget.tone]).size).toBe(3);
  });

  it("is the same every time for the same words", () => {
    expect(classify("hello there").tone).toBe(classify("hello there").tone);
  });
});
