import { describe, expect, it } from "vitest";
import { backgroundWorkHoldsCompletion } from "./orchestrationV2PendingBackgroundWork";

describe("backgroundWorkHoldsCompletion", () => {
  it("holds for subagents and background tasks", () => {
    expect(backgroundWorkHoldsCompletion([{ kind: "subagent" }])).toBe(true);
    expect(backgroundWorkHoldsCompletion([{ kind: "command" }, { kind: "background_task" }])).toBe(true);
  });

  it("does not hold for commands and monitors unless the agent awaits them", () => {
    expect(backgroundWorkHoldsCompletion([{ kind: "command" }, { kind: "monitor" }])).toBe(false);
    expect(backgroundWorkHoldsCompletion([{ kind: "monitor", awaited: true }])).toBe(true);
    expect(backgroundWorkHoldsCompletion([{ kind: "command", awaited: true }])).toBe(true);
  });

  it("does not hold with no pending work", () => {
    expect(backgroundWorkHoldsCompletion([])).toBe(false);
  });
});
