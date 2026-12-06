import type { OwnerSettings, RoutineRecord } from "../types.js";

export const TRIAGE_SESSION_PREFIX = "triage:";
export const HEARTBEAT_ROUTINE_ID = "builtin:heartbeat";
export const HEARTBEAT_TRIAGE_SESSION = `${TRIAGE_SESSION_PREFIX}heartbeat`;
export const isTriageSession = (session: string): boolean => session.startsWith(TRIAGE_SESSION_PREFIX);
export const MORNING_BRIEF_ROUTINE_ID = "builtin:morning_brief";
export const ROUTINE_OVERLAP_TIMEOUT_MS = 10 * 60_000;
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
}

export type RoutineInput = Omit<
  RoutineRecord,
  | "id"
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
  cancel(id: string): Promise<boolean>;
}

function localPartsInZone(date: Date, timezone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
  };
}

function timezoneOffsetMs(instantMs: number, timezone: string): number {
  const d = new Date(instantMs);
  const p = localPartsInZone(d, timezone);
  const localAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  const actualUtc = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
  );
  return localAsUtc - actualUtc;
}

export function nextLocalOccurrence(hhmm: string, timezone: string, now = new Date()): Date {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!m) {
    throw new Error(`invalid_daily_time:${hhmm}`);
  }
  const targetH = Number(m[1]);
  const targetM = Number(m[2]);
  const base = localPartsInZone(now, timezone);

  for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
    const guessUtc = Date.UTC(base.year, base.month - 1, base.day + dayOffset, targetH, targetM);
    const offset1 = timezoneOffsetMs(guessUtc, timezone);
    let candidate = guessUtc - offset1;
    const offset2 = timezoneOffsetMs(candidate, timezone);
    if (offset2 !== offset1) {
      candidate = guessUtc - offset2;
    }
    if (candidate > now.getTime()) {
      return new Date(candidate);
    }
  }
  return new Date(now.getTime() + 24 * 60 * 60_000);
}

const COLUMNS =
  "id, name, schedule, schedule_type, prompt, check_script, quiet_if_unchanged, last_hash, enabled, scheduler_job_id, last_run_at, updated_at, channel_id, watch_kind, watch_target, auto_delete_on_match, surface_id";

export class RoutineStore {
  private readonly sql: SqlStorage;
  private readonly scheduler: RoutineSchedulerLike;
  private runInserts = 0;

  constructor(sql: SqlStorage, scheduler: RoutineSchedulerLike) {
    this.sql = sql;
    this.scheduler = scheduler;
  }

  list(): RoutineRecord[] {
    return this.sql
      .exec(`SELECT ${COLUMNS} FROM tock_routines ORDER BY name ASC`)
      .toArray()
      .map((r) => this.mapRow(r));
  }

  get(id: string): RoutineRecord | undefined {
    const row = this.sql
      .exec(`SELECT ${COLUMNS} FROM tock_routines WHERE id = ?`, id)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  async upsert(input: RoutineInput, timezone = "UTC"): Promise<RoutineRecord> {
    const id = input.id || crypto.randomUUID();
    const existing = this.get(id);

    let schedulerJobId: string | null = null;
    if (input.enabled) {
      if (input.scheduleType === "interval") {
        const secs = Math.max(10, Number(input.schedule));
        const job = await this.scheduler.every(secs, "runRoutine", { routineId: id });
        schedulerJobId = job.id;
      } else if (input.scheduleType === "delayed") {
        const secs = Math.max(1, Number(input.schedule));
        const job = await this.scheduler.set(secs, "runRoutine", { routineId: id });
        schedulerJobId = job.id;
      } else if (input.scheduleType === "daily") {
        const when = nextLocalOccurrence(input.schedule, timezone);
        const job = await this.scheduler.set(when, "runRoutine", { routineId: id });
        schedulerJobId = job.id;
      } else {
        const job = await this.scheduler.set(input.schedule, "runRoutine", { routineId: id });
        schedulerJobId = job.id;
      }
    }

    if (existing?.schedulerJobId && existing.schedulerJobId !== schedulerJobId) {
      await this.scheduler.cancel(existing.schedulerJobId);
    }

    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_routines (id, name, schedule, schedule_type, prompt, check_script, quiet_if_unchanged, last_hash, enabled, scheduler_job_id, last_run_at, updated_at, channel_id, watch_kind, watch_target, auto_delete_on_match, surface_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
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
      input.name,
      input.schedule,
      input.scheduleType,
      input.prompt,
      input.checkScript ?? null,
      input.quietIfUnchanged ? 1 : 0,
      existing?.lastHash ?? null,
      input.enabled ? 1 : 0,
      schedulerJobId,
      existing?.lastRunAt ?? null,
      now,
      input.channelId ?? null,
      input.watchKind ?? null,
      input.watchTarget ?? null,
      input.autoDeleteOnMatch ? 1 : 0,
      input.surfaceId ?? null,
    );

    return this.get(id)!;
  }

  async rescheduleDaily(id: string, timezone: string): Promise<RoutineRecord | undefined> {
    const routine = this.get(id);
    if (!routine || !routine.enabled || routine.scheduleType !== "daily") return routine;
    return this.upsert(
      {
        id: routine.id,
        name: routine.name,
        schedule: routine.schedule,
        scheduleType: "daily",
        prompt: routine.prompt,
        checkScript: routine.checkScript,
        quietIfUnchanged: routine.quietIfUnchanged,
        enabled: routine.enabled,
        channelId: routine.channelId,
        watchKind: routine.watchKind,
        watchTarget: routine.watchTarget,
        autoDeleteOnMatch: routine.autoDeleteOnMatch,
        surfaceId: routine.surfaceId,
      },
      timezone,
    );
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
    const heartbeat = await sync({
      id: HEARTBEAT_ROUTINE_ID,
      name: "Ambient Heartbeat",
      schedule: "0 */3 * * *",
      scheduleType: "cron",
      prompt:
        "Proactive triage check (Notice -> Decide -> Prepare -> Propose): inspect active tasks, memory, recent inbound emails, and connected read-only MCP tools. Check was_reported before flagging anything. If nothing genuinely needs attention, stay silent. Otherwise prepare first steps (drafts, /workspace notes, or deliverables with sources), propose actionable work via task_propose, mark_reported, and notify_owner only when warranted.",
      checkScript: null,
      quietIfUnchanged: false,
      enabled: settings.proactiveHeartbeat,
    });

    const morningBrief = await sync(
      {
        id: MORNING_BRIEF_ROUTINE_ID,
        name: "Morning Brief",
        schedule: settings.morningBriefTime ?? "08:00",
        scheduleType: "daily",
        prompt:
          "Compile a concise morning brief: include overnight queued notifications, review active tasks and deadlines, check connected read-only MCP workspace tools if available, prepare first steps or drafts via task_propose, publish the brief as a deliverable with sources, and send one clean summary via notify_owner with urgency 'normal'.",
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
    return true;
  }

  markRun(id: string, nextHash: string | null): { changed: boolean; isFirstRun: boolean } {
    const existing = this.get(id);
    if (!existing) return { changed: false, isFirstRun: false };
    const isFirstRun = existing.lastHash === null;
    const changed = nextHash !== null && existing.lastHash !== nextHash;
    const now = Date.now();
    this.sql.exec(
      `UPDATE tock_routines SET last_hash = ?, last_run_at = ?, updated_at = ? WHERE id = ?`,
      nextHash,
      now,
      now,
      id,
    );
    return { changed, isFirstRun };
  }

  hasActiveRun(routineId: string, now = Date.now()): boolean {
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

  startRun(routineId: string): string {
    const id = crypto.randomUUID();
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
      const cutoff = this.sql
        .exec<{ started_at: number }>(
          `SELECT started_at FROM tock_routine_runs WHERE routine_id = ? ORDER BY started_at DESC LIMIT 1 OFFSET 40`,
          routineId,
        )
        .toArray()[0];
      if (cutoff !== undefined) {
        this.sql.exec(
          `DELETE FROM tock_routine_runs WHERE routine_id = ? AND started_at <= ?`,
          routineId,
          cutoff.started_at,
        );
      }
    }
    return id;
  }

  attachOperation(runId: string, sessionId: string, operationId: string): void {
    this.sql.exec(
      `UPDATE tock_routine_runs
       SET session_id = ?, operation_id = ?, changed = 1, woke_model = 1
       WHERE id = ?`,
      sessionId,
      operationId,
      runId,
    );
  }

  settleBySession(
    sessionId: string,
    outcome: { status: "done" | "failed"; error?: string | null; summary?: string | null },
  ): RoutineRunRecord | null {
    const row = this.sql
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
       WHERE id = ?`,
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
      schedule: String(r.schedule),
      scheduleType:
        r.schedule_type === "interval"
          ? "interval"
          : r.schedule_type === "delayed"
            ? "delayed"
            : r.schedule_type === "daily"
              ? "daily"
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

export async function sha256Hex(input: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
