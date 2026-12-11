import type { ConversationView } from "@earendil-works/pi-durable";
import { env as testEnv, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vitest";
import { Routines } from "../src/automation/Routines.js";
import { Threads } from "../src/channels/Threads.js";
import { DoInstance } from "../src/do/DoInstance.js";
import { DoState } from "../src/do/DoState.js";
import { McpIdle } from "../src/do/McpIdle.js";
import * as RunSettlement from "../src/do/RunSettlement.js";
import { SessionOps } from "../src/do/SessionOps.js";
import { StreamHub } from "../src/do/StreamHub.js";
import { DoStorage } from "../src/platform/DoStorage.js";
import { DoTasks } from "../src/platform/DoTasks.js";
import { Guards } from "../src/runtime/Guards.js";
import { Subagents } from "../src/runtime/Subagents.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { doState } from "./support/hub-fakes.js";

const env = testEnv as unknown as WorkerEnv;

function settlement(opts: { readonly sql?: SqlStorage; readonly messages: () => Promise<unknown[]>; readonly subagent?: { taskId: string; status: string } }) {
  const warnings: string[] = [];
  const progress: Array<{ taskId: string; text: string; kind: string }> = [];
  const announced: string[] = [];
  const notified: Array<{ title: string; body: string }> = [];
  const layer = RunSettlement.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(DoStorage, { sql: opts.sql ?? {} } as never),
        Layer.succeed(
          DoInstance,
          DoInstance.of({
            ctx: {} as never,
            harness: { session: () => ({ messages: opts.messages }) } as never,
            lifecycle: { start: async () => undefined },
            owner: () => "o",
          }),
        ),
        Layer.succeed(DoState, doState(warnings)),
        Layer.succeed(StreamHub, {
          observeRuns: () => Effect.void,
          announce: (event: string) => Effect.sync(() => void announced.push(event)),
          stopIdleWatch: () => Effect.void,
          viewed: () => Effect.succeed(false),
          watchers: Effect.succeed(0),
        } as never),
        Layer.succeed(Threads, { threadOfSession: () => Effect.undefined, replied: () => Effect.succeed(null) } as never),
        Layer.succeed(Guards, { noteSpoke: () => Effect.void, startTurn: () => Effect.void } as never),
        Layer.succeed(Subagents, {
          getByConversationId: () => Effect.succeed(opts.subagent),
          updateProgress: (taskId: string, text: string, kind: string) => Effect.sync(() => void progress.push({ taskId, text, kind })),
        } as never),
        Layer.succeed(Routines, { settleByOperationOrSession: () => Effect.undefined } as never),
        Layer.succeed(SessionOps, {
          notifyOwner: (title: string, body: string) => Effect.sync(() => void notified.push({ title, body })),
        } as never),
        Layer.succeed(DoTasks, { fork: <A, E>(effect: Effect.Effect<A, E>) => Effect.asVoid(effect) } as never),
        Layer.succeed(McpIdle, { schedule: Effect.void, cancel: Effect.void } as never),
      ),
    ),
  );
  const observe = (sessionId: string, view: ConversationView) =>
    Effect.runPromise(RunSettlement.RunSettlement.use((runs) => runs.observe(sessionId, view)).pipe(Effect.provide(layer)));
  return { warnings, announced, notified, progress, observe };
}

const idle = { docs: { "pi.live": {} } } as unknown as ConversationView;
const turn = [
  { id: "e1", model: [{ role: "user", content: "summarize the report", timestamp: 1 }] },
  { id: "e2", model: [{ role: "assistant", content: [{ type: "text", text: "Revenue rose 4%." }], timestamp: 2 }] },
];

describe("settling a finished turn", () => {
  it("warns when the transcript cannot be read, and settles nothing", async () => {
    const run = settlement({ messages: () => Promise.reject(new Error("transcript unreadable")) });
    await run.observe("s1", idle);
    expect(run.announced).toEqual(["session.status"]);
    expect(run.warnings).toEqual([expect.stringContaining("s1")]);
    expect(run.notified).toEqual([]);
  });

  it("tells the owner about a finished turn once, even when a fresh instance reconciles it again after hibernation", async () => {
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName("run-settlement-once@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const before = settlement({ sql: state.storage.sql, messages: async () => turn });
      await before.observe("s7", idle);
      expect(before.notified).toEqual([{ title: expect.any(String), body: "Revenue rose 4%." }]);
      const after = settlement({ sql: state.storage.sql, messages: async () => turn });
      await after.observe("s7", idle);
      expect(after.notified).toEqual([]);
      const nextTurn = settlement({ sql: state.storage.sql, messages: async () => [...turn, { id: "e3", model: [{ role: "assistant", content: [{ type: "text", text: "Costs fell." }], timestamp: 3 }] }] });
      await nextTurn.observe("s7", idle);
      expect(nextTurn.notified).toEqual([{ title: expect.any(String), body: "Costs fell." }]);
    });
  });
});

describe("a running subagent's progress line", () => {
  const view = (live: unknown, entries: unknown[] = []) => ({ docs: { "pi.live": live }, entries }) as unknown as ConversationView;
  const progressOf = async (live: unknown, entries: unknown[] = []) => {
    const run = settlement({ messages: async () => [], subagent: { taskId: "task-1", status: "running" } });
    await run.observe("sub-1", view(live, entries));
    return run.progress;
  };

  it("names the running tool in words, with the arguments it was called with", async () => {
    const live = {
      run: {},
      tools: [{ callId: "a", name: "memory_search", status: "done" }, { callId: "b", name: "memory_search", status: "running" }],
      generation: { message: { content: [{ type: "toolCall", id: "b", arguments: { query: "invoices" } }] } },
    };
    expect(await progressOf(live)).toEqual([{ taskId: "task-1", text: "Searching memory for invoices", kind: "tool" }]);
  });

  it("finds a pending tool's arguments in the transcript once the generation moved on, and names an unknown tool as is", async () => {
    const pending = { run: {}, tools: [{ callId: "c", name: "memory_search", status: "pending" }], generation: { message: { content: [] } } };
    const entries = [{ model: [{ content: [{ type: "toolCall", id: "c", arguments: { query: "taxes" } }] }] }];
    expect(await progressOf(pending, entries)).toEqual([{ taskId: "task-1", text: "Searching memory for taxes", kind: "tool" }]);
    expect(await progressOf({ run: {}, tools: [{ callId: "d", name: "my_custom_tool", status: "running" }] })).toEqual([
      { taskId: "task-1", text: "my_custom_tool", kind: "tool" },
    ]);
  });

  it("says it is thinking, or quotes the first line of its text, cut to 120 characters", async () => {
    expect(await progressOf({ run: {}, generation: { message: { content: [{ type: "thinking", thinking: "hm" }] } } })).toEqual([
      { taskId: "task-1", text: "Thinking", kind: "thinking" },
    ]);
    expect(await progressOf({ run: {}, generation: { message: { content: [{ type: "text", text: "\n  First line  \nsecond" }] } } })).toEqual([
      { taskId: "task-1", text: "First line", kind: "text" },
    ]);
    const [long] = await progressOf({ run: {}, generation: { message: { content: [{ type: "text", text: "x".repeat(200) }] } } });
    expect(long?.text).toBe("x".repeat(120));
  });

  it("reports nothing while there is nothing to show, or once the subagent is done", async () => {
    expect(await progressOf({ run: {} })).toEqual([]);
    expect(await progressOf({ run: {}, generation: { message: { content: [{ type: "text", text: "  \n " }] } } })).toEqual([]);
    const finished = settlement({ messages: async () => [], subagent: { taskId: "task-1", status: "done" } });
    await finished.observe("sub-1", view({ run: {}, generation: { message: { content: [{ type: "thinking", thinking: "hm" }] } } }));
    expect(finished.progress).toEqual([]);
  });
});
