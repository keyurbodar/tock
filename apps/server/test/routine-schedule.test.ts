import { env, runInDurableObject } from "cloudflare:test";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "vitest";
import { Routines } from "../src/automation/Routines.js";
import type { RoutineInput } from "../src/automation/routine-records.js";
import type { TockDO } from "../src/do/index.js";
import { SessionOps } from "../src/do/SessionOps.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { memoryScheduler, routinesOf, routinesWith } from "./support/domain.js";

const testEnv = env as unknown as Env;
const inDO = (name: string, run: (instance: TockDO, state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), run);

const hourly = { schedule: "3600", scheduleType: "interval", prompt: "check", checkScript: null, quietIfUnchanged: true, enabled: true } as const;

const backupWithRoutine = (routine: { readonly schedule: string; readonly scheduleType: string }) =>
  Effect.runPromise(
    Stream.make(
      Zip.file(
        "manifest.json",
        JSON.stringify({
          version: 1,
          exportedAt: "2026-12-11T00:00:00.000Z",
          counts: { memoryItems: 0, channelMemories: 0, skills: 0, workspaceFiles: 0, routines: 1, tasks: 0, webhooks: 0 },
        }),
      ),
      Zip.file("routines.json", JSON.stringify([{ id: "restored", name: "Restored", prompt: "check", enabled: true, ...routine }])),
    ).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.runCollect, Effect.map((chunks) => Bytes.concat(chunks))),
  );

describe("routine schedules", () => {
  it("refuses a schedule it cannot read and stores nothing", () =>
    inDO("routine-schedule-invalid@test", async (_instance, state) => {
      const { domain, routines } = routinesWith(state);
      const refusal = (input: RoutineInput) => domain.runPromise(Effect.flip(Routines.use((r) => r.upsert(input))));

      expect(await refusal({ ...hourly, name: "Soon", schedule: "soon" })).toMatchObject({ _tag: "RoutineInvalid", reason: "interval" });
      expect(await refusal({ ...hourly, name: "Tuesdays", scheduleType: "cron", schedule: "every tuesday" })).toMatchObject({
        _tag: "ScheduleInvalid",
        reason: "invalid_cron",
      });
      expect(await refusal({ ...hourly, name: "Sometimes", scheduleType: "rrule", schedule: "FREQ=SOMETIMES" })).toMatchObject({
        _tag: "ScheduleInvalid",
        reason: "invalid_rrule",
      });
      expect(routines.list()).toEqual([]);
    }));

  it("lists an interval routine's next run at the time its scheduler job fires", () =>
    inDO("routine-schedule-job-time@test", async (_instance, state) => {
      const firesAt = Date.UTC(2031, 0, 1);
      const scheduler = memoryScheduler();
      const { routines } = routinesWith(state, {
        scheduler: { ...scheduler, every: (_seconds, callback, payload) => scheduler.set(firesAt / 1000, callback, payload) },
      });
      await routines.upsert({ ...hourly, id: "hourly", name: "Hourly" });

      expect((await routines.listViews("UTC")).map((view) => view.nextRunAt)).toEqual([firesAt]);
    }));

  it("lists daily and cron routines at their next occurrence in the owner's timezone", () =>
    inDO("routine-schedule-next@test", async (_instance, state) => {
      const { routines } = routinesWith(state);
      await routines.upsert({ ...hourly, id: "brief", name: "Brief", scheduleType: "daily", schedule: "08:00" });
      await routines.upsert({ ...hourly, id: "top", name: "Top of the hour", scheduleType: "cron", schedule: "0 * * * *" });

      const views = await routines.listViews("Asia/Kolkata", new Date("2030-01-01T10:00:00Z"));
      expect(Object.fromEntries(views.map((view) => [view.id, view.nextRunAt]))).toEqual({
        brief: Date.parse("2030-01-02T02:30:00Z"),
        top: Date.parse("2030-01-01T10:30:00Z"),
      });
    }));

  it("moves a routine's job to the new timezone on resync, and disables a one-shot whose job already fired", () =>
    inDO("routine-schedule-resync@test", async (_instance, state) => {
      const scheduler = memoryScheduler();
      const { routines } = routinesWith(state, { scheduler });
      await routines.upsert({ ...hourly, id: "nine", name: "Nine", scheduleType: "daily", schedule: "09:00" });
      const once = await routines.upsert({ ...hourly, id: "once", name: "Once", scheduleType: "delayed", schedule: "60" });
      scheduler.jobs.delete(once.schedulerJobId!);

      await routines.resyncAll("Asia/Kolkata");

      expect(Object.fromEntries(routines.list().map((r) => [r.id, r.enabled]))).toEqual({ nine: true, once: false });
      const jobs = [...scheduler.jobs.values()];
      expect(jobs).toHaveLength(1);
      expect(new Date(jobs[0]!.time).toISOString()).toMatch(/T03:30:00\.000Z$/);
    }));

  it("fails a backup restore whose routine schedule cannot be read, and still lists that routine, with no next run", async () => {
    for (const [name, routine, error] of [
      ["routine-restore-cron@test", { scheduleType: "cron", schedule: "every tuesday" }, { _tag: "ScheduleInvalid", reason: "invalid_cron" }],
      ["routine-restore-daily@test", { scheduleType: "daily", schedule: "25:99" }, { _tag: "RoutineInvalid", reason: "daily" }],
    ] as const) {
      const zip = await backupWithRoutine(routine);
      await inDO(name, async (instance) => {
        expect(await instance.domain.runPromise(Effect.flip(SessionOps.use((ops) => ops.importBackup(zip))))).toMatchObject(error);
        const routines = routinesOf(instance);
        expect((await routines.listViews("UTC")).find((view) => view.id === "restored")).toMatchObject({ enabled: true, nextRunAt: null });
        if (routine.scheduleType === "cron") {
          expect(await instance.domain.runPromise(Effect.flip(Routines.use((r) => r.reschedule("restored", "UTC"))))).toMatchObject(error);
        }
      });
    }
  });
});
