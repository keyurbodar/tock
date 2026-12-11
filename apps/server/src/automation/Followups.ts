import { ROOT_SESSION } from "agents/harness/pi";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { DoTasks } from "../platform/DoTasks.js";
import { Settings } from "../storage/Settings.js";
import {
  evaluateSchedule,
  resolveFollowupWhen,
  type FollowupWhenInput,
  type ScheduleInvalid,
} from "./schedule.js";

export interface FollowupRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly note: string;
  readonly runAt: number;
  readonly type: "scheduled" | "delayed";
}

const isFollowupPayload = Schema.is(Schema.Struct({ sessionId: Schema.String, note: Schema.String }));

/** Durable reminders that wake a session later, armed as `runFollowup` alarms in the owner's timezone. */
export class Followups extends Context.Service<
  Followups,
  {
    readonly schedule: (
      when: FollowupWhenInput,
      note: string,
      sessionId?: string,
    ) => Effect.Effect<string, ScheduleInvalid>;
    readonly list: (sessionId?: string) => Effect.Effect<FollowupRecord[]>;
    readonly cancel: (scheduleId: string) => Effect.Effect<boolean>;
  }
>()("@kiko/server/automation/Followups") {}

const make = Effect.gen(function* () {
  const tasks = yield* DoTasks;
  const settings = yield* Settings;

  const schedule = Effect.fn("Followups.schedule")(function* (
    when: FollowupWhenInput,
    note: string,
    sessionId: string = ROOT_SESSION,
  ) {
    const { timezone } = yield* settings.get();
    const now = DateTime.toDateUtc(yield* DateTime.now);
    const resolved = yield* evaluateSchedule(() => resolveFollowupWhen(when, timezone, now));
    const job = yield* tasks.schedule(resolved, "runFollowup", { sessionId, note });
    return job.id;
  });

  const list = Effect.fn("Followups.list")(function* (sessionId?: string) {
    const out: FollowupRecord[] = [];
    for (const task of yield* tasks.list()) {
      if (task.callback !== "runFollowup" || !isFollowupPayload(task.payload)) continue;
      if (sessionId && task.payload.sessionId !== sessionId) continue;
      out.push({
        id: task.id,
        sessionId: task.payload.sessionId,
        note: task.payload.note,
        runAt: task.time * 1000,
        type: task.type === "delayed" ? "delayed" : "scheduled",
      });
    }
    return out.sort((a, b) => a.runAt - b.runAt);
  });

  const cancel = Effect.fn("Followups.cancel")(function* (scheduleId: string) {
    const existing = yield* tasks.get(scheduleId);
    return existing?.callback === "runFollowup" ? yield* tasks.cancel(scheduleId) : false;
  });

  return Followups.of({ schedule, list, cancel });
});

export const layer = Layer.effect(Followups, make);
