import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { StepRecord } from "@tock/protocol";
import type { TockDO } from "../src/do.js";
import type { Env } from "../src/types.js";
import { StepLog } from "../src/runtime/steps.js";

const testEnv = env as unknown as Env;
const inDO = (name: string, run: (sql: SqlStorage) => void) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)) as DurableObjectStub<TockDO>, async (_instance, state) => run(state.storage.sql));

const generating = (timestamp: number, ...blocks: { type: string; id?: string }[]) => ({ run: {}, generation: { message: { timestamp, content: blocks } } });
const tools = (...slots: [string, string][]) => ({ run: {}, tools: slots.map(([callId, status]) => ({ callId, status })) });

describe("step log", () => {
  it("records thinking and tool steps with start, end and a stable id, and replays them identically", async () => {
    await inDO("steps@test", (sql) => {
      let clock = 1_000;
      const log = new StepLog(sql, () => clock);
      const seen = new Map<string, StepRecord>();
      const feed = (live: Parameters<StepLog["observe"]>[1]) => {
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
      expect(Object.fromEntries(Object.entries(new StepLog(sql, () => clock).list("s")).filter(([, step]) => step.kind !== "message"))).toEqual(live);
    });
  });

  it("records when each assistant message ended, since pi stamps a message only when it starts", async () => {
    await inDO("steps-message@test", (sql) => {
      let clock = 1_000;
      const log = new StepLog(sql, () => clock);
      expect(log.observe("s", generating(42))).toEqual([{ id: "42:message", kind: "message", startedAt: 1_000, status: "running" }]);
      clock = 3_500;
      expect(log.observe("s", { run: {} })).toEqual([{ id: "42:message", kind: "message", startedAt: 1_000, endedAt: 3_500, status: "done" }]);
    });
  });

  it("ends a running tool as cancelled when the run fails, and a fast tool that only shows up done still gets a row", async () => {
    await inDO("steps-cancel@test", (sql) => {
      let clock = 10;
      const log = new StepLog(sql, () => clock);
      log.observe("s", tools(["slow", "running"]));
      log.observe("s", tools(["slow", "running"], ["fast", "done"]));
      clock = 510;
      expect(log.observe("s", { runFailure: { reason: "aborted" } })).toEqual([{ id: "slow", kind: "tool", startedAt: 10, endedAt: 510, status: "cancelled" }]);
      expect(log.list("s").fast).toEqual({ id: "fast", kind: "tool", startedAt: 10, endedAt: 10, status: "done" });
    });
  });

  it("writes one row per step, when it ends", async () => {
    await inDO("steps-writes@test", (sql) => {
      let clock = 0;
      const log = new StepLog(sql, () => clock);
      const rows = () => sql.exec<{ n: number }>("SELECT count(*) AS n FROM tock_steps").one().n;
      for (let i = 0; i < 20; i++) {
        clock += 10;
        log.observe("s", generating(7, { type: "thinking" }));
      }
      expect(rows()).toBe(0);
      log.observe("s", generating(7, { type: "thinking" }, { type: "text" }));
      expect(rows()).toBe(1);
    });
  });

  it("carries finished thinking spans over from the old tock_thinking table", async () => {
    await inDO("steps-legacy@test", (sql) => {
      sql.exec("CREATE TABLE tock_thinking (session TEXT NOT NULL, msg INTEGER NOT NULL, block INTEGER NOT NULL, started INTEGER NOT NULL, ended INTEGER, PRIMARY KEY (session, msg, block))");
      sql.exec("INSERT INTO tock_thinking VALUES ('s', 9, 1, 100, 400), ('s', 9, 3, 500, NULL)");
      const log = new StepLog(sql);
      expect(log.list("s")).toEqual({ "9:1": { id: "9:1", kind: "thinking", startedAt: 100, endedAt: 400, status: "done" } });
      expect(new StepLog(sql).list("s")).toEqual(log.list("s"));
    });
  });
});
