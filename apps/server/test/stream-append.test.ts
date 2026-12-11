import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vitest";
import type { AssistantMessage, ChatEvent } from "@kiko/protocol";
import { SessionStreamHub } from "../src/do/stream.js";
import { computeStreamingDiff } from "../src/do/stream-diff.js";

describe("streaming append deltas", () => {
  it("computes prefix-extension append deltas for text and thinking blocks", () => {
    const first: AssistantMessage = {
      role: "assistant",
      timestamp: 1000,
      content: [
        { type: "thinking", thinking: "Step 1" },
        { type: "text", text: "Hello" },
      ],
    };
    const second: AssistantMessage = {
      role: "assistant",
      timestamp: 1000,
      content: [
        { type: "thinking", thinking: "Step 1, step 2" },
        { type: "text", text: "Hello world" },
      ],
    };
    expect(computeStreamingDiff(undefined, first)).toEqual({ kind: "full" });
    expect(computeStreamingDiff({ message: first, blockLengths: [6, 5] }, first)).toEqual({ kind: "same" });
    expect(computeStreamingDiff({ message: first, blockLengths: [6, 5] }, second)).toEqual({
      kind: "append",
      append: [
        { index: 0, text: ", step 2" },
        { index: 1, text: " world" },
      ],
    });
  });

  it("falls back to full message when blocks change shape or reset", () => {
    const first: AssistantMessage = {
      role: "assistant",
      timestamp: 1000,
      content: [{ type: "text", text: "Hello" }],
    };
    const appendedBlock: AssistantMessage = {
      role: "assistant",
      timestamp: 1000,
      content: [
        { type: "text", text: "Hello" },
        { type: "text", text: "More" },
      ],
    };
    const rewritten: AssistantMessage = {
      role: "assistant",
      timestamp: 1000,
      content: [{ type: "text", text: "Goodbye" }],
    };
    expect(computeStreamingDiff({ message: first, blockLengths: [5] }, appendedBlock)).toEqual({ kind: "full" });
    expect(computeStreamingDiff({ message: first, blockLengths: [5] }, rewritten)).toEqual({ kind: "full" });
  });

  it("emits append deltas, stamps live timestamp, and flushes pending deltas before commit", async () => {
    vi.useFakeTimers();
    try {
      const sentFrames: ChatEvent[] = [];
      let attachment: unknown = {
        chatSubs: [{ requestId: "r1", threadId: "t1", seenSeq: 0, seenRev: 0 }],
        appSubIds: [],
      };
      const ws = {
        readyState: 1,
        send: (raw: string) => {
          const parsed = JSON.parse(raw) as { _tag: string; values?: ChatEvent[] };
          if (parsed._tag === "Chunk" && parsed.values) sentFrames.push(...parsed.values);
        },
        deserializeAttachment: () => attachment,
        serializeAttachment: (next: unknown) => {
          attachment = next;
        },
      } as unknown as WebSocket;

      let seq = 0;
      const hub = new SessionStreamHub({
        domain: { runSync: Effect.runSync } as never,
        ctx: { getWebSockets: () => [ws] } as unknown as DurableObjectState,
        harness: {} as never,
        threads: { thread: () => Effect.succeed("t1"), threadOfSession: () => Effect.succeed("t1"), session: () => Effect.succeed("s1") } as never,
        chatLog: {
          stream: () => Effect.sync(() => ({ streamId: "st1", seq, sentEntry: null })),
          advanceSeq: () => Effect.void,
          append: (_id: string, patch: Record<string, unknown>) => Effect.sync(() => ({ type: "update", seq: ++seq, ...patch })),
          ephemeral: (_id: string, patch: Record<string, unknown>) => Effect.sync(() => ({ type: "update", seq: ++seq, ...patch })),
          markSent: () => Effect.void,
        } as never,
        steps: { observe: () => Effect.succeed([]) } as never,
        guards: { noteSpoke: () => Effect.void } as never,
        runningSessions: new Set(),
        queuedSessions: new Set(),
        onRunView: () => undefined,
        publicPayload: (p) => p,
        warn: () => undefined,
      });

      // 1. Initial live chunk without timestamp -> stamped & emitted as full message
      hub.queueStreaming("t1", { role: "assistant", content: [{ type: "text", text: "Hi" }] });
      vi.advanceTimersByTime(60);
      expect(sentFrames).toHaveLength(1);
      const first = sentFrames[0]!;
      expect(first.type).toBe("streaming");
      if (first.type !== "streaming") throw new Error("expected streaming");
      expect(first.message?.timestamp).toEqual(expect.any(Number));
      expect(first.append).toBeUndefined();

      // 2. Prefix extension -> emitted as append delta, then another held in 50ms window
      hub.queueStreaming("t1", { role: "assistant", content: [{ type: "text", text: "Hi there" }] });
      vi.advanceTimersByTime(60);
      expect(sentFrames).toHaveLength(2);
      expect(sentFrames[1]).toEqual({
        type: "streaming",
        seq: 0,
        rev: 2,
        append: [{ index: 0, text: " there" }],
      });

      // 3. Pending delta in window, then onView commits settled entries + live: null
      hub.queueStreaming("t1", { role: "assistant", content: [{ type: "text", text: "Hi there!" }] });
      await hub.onView("s1", {
        entries: [{ id: "e1", kind: "message", model: [{ role: "assistant", timestamp: first.message!.timestamp, content: [{ type: "text", text: "Hi there!" }] }] }],
        docs: { "pi.live": {} },
      } as never);
      vi.advanceTimersByTime(100);

      // Pending delta flushed BEFORE update commit, and no late timer fired after live: null
      expect(sentFrames.slice(2)).toEqual([
        { type: "streaming", seq: 0, rev: 3, append: [{ index: 0, text: "!" }] },
        expect.objectContaining({ type: "update", seq: 1, live: {} }),
        { type: "streaming", seq: 1, rev: 4, message: null },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
