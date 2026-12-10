import {
  CLOCK_TIME_RE,
  ROUTINE_TRIGGER_KINDS,
  newRoutineId,
  newRunId,
  type RoutineTriggerKind,
} from "@kiko/protocol";
import { pruneByCutoff, type StoreChangeListener } from "../lib/sql.js";
import type { OwnerSettings, RoutineRecord, RoutineView } from "../types.js";

declare module "../types.js" {
  interface RoutineRecord {
    description?: string | null;
    triggerKind?: RoutineTriggerKind | null;
  }
}
import {
  DTSTART_LINE_RE,
  formatDtstart,
  nextCronOccurrence,
  nextLocalOccurrence,
  nextRruleOccurrence,
} from "./schedule.js";

const TRIAGE_SESSION_PREFIX = "triage:";
export const HEARTBEAT_ROUTINE_ID = "builtin:heartbeat";
export const HEARTBEAT_TRIAGE_SESSION = `${TRIAGE_SESSION_PREFIX}heartbeat`;
export const MORNING_BRIEF_ROUTINE_ID = "builtin:morning_brief";
const ROUTINE_OVERLAP_TIMEOUT_MS = 10 * 60_000;
export const ROUTINE_RETRY_DELAY_S = 120;

export interface RoutineRunRecord {
  readonly id: string;
  readonly routineId: string;
  readonly status: "running" | "done" | "skipped" | "failed";
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly changed: boolean;
  readonly wokeModel: boolean;
  readonly error: string | null;
  readonly summary: string | null;
  readonly sessionId: string | null;
  readonly operationId: string | null;
  readonly threadId?: string | null;
}

export type RoutineInput = Omit<
  RoutineRecord,
  | "id"
  | "description"
  | "triggerKind"
  | "lastHash"
  | "schedulerJobId"
  | "lastRunAt"
  | "updatedAt"
  | "channelId"
  | "watchKind"
  | "watchTarget"
  | "autoDeleteOnMatch"
  | "surfaceId"
> & {
  id?: string;
  description?: string | null;
  triggerKind?: RoutineTriggerKind | null;
  channelId?: string | null;
  watchKind?: "script" | "url" | "mcp" | null;
  watchTarget?: string | null;
  autoDeleteOnMatch?: boolean;
  surfaceId?: string | null;
};

export interface RoutineSchedulerLike {
  set(
    when: Date | string | number,
    callback: "runRoutine" | "retryRoutine",
    payload: { routineId: string },
  ): Promise<{ id: string }>;
  every(
    intervalSeconds: number,
    callback: "runRoutine",
    payload: { routineId: string },
  ): Promise<{ id: string }>;
  get?(id: string): Promise<{ time?: number } | undefined>;
  cancel(id: string): Promise<boolean>;
}

function parseTriggerKind(value: unknown): RoutineTriggerKind | null {
  if (typeof value !== "string") return null;
  return ROUTINE_TRIGGER_KINDS.find((kind) => kind === value) ?? null;
}

function deriveTriggerKind(
  routine: Pick<RoutineRecord, "id" | "watchKind" | "triggerKind">,
): RoutineTriggerKind {
  if (routine.triggerKind) return routine.triggerKind;
  if (routine.watchKind) return "event";
  if (routine.id.startsWith("builtin:")) return "builtin";
  return "schedule";
}

function toRoutineInput(routine: RoutineRecord, overrides?: Partial<RoutineInput>): RoutineInput {
  return {
    id: routine.id,
    name: routine.name,
    description: routine.description,
    triggerKind: routine.triggerKind,
    schedule: routine.schedule,
    scheduleType: routine.scheduleType,
    prompt: routine.prompt,
    checkScript: routine.checkScript ?? null,
    quietIfUnchanged: routine.quietIfUnchanged,
    enabled: routine.enabled,
    channelId: routine.channelId,
    watchKind: routine.watchKind,
    watchTarget: routine.watchTarget,
    autoDeleteOnMatch: routine.autoDeleteOnMatch,
    surfaceId: routine.surfaceId,
    ...overrides,
  };
}

const COLUMNS =
  "id, name, description, trigger_kind, schedule, schedule_type, prompt, check_script, quiet_if_unchanged, last_hash, enabled, scheduler_job_id, last_run_at, updated_at, channel_id, watch_kind, watch_target, auto_delete_on_match, surface_id";

export class RoutineStore {
  private readonly sql: SqlStorage;
  private readonly scheduler: RoutineSchedulerLike;
  private runInserts = 0;
  private onChange?: StoreChangeListener;

  constructor(sql: SqlStorage, scheduler: RoutineSchedulerLike) {
    this.sql = sql;
    this.scheduler = scheduler;
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  list(): RoutineRecord[] {
    return this.sql
      .exec(`SELECT ${COLUMNS} FROM tock_routines ORDER BY name ASC`)
      .toArray()
      .map((r) => this.mapRow(r));
  }

  async computeNextRunAt(
    routine: RoutineRecord,
    timezone = "UTC",
    now = new Date(),
  ): Promise<number | null> {
    if (!routine.enabled) return null;
    try {
      switch (routine.scheduleType) {
        case "daily":
          return nextLocalOccurrence(routine.schedule, timezone, now).getTime();
        case "rrule":
          return (await nextRruleOccurrence(routine.schedule, timezone, now))?.getTime() ?? null;
        case "cron":
          return nextCronOccurrence(routine.schedule, timezone, now).getTime();
        case "interval": {
          if (routine.schedulerJobId && this.scheduler.get) {
            const job = await this.scheduler.get(routine.schedulerJobId);
            if (job && typeof job.time === "number" && Number.isFinite(job.time)) {
              return job.time > 1e12 ? job.time : job.time * 1000;
            }
          }
          const secs = Math.max(10, Number(routine.schedule));
          if (!Number.isFinite(secs)) return null;
          return (routine.lastRunAt ?? routine.updatedAt) + secs * 1000;
        }
        case "delayed": {
          if (routine.schedulerJobId && this.scheduler.get) {
            const job = await this.scheduler.get(routine.schedulerJobId);
            if (job && typeof job.time === "number" && Number.isFinite(job.time)) {
              return job.time > 1e12 ? job.time : job.time * 1000;
            }
            if (!job) return null; // one-shot job consumed/fired
          }
          if (routine.lastRunAt !== null && routine.schedulerJobId === null) return null;
          const secs = Math.max(1, Number(routine.schedule));
          if (!Number.isFinite(secs)) return null;
          return routine.updatedAt + secs * 1000;
        }
      }
    } catch {
      return null;
    }
  }

  /** Lazily expire `running` runs older than the overlap timeout so they cannot block forever. */
  private expireStaleRuns(now = Date.now()): void {
    this.sql.exec(
      `UPDATE tock_routine_runs
       SET status = 'failed', ended_at = ?, error = COALESCE(error, 'stale_running_expired')
       WHERE status = 'running' AND started_at <= ?`,
      now,
      now - ROUTINE_OVERLAP_TIMEOUT_MS,
    );
  }

  private async isDelayedConsumed(routine: RoutineRecord): Promise<boolean> {
    if (routine.scheduleType !== "delayed") return false;
    if (routine.lastRunAt !== null && !routine.schedulerJobId) return true;
    if (routine.schedulerJobId && this.scheduler.get) {
      const job = await this.scheduler.get(routine.schedulerJobId).catch(() => undefined);
      return !job;
    }
    return false;
  }

  private async disableRoutineRow(routine: RoutineRecord): Promise<void> {
    if (routine.schedulerJobId) {
      await this.scheduler.cancel(routine.schedulerJobId).catch(() => {});
    }
    this.sql.exec(
      `UPDATE tock_routines SET enabled = 0, scheduler_job_id = NULL, updated_at = ? WHERE id = ?`,
      Date.now(),
      routine.id,
    );
    this.onChange?.({ action: "upsert", id: routine.id, channelId: routine.channelId ?? undefined });
  }

  private loadRunStats(
    cutoff: number,
    routineId?: string,
  ): Map<
    string,
    {
      runCount: number;
      lastRunStatus: "running" | "done" | "skipped" | "failed" | null;
      lastRunError: string | null;
      hasActiveRun: boolean;
    }
  > {
    this.expireStaleRuns();
    const query = routineId
      ? `SELECT
           r.routine_id AS routine_id,
           COUNT(*) AS run_count,
           MAX(CASE WHEN r.status = 'running' AND r.started_at > ? THEN 1 ELSE 0 END) AS has_active_run,
           (SELECT r2.status FROM tock_routine_runs r2 WHERE r2.routine_id = r.routine_id ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1) AS last_status,
           (SELECT r2.error FROM tock_routine_runs r2 WHERE r2.routine_id = r.routine_id ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1) AS last_error
         FROM tock_routine_runs r
         WHERE r.routine_id = ?
         GROUP BY r.routine_id`
      : `SELECT
           r.routine_id AS routine_id,
           COUNT(*) AS run_count,
           MAX(CASE WHEN r.status = 'running' AND r.started_at > ? THEN 1 ELSE 0 END) AS has_active_run,
           (SELECT r2.status FROM tock_routine_runs r2 WHERE r2.routine_id = r.routine_id ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1) AS last_status,
           (SELECT r2.error FROM tock_routine_runs r2 WHERE r2.routine_id = r.routine_id ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1) AS last_error
         FROM tock_routine_runs r
         GROUP BY r.routine_id`;
    const rows = (
      routineId ? this.sql.exec(query, cutoff, routineId) : this.sql.exec(query, cutoff)
    ).toArray();
    const out = new Map<
      string,
      {
        runCount: number;
        lastRunStatus: "running" | "done" | "skipped" | "failed" | null;
        lastRunError: string | null;
        hasActiveRun: boolean;
      }
    >();
    for (const row of rows) {
      const id = String(row.routine_id);
      const st = row.last_status === null || row.last_status === undefined ? null : String(row.last_status);
      const lastRunStatus =
        st === "running" || st === "done" || st === "skipped" || st === "failed" ? st : null;
      out.set(id, {
        runCount: Number(row.run_count ?? 0),
        lastRunStatus,
        lastRunError: row.last_error === null || row.last_error === undefined ? null : String(row.last_error),
        hasActiveRun: Number(row.has_active_run ?? 0) === 1,
      });
    }
    return out;
  }

  async toView(
    routine: RoutineRecord,
    timezone = "UTC",
    now = new Date(),
    preloadedStats?: {
      runCount: number;
      lastRunStatus: "running" | "done" | "skipped" | "failed" | null;
      lastRunError: string | null;
      hasActiveRun: boolean;
    },
  ): Promise<RoutineView> {
    const stats =
      preloadedStats ??
      this.loadRunStats(now.getTime() - ROUTINE_OVERLAP_TIMEOUT_MS, routine.id).get(routine.id) ?? {
        runCount: 0,
        lastRunStatus: null,
        lastRunError: null,
        hasActiveRun: false,
      };
    return {
      ...routine,
      triggerKind: deriveTriggerKind(routine),
      nextRunAt: await this.computeNextRunAt(routine, timezone, now),
      ...stats,
    };
  }

  async listViews(timezone = "UTC", now = new Date()): Promise<RoutineView[]> {
    const items = this.list();
    if (items.length === 0) return [];
    const statsByRoutine = this.loadRunStats(now.getTime() - ROUTINE_OVERLAP_TIMEOUT_MS);
    const emptyStats = {
      runCount: 0,
      lastRunStatus: null,
      lastRunError: null,
      hasActiveRun: false,
    };
    return Promise.all(
      items.map((r) => this.toView(r, timezone, now, statsByRoutine.get(r.id) ?? emptyStats)),
    );
  }

  get(id: string): RoutineRecord | undefined {
    const row = this.sql
      .exec(`SELECT ${COLUMNS} FROM tock_routines WHERE id = ?`, id)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  async upsert(input: RoutineInput, timezone = "UTC", now = new Date()): Promise<RoutineRecord> {
    const name = input.name.trim();
    if (!name) {
      throw new Error("Routine name is required");
    }
    const prompt = input.prompt.trim();
    if (!prompt) {
      throw new Error("Routine prompt is required");
    }
    const trimmedSchedule = input.schedule.trim();

    const id = input.id || newRoutineId();
    const existing = this.get(id);

    let schedulerJobId: string | null = null;
    let enabled = input.enabled;
    let schedule = trimmedSchedule;

    switch (input.scheduleType) {
      case "interval": {
        const rawSecs = trimmedSchedule.length > 0 ? Number(trimmedSchedule) : Number.NaN;
        if (!Number.isFinite(rawSecs) || rawSecs <= 0) {
          throw new Error(
            `Invalid interval schedule "${input.schedule}": expected a positive finite number of seconds`,
          );
        }
        if (enabled) {
          const secs = Math.max(10, rawSecs);
          const job = await this.scheduler.every(secs, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
        }
        break;
      }
      case "delayed": {
        const rawSecs = trimmedSchedule.length > 0 ? Number(trimmedSchedule) : Number.NaN;
        if (!Number.isFinite(rawSecs) || rawSecs <= 0) {
          throw new Error(
            `Invalid delayed schedule "${input.schedule}": expected a positive finite number of seconds`,
          );
        }
        if (enabled) {
          const secs = Math.max(1, rawSecs);
          const job = await this.scheduler.set(secs, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
        }
        break;
      }
      case "daily": {
        if (!CLOCK_TIME_RE.test(trimmedSchedule)) {
          throw new Error(
            `Invalid daily schedule "${input.schedule}": expected HH:MM (00:00-23:59)`,
          );
        }
        const when = nextLocalOccurrence(trimmedSchedule, timezone, now);
        if (enabled) {
          const job = await this.scheduler.set(when, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
        }
        break;
      }
      case "rrule": {
        const when = await nextRruleOccurrence(trimmedSchedule, timezone, now);
        // Persist a synthesized DTSTART for every DTSTART-less RRULE (not only COUNT= ones):
        // without an anchor in the stored schedule, later reschedules re-anchor to "now"
        // and unbounded rules lose their phase.
        if (!DTSTART_LINE_RE.test(trimmedSchedule)) {
          const rruleLine = /^\s*RRULE:/im.test(trimmedSchedule)
            ? trimmedSchedule
            : `RRULE:${trimmedSchedule}`;
          schedule = `${formatDtstart(when ?? now, timezone)}\n${rruleLine}`;
        }
        if (enabled) {
          if (!when) {
            enabled = false;
            break;
          }
          const job = await this.scheduler.set(when, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
        }
        break;
      }
      case "cron": {
        const when = nextCronOccurrence(trimmedSchedule, timezone, now);
        if (!Number.isFinite(when.getTime())) {
          throw new Error(`Invalid cron schedule "${input.schedule}"`);
        }
        if (enabled) {
          const job = await this.scheduler.set(when, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
        }
        break;
      }
      default: {
        const _exhaustive: never = input.scheduleType;
        throw new Error(`unsupported_schedule_type:${String(_exhaustive)}`);
      }
    }

    if (existing?.schedulerJobId && existing.schedulerJobId !== schedulerJobId) {
      await this.scheduler.cancel(existing.schedulerJobId);
    }

    const description =
      input.description === undefined
        ? (existing?.description ?? null)
        : input.description === null
          ? null
          : input.description.trim() || null;
    const triggerKind =
      input.triggerKind !== undefined ? input.triggerKind : (existing?.triggerKind ?? null);
    const channelId = input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null);
    const watchKind = input.watchKind !== undefined ? input.watchKind : (existing?.watchKind ?? null);
    const watchTarget = input.watchTarget !== undefined ? input.watchTarget : (existing?.watchTarget ?? null);
    const autoDeleteOnMatch =
      input.autoDeleteOnMatch !== undefined ? input.autoDeleteOnMatch : (existing?.autoDeleteOnMatch ?? false);
    const surfaceId = input.surfaceId !== undefined ? input.surfaceId : (existing?.surfaceId ?? null);

    const updatedAt = Date.now();
    this.sql.exec(
      `INSERT INTO tock_routines (id, name, description, trigger_kind, schedule, schedule_type, prompt, check_script, quiet_if_unchanged, last_hash, enabled, scheduler_job_id, last_run_at, updated_at, channel_id, watch_kind, watch_target, auto_delete_on_match, surface_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         description = excluded.description,
         trigger_kind = excluded.trigger_kind,
         schedule = excluded.schedule,
         schedule_type = excluded.schedule_type,
         prompt = excluded.prompt,
         check_script = excluded.check_script,
         quiet_if_unchanged = excluded.quiet_if_unchanged,
         enabled = excluded.enabled,
         scheduler_job_id = excluded.scheduler_job_id,
         updated_at = excluded.updated_at,
         channel_id = excluded.channel_id,
         watch_kind = excluded.watch_kind,
         watch_target = excluded.watch_target,
         auto_delete_on_match = excluded.auto_delete_on_match,
         surface_id = excluded.surface_id`,
      id,
      name,
      description,
      triggerKind,
      schedule,
      input.scheduleType,
      prompt,
      input.checkScript ?? null,
      input.quietIfUnchanged ? 1 : 0,
      existing?.lastHash ?? null,
      enabled ? 1 : 0,
      schedulerJobId,
      existing?.lastRunAt ?? null,
      updatedAt,
      channelId,
      watchKind,
      watchTarget,
      autoDeleteOnMatch ? 1 : 0,
      surfaceId,
    );

    this.onChange?.({ action: "upsert", id, channelId });
    return this.get(id)!;
  }

  async setEnabled(id: string, enabled: boolean, timezone: string): Promise<RoutineRecord | undefined> {
    const existing = this.get(id);
    if (!existing) return undefined;
    return this.upsert(toRoutineInput(existing, { enabled }), timezone);
  }

  async resyncAll(timezone: string): Promise<void> {
    for (const routine of this.list()) {
      if (!routine.enabled && !routine.schedulerJobId) continue;
      if (routine.enabled && (await this.isDelayedConsumed(routine))) {
        await this.disableRoutineRow(routine);
        continue;
      }
      await this.upsert(toRoutineInput(routine), timezone);
    }
  }

  async reschedule(
    id: string,
    timezone: string,
    now = new Date(),
  ): Promise<RoutineRecord | undefined> {
    const routine = this.get(id);
    if (!routine || !routine.enabled) return routine;
    if (routine.scheduleType === "delayed") {
      if (await this.isDelayedConsumed(routine)) {
        await this.disableRoutineRow(routine);
        return this.get(id);
      }
      return routine;
    }
    if (
      routine.scheduleType !== "daily" &&
      routine.scheduleType !== "rrule" &&
      routine.scheduleType !== "cron"
    ) {
      return routine;
    }
    const next =
      routine.scheduleType === "daily"
        ? nextLocalOccurrence(routine.schedule, timezone, now)
        : routine.scheduleType === "cron"
          ? nextCronOccurrence(routine.schedule, timezone, now)
          : await nextRruleOccurrence(routine.schedule, timezone, now);
    if (!next) {
      if (routine.schedulerJobId) {
        await this.scheduler.cancel(routine.schedulerJobId);
      }
      this.sql.exec(
        `UPDATE tock_routines SET enabled = 0, scheduler_job_id = NULL, updated_at = ? WHERE id = ?`,
        Date.now(),
        id,
      );
      this.onChange?.({ action: "upsert", id, channelId: routine.channelId });
      return this.get(id);
    }
    const job = await this.scheduler.set(next, "runRoutine", { routineId: routine.id });
    if (routine.schedulerJobId && routine.schedulerJobId !== job.id) {
      await this.scheduler.cancel(routine.schedulerJobId);
    }
    const persistedSchedule =
      routine.scheduleType === "rrule" && !DTSTART_LINE_RE.test(routine.schedule)
        ? `${formatDtstart(next, timezone)}\n${/^\s*RRULE:/im.test(routine.schedule) ? routine.schedule : `RRULE:${routine.schedule}`}`
        : routine.schedule;
    this.sql.exec(
      `UPDATE tock_routines SET scheduler_job_id = ?, schedule = ?, updated_at = ? WHERE id = ?`,
      job.id,
      persistedSchedule,
      Date.now(),
      id,
    );
    this.onChange?.({ action: "upsert", id, channelId: routine.channelId });
    return this.get(id);
  }

  async rescheduleDaily(
    id: string,
    timezone: string,
    now = new Date(),
  ): Promise<RoutineRecord | undefined> {
    const routine = this.get(id);
    if (!routine || !routine.enabled || routine.scheduleType !== "daily") return routine;
    return this.reschedule(id, timezone, now);
  }

  async rescheduleRrule(
    id: string,
    timezone: string,
    now = new Date(),
  ): Promise<RoutineRecord | undefined> {
    const routine = this.get(id);
    if (!routine || !routine.enabled || routine.scheduleType !== "rrule") return routine;
    return this.reschedule(id, timezone, now);
  }

  async syncBuiltins(
    settings: OwnerSettings,
    forceRescheduleDaily = false,
  ): Promise<{ heartbeat: RoutineRecord; morningBrief: RoutineRecord }> {
    const sync = async (input: RoutineInput, force = false): Promise<RoutineRecord> => {
      const current = input.id ? this.get(input.id) : undefined;
      if (
        !force &&
        current &&
        current.name === input.name &&
        current.schedule === input.schedule &&
        current.scheduleType === input.scheduleType &&
        current.prompt === input.prompt &&
        current.checkScript === input.checkScript &&
        current.quietIfUnchanged === input.quietIfUnchanged &&
        current.enabled === input.enabled &&
        (!input.enabled || current.schedulerJobId)
      ) {
        return current;
      }
      return this.upsert(input, settings.timezone);
    };
    const heartbeat = await sync(
      {
        id: HEARTBEAT_ROUTINE_ID,
        name: "Ambient Heartbeat",
        triggerKind: "builtin",
        schedule: "0 */3 * * *",
        scheduleType: "cron",
        prompt:
          'Proactive triage check (Notice -> Decide -> Prepare -> Propose): inspect active tasks, memory, recent inbound emails, and connected read-only MCP tools. Check kiko.wasReported via codemode before flagging anything. If nothing genuinely needs attention, stay silent. Otherwise prepare first steps (drafts, /workspace notes, or deliverables via codemode kiko.publishDeliverable with sources), propose actionable work via task_write (action: "propose"), record via codemode kiko.markReported, and notify_owner only when warranted.',
        checkScript: null,
        quietIfUnchanged: false,
        enabled: settings.proactiveHeartbeat,
      },
      forceRescheduleDaily,
    );

    const morningBrief = await sync(
      {
        id: MORNING_BRIEF_ROUTINE_ID,
        name: "Morning Brief",
        triggerKind: "builtin",
        schedule: settings.morningBriefTime ?? "08:00",
        scheduleType: "daily",
        prompt:
          'Compile a concise morning brief: include overnight queued notifications, review active tasks and deadlines, check connected read-only MCP workspace tools if available, prepare first steps or drafts via task_write (action: "propose"), publish the brief as a deliverable with sources via codemode (kiko.publishDeliverable), and send one clean summary via notify_owner with urgency \'normal\'.',
        checkScript: null,
        quietIfUnchanged: false,
        enabled: settings.proactiveHeartbeat && Boolean(settings.morningBriefTime),
      },
      forceRescheduleDaily,
    );

    return { heartbeat, morningBrief };
  }

  async delete(id: string): Promise<boolean> {
    const existing = this.get(id);
    if (!existing) return false;
    if (existing.schedulerJobId) {
      await this.scheduler.cancel(existing.schedulerJobId);
    }
    this.sql.exec(`DELETE FROM tock_routines WHERE id = ?`, id);
    this.sql.exec(`DELETE FROM tock_routine_runs WHERE routine_id = ?`, id);
    this.onChange?.({ action: "delete", id, channelId: existing.channelId });
    return true;
  }

  markRun(id: string, nextHash: string | null): { changed: boolean; isFirstRun: boolean } {
    const existing = this.get(id);
    if (!existing) return { changed: false, isFirstRun: false };
    const isFirstRun = existing.lastHash === null;
    const changed = nextHash !== null && existing.lastHash !== nextHash;
    const now = Date.now();
    // A `delayed` routine is one-shot: once it runs, disable it and clear its job
    // so its consumed scheduler entry cannot be resurrected by resync/reschedule.
    const consumedDelayed = existing.scheduleType === "delayed";
    this.sql.exec(
      consumedDelayed
        ? `UPDATE tock_routines SET last_hash = ?, last_run_at = ?, updated_at = ?, enabled = 0, scheduler_job_id = NULL WHERE id = ?`
        : `UPDATE tock_routines SET last_hash = ?, last_run_at = ?, updated_at = ? WHERE id = ?`,
      nextHash,
      now,
      now,
      id,
    );
    this.onChange?.({ action: "upsert", id, channelId: existing.channelId });
    return { changed, isFirstRun };
  }

  hasActiveRun(routineId: string, now = Date.now()): boolean {
    this.expireStaleRuns(now);
    const cutoff = now - ROUTINE_OVERLAP_TIMEOUT_MS;
    const row = this.sql
      .exec<{ id: string }>(
        `SELECT id FROM tock_routine_runs WHERE routine_id = ? AND status = 'running' AND started_at > ? LIMIT 1`,
        routineId,
        cutoff,
      )
      .toArray()[0];
    return Boolean(row);
  }

  getActiveRun(routineId: string, runId?: string): RoutineRunRecord | null {
    this.expireStaleRuns();
    const row = runId
      ? this.sql
          .exec(
            `SELECT * FROM tock_routine_runs WHERE routine_id = ? AND id = ? AND status = 'running' LIMIT 1`,
            routineId,
            runId,
          )
          .toArray()[0]
      : this.sql
          .exec(
            `SELECT * FROM tock_routine_runs WHERE routine_id = ? AND status = 'running' ORDER BY started_at DESC, rowid DESC LIMIT 1`,
            routineId,
          )
          .toArray()[0];
    return row ? this.mapRunRow(row) : null;
  }

  startRun(routineId: string): string {
    this.expireStaleRuns();
    const id = newRunId();
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_routine_runs (id, routine_id, status, started_at, ended_at, changed, woke_model, error, summary)
       VALUES (?, ?, 'running', ?, NULL, 0, 0, NULL, NULL)`,
      id,
      routineId,
      now,
    );
    this.runInserts += 1;
    if (this.runInserts % 64 === 0) {
      pruneByCutoff(this.sql, {
        table: "tock_routine_runs",
        orderColumn: "started_at",
        keep: 40,
        where: "routine_id = ?",
        params: [routineId],
      });
    }
    return id;
  }

  attachOperation(runId: string, sessionId: string, operationId: string): void {
    this.sql.exec(
      `UPDATE tock_routine_runs
       SET session_id = ?, operation_id = ?, changed = 1, woke_model = 1
       WHERE id = ? AND status = 'running'`,
      sessionId,
      operationId,
      runId,
    );
  }

  settleByOperationOrSession(
    operationId: string | null | undefined,
    sessionId: string,
    outcome: { status: "done" | "failed"; error?: string | null; summary?: string | null },
  ): RoutineRunRecord | null {
    this.expireStaleRuns();
    const byOp = operationId
      ? this.sql
          .exec<{ id: string }>(
            `SELECT id FROM tock_routine_runs
             WHERE operation_id = ? AND status = 'running'
             ORDER BY started_at DESC LIMIT 1`,
            operationId,
          )
          .toArray()[0]
      : undefined;
    // When an operationId was supplied, never fall back to another routine's
    // run on the same session: a miss means there is nothing to settle.
    if (operationId) {
      if (!byOp) return null;
    }
    const row =
      byOp ??
      this.sql
        .exec<{ id: string }>(
          `SELECT id FROM tock_routine_runs
           WHERE session_id = ? AND status = 'running'
           ORDER BY started_at DESC LIMIT 1`,
          sessionId,
        )
        .toArray()[0];
    if (!row) return null;
    this.finishRun(row.id, {
      status: outcome.status,
      changed: true,
      wokeModel: true,
      error: outcome.error ?? null,
      summary: outcome.summary ?? null,
    });
    const updated = this.sql
      .exec(`SELECT * FROM tock_routine_runs WHERE id = ?`, row.id)
      .toArray()[0];
    return updated ? this.mapRunRow(updated) : null;
  }

  settleBySession(
    sessionId: string,
    outcome: { status: "done" | "failed"; error?: string | null; summary?: string | null },
  ): RoutineRunRecord | null {
    return this.settleByOperationOrSession(null, sessionId, outcome);
  }

  finishRun(
    runId: string,
    outcome: {
      status: "done" | "skipped" | "failed";
      changed?: boolean;
      wokeModel?: boolean;
      error?: string | null;
      summary?: string | null;
    },
  ): void {
    this.sql.exec(
      `UPDATE tock_routine_runs
       SET status = ?, ended_at = ?, changed = ?, woke_model = ?, error = ?, summary = ?
       WHERE id = ? AND status = 'running'`,
      outcome.status,
      Date.now(),
      outcome.changed ? 1 : 0,
      outcome.wokeModel ? 1 : 0,
      outcome.error ? outcome.error.slice(0, 500) : null,
      outcome.summary ? outcome.summary.slice(0, 500) : null,
      runId,
    );
  }

  listRuns(routineId?: string, limit = 25): RoutineRunRecord[] {
    this.expireStaleRuns();
    const rows = routineId
      ? this.sql
          .exec(
            `SELECT * FROM tock_routine_runs WHERE routine_id = ? ORDER BY started_at DESC LIMIT ?`,
            routineId,
            limit,
          )
          .toArray()
      : this.sql
          .exec(`SELECT * FROM tock_routine_runs ORDER BY started_at DESC LIMIT ?`, limit)
          .toArray();
    return rows.map((r) => this.mapRunRow(r));
  }

  private mapRunRow(r: Record<string, SqlStorageValue>): RoutineRunRecord {
    const st = String(r.status);
    return {
      id: String(r.id),
      routineId: String(r.routine_id),
      status: st === "done" || st === "skipped" || st === "failed" ? st : "running",
      startedAt: Number(r.started_at),
      endedAt: r.ended_at === null ? null : Number(r.ended_at),
      changed: Number(r.changed) === 1,
      wokeModel: Number(r.woke_model) === 1,
      error: r.error === null ? null : String(r.error),
      summary: r.summary === null ? null : String(r.summary),
      sessionId: r.session_id ? String(r.session_id) : null,
      operationId: r.operation_id ? String(r.operation_id) : null,
    };
  }

  private mapRow(r: Record<string, SqlStorageValue>): RoutineRecord {
    const wk = r.watch_kind;
    return {
      id: String(r.id),
      name: String(r.name),
      description:
        r.description === null || r.description === undefined ? null : String(r.description) || null,
      triggerKind: parseTriggerKind(r.trigger_kind),
      schedule: String(r.schedule),
      scheduleType:
        r.schedule_type === "interval"
          ? "interval"
          : r.schedule_type === "delayed"
            ? "delayed"
            : r.schedule_type === "daily"
              ? "daily"
              : r.schedule_type === "rrule"
                ? "rrule"
                : "cron",
      prompt: String(r.prompt),
      checkScript: r.check_script === null ? null : String(r.check_script),
      quietIfUnchanged: Number(r.quiet_if_unchanged) === 1,
      lastHash: r.last_hash === null ? null : String(r.last_hash),
      enabled: Number(r.enabled) === 1,
      schedulerJobId: r.scheduler_job_id === null ? null : String(r.scheduler_job_id),
      lastRunAt: r.last_run_at === null ? null : Number(r.last_run_at),
      updatedAt: Number(r.updated_at),
      channelId: r.channel_id ? String(r.channel_id) : null,
      watchKind: wk === "script" || wk === "url" || wk === "mcp" ? wk : null,
      watchTarget: r.watch_target ? String(r.watch_target) : null,
      autoDeleteOnMatch: Number(r.auto_delete_on_match ?? 0) === 1,
      surfaceId: r.surface_id ? String(r.surface_id) : null,
    };
  }
}
