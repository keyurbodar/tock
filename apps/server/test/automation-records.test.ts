import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { Followups } from "../src/automation/Followups.js";
import { insertRun } from "../src/automation/routine-ledger.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { routinesWith, runtimeFor } from "./support/domain.js";

const testEnv = env as unknown as Env;
const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));

describe("routine records", () => {
  it("names what triggers a routine: its own kind, else a watch, a built-in, or its schedule", () =>
    inDO("routine-trigger-derived@test", async (state) => {
      const { routines } = routinesWith(state);
      const base = { schedule: "3600", scheduleType: "interval", prompt: "check", checkScript: null, quietIfUnchanged: true, enabled: false } as const;
      const watched = { watchKind: "url", watchTarget: "https://status.example.com" } as const;
      await routines.upsert({ ...base, ...watched, id: "hooked", name: "hooked", triggerKind: "webhook" });
      await routines.upsert({ ...base, ...watched, id: "watcher", name: "watcher" });
      await routines.upsert({ ...base, id: "builtin:heartbeat", name: "heartbeat" });
      await routines.upsert({ ...base, id: "plain", name: "plain" });
      const views = await routines.listViews("UTC");
      expect(Object.fromEntries(views.map((v) => [v.id, v.triggerKind]))).toEqual({
        hooked: "webhook",
        watcher: "event",
        "builtin:heartbeat": "builtin",
        plain: "schedule",
      });
    }));

  it("keeps the trigger kind a routine was saved with", () =>
    inDO("routine-trigger-kind@test", async (state) => {
      const { routines } = routinesWith(state);
      for (const [id, triggerKind] of [["by-telegram", "telegram"], ["by-hook", "webhook"]] as const) {
        await routines.upsert({ id, name: id, triggerKind, schedule: "3600", scheduleType: "interval", prompt: "check", checkScript: null, quietIfUnchanged: true, enabled: false });
      }
      expect(Object.fromEntries(routines.list().map((r) => [r.id, r.triggerKind]))).toMatchObject({ "by-telegram": "telegram", "by-hook": "webhook" });
    }));

  it("marks a run left running past the overlap timeout as failed", () =>
    inDO("routine-stale-run@test", async (state) => {
      const { routines } = routinesWith(state);
      await routines.upsert({ id: "stuck", name: "stuck", schedule: "3600", scheduleType: "interval", prompt: "check", checkScript: null, quietIfUnchanged: true, enabled: false });
      insertRun(state.storage.sql, "run-old", "stuck", Date.now() - 24 * 60 * 60_000, false);
      expect(routines.listRuns("stuck")).toEqual([expect.objectContaining({ id: "run-old", status: "failed", error: "stale_running_expired" })]);
    }));
});

describe("follow-ups", () => {
  it("refuses a follow-up whose time cannot be read", () =>
    inDO("followup-invalid@test", async (state) => {
      const failure = await runtimeFor(state).runPromise(Effect.flip(Followups.use((followups) => followups.schedule({ runAt: "next blue moon" }, "check in"))));
      expect(failure).toMatchObject({ _tag: "ScheduleInvalid" });
    }));
});
