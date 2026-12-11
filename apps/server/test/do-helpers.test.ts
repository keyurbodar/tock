import type { AssistantMessage, LiveState } from "@kiko/protocol";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { isMissingPiSessionError, pi, PiError } from "../src/do/DoInstance.js";
import { promised } from "../src/do/handlers/failure.js";
import { blockLengthsOf, computeStreamingDiff, inputText, liveMarker, loggedLive, publicEntries } from "../src/do/stream-diff.js";
import { subagentProgress } from "../src/do/subagent-progress.js";

const failure = <A, E>(exit: Exit.Exit<A, E>): E => {
  if (Exit.isSuccess(exit)) throw new Error("expected a failure");
  const found = exit.cause.reasons.find((reason) => reason._tag === "Fail");
  if (!found || found._tag !== "Fail") throw new Error("expected a typed failure, not a defect");
  return found.error;
};

describe("pi harness calls", () => {
  it("answers with what the promise resolves to", async () => {
    expect(await Effect.runPromise(pi(() => Promise.resolve(42)))).toBe(42);
  });

  it("fails with a PiError that keeps the rejection's message and code", async () => {
    const coded = Object.assign(new Error("Unknown pi session 7"), { code: "not_found" });
    const error = failure(await Effect.runPromiseExit(pi(() => Promise.reject(coded))));
    expect(error).toBeInstanceOf(PiError);
    expect(error).toMatchObject({ _tag: "PiError", message: "Unknown pi session 7", code: "not_found" });
    const plain = failure(await Effect.runPromiseExit(pi(() => Promise.reject("boom"))));
    expect(plain).toMatchObject({ _tag: "PiError", message: "boom" });
    expect(plain.code).toBeUndefined();
  });

  it("knows a conversation that pi no longer has", () => {
    for (const message of ["Unknown pi session 3", "Invalid pi session x", "Unknown conversation 9", "session not found"]) {
      expect(isMissingPiSessionError(new Error(message))).toBe(true);
    }
    expect(isMissingPiSessionError(new PiError({ message: "Unknown conversation 2" }))).toBe(true);
    expect(isMissingPiSessionError("Unknown pi session 4")).toBe(true);
    expect(isMissingPiSessionError(new Error("rate limited"))).toBe(false);
    expect(isMissingPiSessionError(undefined)).toBe(false);
  });
});

describe("promise work in a handler", () => {
  it("answers with the resolved value", async () => {
    expect(await Effect.runPromise(promised(() => Promise.resolve("ok")))).toBe("ok");
  });

  it("fails with an RpcFailure carrying the rejection's code, or request_failed", async () => {
    const coded = failure(await Effect.runPromiseExit(promised(() => Promise.reject(Object.assign(new Error("nope"), { code: "denied" })))));
    expect(coded).toMatchObject({ _tag: "RpcFailure", code: "denied", message: "nope" });
    const plain = failure(await Effect.runPromiseExit(promised(() => Promise.reject(new Error("broke")))));
    expect(plain).toMatchObject({ _tag: "RpcFailure", code: "request_failed", message: "broke" });
  });
});

describe("stream diffing", () => {
  it("drops pi's system entries and gives every entry a string id", () => {
    const entries = publicEntries([
      { id: 1, kind: "pi.user", model: [] },
      { id: 2, kind: "pi.system", model: [] },
      { id: "3", kind: "pi.assistant", model: [] },
    ] as never);
    expect(entries.map((entry) => entry.id)).toEqual(["1", "3"]);
    expect(entries.map((entry) => entry.kind)).toEqual(["pi.user", "pi.assistant"]);
  });

  it("logs the live doc without the streaming message, and with a string task id", () => {
    expect(loggedLive(null)).toBeNull();
    const bare = { tools: [] } as unknown as LiveState;
    expect(loggedLive(bare)).toBe(bare);
    const live = {
      run: { taskId: 12, inputs: [1] },
      generation: { message: { role: "assistant", content: [] }, retry: { error: "429" } },
      tools: [],
    } as unknown as LiveState;
    expect(loggedLive(live)).toEqual({ run: { taskId: "12", inputs: [1] }, generation: { retry: { error: "429" } }, tools: [] });
    const idle = { generation: { message: { role: "assistant", content: [] } } } as unknown as LiveState;
    expect(loggedLive(idle)).toEqual({ generation: {} });
  });

  it("reads the text of string or block content", () => {
    expect(inputText("hello")).toBe("hello");
    expect(inputText([{ type: "text", text: "a" }, { type: "image", data: "x" }, { type: "text", text: "b" }])).toBe("ab");
    expect(inputText(42)).toBe("");
  });

  it("marks a live doc by run, failure, tool states and retry, and nothing else", () => {
    expect(liveMarker(null)).toBe(JSON.stringify([false, null, "", null]));
    const busy = {
      run: { taskId: "1" },
      runFailure: { reason: "aborted" },
      tools: [{ callId: "c1", status: "running" }, { callId: "c2", status: "done" }],
      generation: { retry: { error: "overloaded" } },
    } as unknown as LiveState;
    expect(liveMarker(busy)).toBe(JSON.stringify([true, "aborted", "c1:running,c2:done", "overloaded"]));
  });

  it("measures text and thinking blocks, and marks other blocks with -1", () => {
    const message = {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "four" },
        { type: "text", text: "hi" },
        { type: "toolCall", id: "t", name: "x", arguments: {} },
      ],
    } as unknown as AssistantMessage;
    expect(blockLengthsOf(message)).toEqual([4, 2, -1]);
  });

  it("diffs a streaming message against what went out", () => {
    const text = (value: string, extra: Partial<AssistantMessage> = {}) =>
      ({ role: "assistant", timestamp: 1, content: [{ type: "text", text: value }], ...extra }) as AssistantMessage;
    expect(computeStreamingDiff(undefined, text("a"))).toEqual({ kind: "full" });
    expect(computeStreamingDiff({ message: null, blockLengths: [] }, text("a"))).toEqual({ kind: "full" });
    expect(computeStreamingDiff({ message: text("ab"), blockLengths: [2] }, text("ab"))).toEqual({ kind: "same" });
    expect(computeStreamingDiff({ message: text("ab"), blockLengths: [2] }, text("abcd"))).toEqual({
      kind: "append",
      append: [{ index: 0, text: "cd" }],
    });
    // The emitted length, not the previous text, is where the next append starts.
    expect(computeStreamingDiff({ message: text("ab"), blockLengths: [1] }, text("abc"))).toEqual({
      kind: "append",
      append: [{ index: 0, text: "bc" }],
    });
    expect(computeStreamingDiff({ message: text("ab"), blockLengths: [2] }, text("xb"))).toEqual({ kind: "full" });
    expect(computeStreamingDiff({ message: text("ab"), blockLengths: [2] }, text("a"))).toEqual({ kind: "full" });
    expect(computeStreamingDiff({ message: text("ab"), blockLengths: [2] }, text("ab", { timestamp: 2 }))).toEqual({ kind: "full" });
    const tool = { type: "toolCall", id: "t", name: "x", arguments: {} };
    const withTool = (args: Record<string, unknown>) =>
      ({ role: "assistant", timestamp: 1, content: [{ ...tool, arguments: args }] }) as unknown as AssistantMessage;
    expect(computeStreamingDiff({ message: withTool({}), blockLengths: [-1] }, withTool({}))).toEqual({ kind: "same" });
    expect(computeStreamingDiff({ message: withTool({}), blockLengths: [-1] }, withTool({ a: 1 }))).toEqual({ kind: "full" });
    const thinking = (value: string) => ({ role: "assistant", timestamp: 1, content: [{ type: "thinking", thinking: value }] }) as AssistantMessage;
    expect(computeStreamingDiff({ message: thinking("x"), blockLengths: [1] }, thinking("xy"))).toEqual({
      kind: "append",
      append: [{ index: 0, text: "y" }],
    });
    expect(computeStreamingDiff({ message: thinking("xy"), blockLengths: [2] }, thinking("x"))).toEqual({ kind: "full" });
    expect(computeStreamingDiff({ message: text("x"), blockLengths: [1] }, thinking("xy"))).toEqual({ kind: "full" });
  });
});

describe("subagent progress", () => {
  const view = (live: unknown, entries: unknown[] = []) => ({ docs: live === undefined ? {} : { "pi.live": live }, entries }) as never;

  it("is nothing without a live doc or anything to show", () => {
    expect(subagentProgress(view(undefined))).toBeNull();
    expect(subagentProgress(view({}))).toBeNull();
    expect(subagentProgress(view({ generation: { message: { content: [{ type: "text", text: "  \n " }] } } }))).toBeNull();
  });

  it("names the running tool with its sentence and the arguments from the generation", () => {
    const live = {
      tools: [{ callId: "a", name: "memory_search", status: "done" }, { callId: "b", name: "memory_search", status: "running" }],
      generation: { message: { content: [{ type: "toolCall", id: "b", arguments: { query: "invoices" } }] } },
    };
    expect(subagentProgress(view(live))).toEqual({ text: "Searching memory for invoices", kind: "tool" });
  });

  it("reads a pending tool's arguments from the last entry when the generation moved on", () => {
    const live = { tools: [{ callId: "c", name: "memory_search", status: "pending" }], generation: { message: { content: [] } } };
    const entries = [{ model: [{ content: [{ type: "toolCall", id: "c", arguments: { query: "taxes" } }] }] }];
    expect(subagentProgress(view(live, entries))).toEqual({ text: "Searching memory for taxes", kind: "tool" });
    expect(subagentProgress(view({ tools: [{ callId: "d", name: "my_custom_tool", status: "running" }] }))).toEqual({
      text: "my_custom_tool",
      kind: "tool",
    });
  });

  it("says it is thinking, or quotes the first line of its text", () => {
    expect(subagentProgress(view({ generation: { message: { content: [{ type: "thinking", thinking: "hm" }] } } }))).toEqual({
      text: "Thinking",
      kind: "thinking",
    });
    const long = "x".repeat(200);
    expect(subagentProgress(view({ generation: { message: { content: [{ type: "text", text: `\n  First line  \nsecond` }] } } }))).toEqual({
      text: "First line",
      kind: "text",
    });
    expect(subagentProgress(view({ generation: { message: { content: [{ type: "text", text: long }] } } }))?.text).toHaveLength(120);
  });
});
