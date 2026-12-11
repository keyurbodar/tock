import { describe, expect, it } from "vitest";
import * as DateTime from "effect/DateTime";
import { ProviderDriverKind, ThreadId, TurnItemId, type OrchestrationV2TurnItem } from "../contracts";
import { commandItemOutput } from "./commandOutput";

type CommandItem = Extract<OrchestrationV2TurnItem, { type: "command_execution" }>;

const BEFORE_CUTOFF = DateTime.makeUnsafe("2026-10-04T12:00:00Z");
const AFTER_CUTOFF = DateTime.makeUnsafe("2026-10-09T00:00:00Z");

function command(overrides: Partial<CommandItem> & { driver?: string }): CommandItem {
  const { driver = "claudeAgent", ...rest } = overrides;
  return {
    id: TurnItemId.make("cmd"),
    threadId: ThreadId.make("thread"),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: { driver: ProviderDriverKind.make(driver), nativeId: null, strength: "strong" },
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: BEFORE_CUTOFF,
    completedAt: null,
    updatedAt: AFTER_CUTOFF,
    type: "command_execution",
    input: "ls",
    ...rest,
  };
}

const envelope = (stdout: string, stderr: string) => JSON.stringify({ stdout, stderr, interrupted: false });

describe("commandItemOutput", () => {
  it("unwraps an early Claude row's raw Bash envelope into stdout then stderr", () => {
    expect(commandItemOutput(command({ output: envelope("a.txt\n", "warn: x") }))).toBe("a.txt\nwarn: x");
    expect(commandItemOutput(command({ output: envelope("a.txt", "warn: x") }))).toBe("a.txt\nwarn: x");
    expect(commandItemOutput(command({ output: "  " + envelope("only out", "") }))).toBe("only out");
    expect(commandItemOutput(command({ output: envelope("  ", "only err") }))).toBe("only err");
    expect(commandItemOutput(command({ output: envelope("", "") }))).toBe("");
  });

  it("uses updatedAt when the row has no start time", () => {
    expect(commandItemOutput(command({ startedAt: null, updatedAt: BEFORE_CUTOFF, output: envelope("out", "") }))).toBe("out");
    expect(commandItemOutput(command({ startedAt: null, output: envelope("out", "") }))).toBe(envelope("out", ""));
  });

  it("shows stored bytes as they are for rows that never stored envelopes", () => {
    const raw = envelope("out", "err");
    expect(commandItemOutput(command({ startedAt: AFTER_CUTOFF, output: raw }))).toBe(raw);
    expect(commandItemOutput(command({ driver: "codex", output: raw }))).toBe(raw);
    expect(commandItemOutput(command({ nativeItemRef: null, output: raw }))).toBe(raw);
  });

  it("shows an early Claude row's output as is when it is not a Bash envelope", () => {
    expect(commandItemOutput(command({ output: "plain text" }))).toBe("plain text");
    expect(commandItemOutput(command({ output: '{"stdout": 1}' }))).toBe('{"stdout": 1}');
    expect(commandItemOutput(command({}))).toBeUndefined();
  });
});
