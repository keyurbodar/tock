import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { Threads } from "../src/channels/Threads.js";
import { DoInstance, PiError } from "../src/do/DoInstance.js";
import { DoContext } from "../src/do/handlers/DoContext.js";
import { modelHandlers } from "../src/do/handlers/models.js";
import { sessionHandlers } from "../src/do/handlers/session.js";
import { subagentHandlers } from "../src/do/handlers/subagents.js";
import { SessionOps } from "../src/do/SessionOps.js";
import { StreamHub } from "../src/do/StreamHub.js";
import { DomainEvents } from "../src/platform/DomainEvents.js";
import { Subagents } from "../src/runtime/Subagents.js";

const piDown = () => Effect.fail(new PiError({ message: "pi is down" }));

describe("stopping subagents", () => {
  const harnessFor = (aborts: string[], failing = false) => ({
    harness: {
      pi: async () => ({
        conversation: async (id: number) => ({
          abort: async () => {
            if (failing) throw new Error("abort refused");
            aborts.push(`conversation:${id}`);
          },
        }),
        getTask: async (id: number) => ({ id }),
        abortTask: async (id: number) => {
          aborts.push(`task:${id}`);
          return "marked";
        },
      }),
    },
  });
  const subagents = (active: Array<{ taskId: string; conversationId: string; status: string }>, released: string[]) => ({
    getByTaskId: (taskId: string) => Effect.succeed(active.find((slot) => slot.taskId === taskId)),
    listActiveByParent: () => Effect.succeed(active),
    release: (taskId: string, outcome: { status: string }) => Effect.sync(() => void released.push(`${taskId}:${outcome.status}`)),
  });
  const run = <A, E>(effect: Effect.Effect<A, E, DoContext | Subagents | Threads>, ctx: object, subs: object) =>
    Effect.runPromiseExit(
      effect.pipe(
        Effect.provideService(DoContext, ctx as never),
        Effect.provideService(Subagents, subs as never),
        Effect.provideService(Threads, {} as never),
      ),
    );

  it("aborts a running child's conversation and task, then releases its slot as cancelled", async () => {
    const aborts: string[] = [];
    const released: string[] = [];
    const exit = await run(subagentHandlers["subagent.stop"]({ taskId: "7" }), harnessFor(aborts), subagents([{ taskId: "7", conversationId: "12", status: "running" }], released));
    expect(exit).toEqual(Exit.succeed({ stopped: true, taskId: "7" }));
    expect(aborts).toEqual(["conversation:12", "task:7"]);
    expect(released).toEqual(["7:cancelled"]);
  });

  it("stops every active child of a thread", async () => {
    const aborts: string[] = [];
    const released: string[] = [];
    const active = [
      { taskId: "7", conversationId: "12", status: "running" },
      { taskId: "8", conversationId: "13", status: "queued" },
    ];
    const exit = await run(subagentHandlers["subagent.stopAll"]({ parentThreadId: "chat_p" }), harnessFor(aborts), subagents(active, released));
    expect(exit).toEqual(Exit.succeed({ stoppedIds: ["7", "8"] }));
    expect(aborts).toEqual(["conversation:12", "task:7", "conversation:13", "task:8"]);
    expect(released).toEqual(["7:cancelled", "8:cancelled"]);
  });

  it("fails the request, and keeps the slot, when the child cannot be aborted", async () => {
    const released: string[] = [];
    const active = [{ taskId: "7", conversationId: "12", status: "running" }];
    const one = await run(subagentHandlers["subagent.stop"]({ taskId: "7" }), harnessFor([], true), subagents(active, released));
    const all = await run(subagentHandlers["subagent.stopAll"]({ parentThreadId: "chat_p" }), harnessFor([], true), subagents(active, released));
    expect(Exit.isFailure(one)).toBe(true);
    expect(Exit.isFailure(all)).toBe(true);
    expect(released).toEqual([]);
  });
});

describe("model handlers when pi cannot answer", () => {
  const run = <A, E>(effect: Effect.Effect<A, E, SessionOps | DomainEvents>) =>
    Effect.runPromiseExit(
      effect.pipe(
        Effect.provideService(SessionOps, { listModels: piDown, refreshModels: piDown } as never),
        Effect.provideService(DomainEvents, { announce: () => Effect.void } as never),
      ),
    );

  it("fails models.list and models.refresh instead of answering none", async () => {
    expect(Exit.isFailure(await run(modelHandlers["models.list"]({})))).toBe(true);
    expect(Exit.isFailure(await run(modelHandlers["models.refresh"]({})))).toBe(true);
  });
});

describe("session.create when pi cannot open a conversation", () => {
  it("fails the request instead of answering an empty chat id", async () => {
    const exit = await Effect.runPromiseExit(
      sessionHandlers["session.create"]({}).pipe(
        Effect.provideService(DoInstance, { harness: { sessions: { create: () => Promise.reject(new Error("pi is down")) } } } as never),
        Effect.provideService(Threads, {} as never),
        Effect.provideService(SessionOps, {} as never),
        Effect.provideService(StreamHub, {} as never),
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
  });
});
