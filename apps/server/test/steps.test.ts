import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { StepRecord } from "@kiko/protocol";
import type { TockDO } from "../src/do/index.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { Steps } from "../src/runtime/Steps.js";
import { manualClock, runtimeFor, syncView } from "./support/domain.js";

const testEnv = env as unknown as Env;
const inDO = (name: string, run: (sql: SqlStorage, state: DurableObjectState) => void) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)) as DurableObjectStub<TockDO>, async (_instance, state) =>
    run(state.storage.sql, state),
  );
/** A fresh step log (as after a restart) whose clock reads `now()`. */
const stepLog = (state: DurableObjectState, now: () => number) => {
  const domain = runtimeFor(state);
  return syncView(domain, domain.runSync(Steps), manualClock(now));
};

const generating = (timestamp: number, ...blocks: { type: string; id?: string }[]) => ({ run: {}, generation: { message: { timestamp, content: blocks } } });
const tools = (...slots: [string, string][]) => ({ run: {}, tools: slots.map(([callId, status]) => ({ callId, status })) });

describe("step log", () => {
  it("records thinking and tool steps with start, end and a stable id, and replays them identically", async () => {
    await inDO("steps@test", (sql, state) => {
      let clock = 1_000;
      const log = stepLog(state, () => clock);
      const seen = new Map<string, StepRecord>();
      const feed = (live: Parameters<Steps["Service"]["observe"]>[1]) => {
        const changed = log.observe("s", live).filter((step) => step.kind !== "message");
        for (const step of changed) seen.set(step.id, step);
        return changed;
      };
      const listed = () => Object.fromEntries(Object.entries(log.list("s")).filter(([, step]) => step.kind !== "message"));

      expect(feed(generating(42, { type: "thinking" }))).toEqual([{ id: "42:0", kind: "thinking", startedAt: 1_000, status: "running" }]);
      clock = 1_800;
      expect(feed(generating(42, { type: "thinking" }))).toEqual([]);
      expect(listed()).toEqual({ "42:0": { id: "42:0", kind: "thinking", startedAt: 1_000, status: "running" } });

      clock = 2_400;
      expect(feed(generating(42, { type: "thinking" }, { type: "toolCall", id: "call-1" }))).toEqual([
        { id: "call-1", kind: "tool", startedAt: 2_400, status: "running" },
        { id: "42:0", kind: "thinking", startedAt: 1_000, endedAt: 2_400, status: "done" },
      ]);
      clock = 2_600;
      expect(feed({ run: {} })).toEqual([]);
      clock = 2_700;
      expect(feed(tools(["call-1", "running"]))).toEqual([]);
      clock = 4_000;
      expect(feed(tools(["call-1", "done"]))).toEqual([{ id: "call-1", kind: "tool", startedAt: 2_400, endedAt: 4_000, status: "done" }]);
      clock = 5_000;
      expect(feed(undefined)).toEqual([]);

      const live = Object.fromEntries(seen);
      expect(listed()).toEqual(live);
      expect(Object.fromEntries(Object.entries(stepLog(state, () => clock).list("s")).filter(([, step]) => step.kind !== "message"))).toEqual(live);
    });
  });

  it("records when each assistant message ended, since pi stamps a message only when it starts", async () => {
    await inDO("steps-message@test", (sql, state) => {
      let clock = 1_000;
      const log = stepLog(state, () => clock);
      expect(log.observe("s", generating(42))).toEqual([{ id: "42:message", kind: "message", startedAt: 1_000, status: "running" }]);
      clock = 3_500;
      expect(log.observe("s", { run: {} })).toEqual([{ id: "42:message", kind: "message", startedAt: 1_000, endedAt: 3_500, status: "done" }]);
    });
  });

  it("ends a running tool as cancelled when the run fails, and a fast tool that only shows up done still gets a row", async () => {
    await inDO("steps-cancel@test", (sql, state) => {
      let clock = 10;
      const log = stepLog(state, () => clock);
      log.observe("s", tools(["slow", "running"]));
      log.observe("s", tools(["slow", "running"], ["fast", "done"]));
      clock = 510;
      expect(log.observe("s", { runFailure: { reason: "aborted" } })).toEqual([{ id: "slow", kind: "tool", startedAt: 10, endedAt: 510, status: "cancelled" }]);
      expect(log.list("s").fast).toEqual({ id: "fast", kind: "tool", startedAt: 10, endedAt: 10, status: "done" });
    });
  });

  it("writes one batched row per turn, when the turn ends", async () => {
    await inDO("steps-writes@test", (sql, state) => {
      let clock = 0;
      const log = stepLog(state, () => clock);
      const rows = () => sql.exec<{ n: number }>("SELECT count(*) AS n FROM tock_turn_steps").one().n;
      for (let i = 0; i < 20; i++) {
        clock += 10;
        log.observe("s", generating(7, { type: "thinking" }));
      }
      expect(rows()).toBe(0);
      log.observe("s", generating(7, { type: "thinking" }, { type: "text" }));
      expect(rows()).toBe(0);
      log.observe("s", undefined);
      expect(rows()).toBe(1);
    });
  });
});
