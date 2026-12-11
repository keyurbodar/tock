import { describe, expect, it } from "vitest";
import * as DateTime from "effect/DateTime";
import { ThreadId, TurnItemId, type OrchestrationV2TurnItem, type OrchestrationV2TurnItemStatus } from "../contracts";
import { toolCallLines, turnItemDetailRevision, turnItemHasDetail } from "./itemDetail";

const UPDATED_AT = "2026-10-01T12:34:56.000Z";
const base = {
  id: TurnItemId.make("item"),
  threadId: ThreadId.make("thread"),
  runId: null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed" as OrchestrationV2TurnItemStatus,
  title: null,
  startedAt: null,
  completedAt: null,
  updatedAt: DateTime.makeUnsafe(UPDATED_AT),
};

const command = (fields: Partial<Extract<OrchestrationV2TurnItem, { type: "command_execution" }>>): OrchestrationV2TurnItem => ({
  ...base,
  type: "command_execution",
  input: "ls",
  ...fields,
});
const tool = (fields: Partial<Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>>): OrchestrationV2TurnItem => ({
  ...base,
  type: "dynamic_tool",
  toolName: "fetch",
  input: {},
  ...fields,
});
const reasoning = (text: string): OrchestrationV2TurnItem => ({ ...base, type: "reasoning", text, streaming: false });

describe("toolCallLines", () => {
  it("shows a command, or each argument as a line", () => {
    expect(toolCallLines({ command: "  npm test  " })).toEqual({ command: "npm test", args: null, argsText: null });
    expect(toolCallLines({ command: "  " })).toEqual({ command: null, args: null, argsText: null });
    expect(toolCallLines({ args: { url: "https://a.example", depth: 2, reset: "", target: null, skip: undefined } })).toEqual({
      command: null,
      args: [
        ["url", "https://a.example"],
        ["depth", "2"],
        ["reset", '""'],
        ["target", "null"],
      ],
      argsText: null,
    });
  });

  it("shows a summarized or non-object input as text", () => {
    const summarized = { truncated: true, summary: "{ big }" };
    expect(toolCallLines({ args: summarized })).toEqual({ command: null, args: null, argsText: JSON.stringify(summarized, null, 2) });
    expect(toolCallLines({ args: { truncated: true, summary: 3 } }).args).toEqual([
      ["truncated", "true"],
      ["summary", "3"],
    ]);
    expect(toolCallLines({ args: "raw input" })).toEqual({ command: null, args: null, argsText: "raw input" });
    expect(toolCallLines({ args: {} })).toEqual({ command: null, args: null, argsText: null });
  });
});

describe("turnItemDetailRevision", () => {
  it("keeps one key while an item runs, and a key per update once it settles", () => {
    const later = DateTime.makeUnsafe("2026-10-01T12:35:00.000Z");
    const live = turnItemDetailRevision(command({ status: "running" }));
    for (const status of ["idle", "pending", "running", "waiting"] as const) {
      expect(turnItemDetailRevision(command({ status }))).toBe(live);
      expect(turnItemDetailRevision(command({ status, updatedAt: later }))).toBe(live);
    }
    const settled = turnItemDetailRevision(command({ status: "completed" }));
    expect(settled).not.toBe(live);
    expect(turnItemDetailRevision(command({ status: "failed" }))).toBe(settled);
    expect(turnItemDetailRevision(command({ status: "completed", updatedAt: later }))).not.toBe(settled);
  });
});

describe("turnItemHasDetail", () => {
  it("opens a command with a command line, output, or a failing exit code", () => {
    expect(turnItemHasDetail(command({ input: "ls" }))).toBe(true);
    expect(turnItemHasDetail(command({ input: " ", output: "a.txt" }))).toBe(true);
    expect(turnItemHasDetail(command({ input: " ", outputOmitted: true }))).toBe(true);
    expect(turnItemHasDetail(command({ input: " ", exitCode: 1 }))).toBe(true);
    expect(turnItemHasDetail(command({ input: " ", output: "  ", exitCode: 0 }))).toBe(false);
  });

  it("opens a tool call with arguments or withheld output", () => {
    expect(turnItemHasDetail(tool({ input: { url: "https://a.example" } }))).toBe(true);
    expect(turnItemHasDetail(tool({ input: "raw" }))).toBe(true);
    expect(turnItemHasDetail(tool({ input: {}, outputOmitted: true }))).toBe(true);
    expect(turnItemHasDetail(tool({ input: {} }))).toBe(false);
    expect(turnItemHasDetail(tool({ input: null, output: "result" }))).toBe(false);
  });

  it("opens reasoning only when it has text", () => {
    expect(turnItemHasDetail(reasoning("Thinking about it"))).toBe(true);
    expect(turnItemHasDetail(reasoning("   "))).toBe(false);
  });
});
