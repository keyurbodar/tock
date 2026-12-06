import type { OwnerSettings, RoutineRecord } from "../types.js";

export const HEARTBEAT_ROUTINE_ID = "builtin:heartbeat";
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
> & {
  id?: string;
  channelId?: string | null;
  watchKind?: "script" | "url" | "mcp" | null;
  watchTarget?: string | null;
  autoDeleteOnMatch?: boolean;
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

export function hhmmToUtcCron(hhmm: string, timezone: string, refDate = new Date()): string {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!m) return "0 8 * * *";
  const targetH = Number(m[1]);
  const targetM = Number(m[2]);
  let offsetMinutes = 0;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(refDate);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
    const localAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
    const refUtc = Date.UTC(
      refDate.getUTCFullYear(),
      refDate.getUTCMonth(),
      refDate.getUTCDate(),
      refDate.getUTCHours(),
      refDate.getUTCMinutes(),
    );
    offsetMinutes = Math.round((localAsUtc - refUtc) / 60_000);
  } catch {
    offsetMinutes = 0;
  }
  const totalUtcMinutes = (((targetH * 60 + targetM - offsetMinutes) % 1440) + 1440) % 1440;
  const utcH = Math.floor(totalUtcMinutes / 60);
  const utcM = totalUtcMinutes % 60;
  return `${utcM} ${utcH} * * *`;
}

const COLUMNS =
  "id, name, schedule, schedule_type, prompt, check_script, quiet_if_unchanged, last_hash, enabled, scheduler_job_id, last_run_at, updated_at, channel_id, watch_kind, watch_target, auto_delete_on_match";

export class RoutineStore {
  private readonly sql: SqlStorage;
  private readonly scheduler: RoutineSchedulerLike;
  private cache: Map<string, RoutineRecord> | null = null;

  constructor(sql: SqlStorage, scheduler: RoutineSchedulerLike) {
    this.sql = sql;
    this.scheduler = scheduler;
  }

  private ensureCache(): Map<string, RoutineRecord> {
    if (this.cache) return this.cache;
    const rows = this.sql
      .exec(`SELECT ${COLUMNS} FROM tock_routines ORDER BY name ASC`)
      .toArray();
    const map = new Map<string, RoutineRecord>();
    for (const r of rows) {
      const rec = this.mapRow(r);
      map.set(rec.id, rec);
    }
    this.cache = map;
    return map;
  }

  list(): RoutineRecord[] {
    return [...this.ensureCache().values()];
  }

  get(id: string): RoutineRecord | undefined {
    return this.ensureCache().get(id);
  }

  async upsert(input: RoutineInput): Promise<RoutineRecord> {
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
      `INSERT INTO tock_routines (id, name, schedule, schedule_type, prompt, check_script, quiet_if_unchanged, last_hash, enabled, scheduler_job_id, last_run_at, updated_at, channel_id, watch_kind, watch_target, auto_delete_on_match)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
         auto_delete_on_match = excluded.auto_delete_on_match`,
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
    );

    this.cache = null;
    return this.get(id)!;
  }

  async syncBuiltins(
    settings: OwnerSettings,
  ): Promise<{ heartbeat: RoutineRecord; morningBrief: RoutineRecord }> {
    const sync = async (input: RoutineInput): Promise<RoutineRecord> => {
      const current = input.id ? this.get(input.id) : undefined;
      if (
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
      return this.upsert(input);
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

    const briefCron = hhmmToUtcCron(settings.morningBriefTime ?? "08:00", settings.timezone);
    const morningBrief = await sync({
      id: MORNING_BRIEF_ROUTINE_ID,
      name: "Morning Brief",
      schedule: briefCron,
      scheduleType: "cron",
      prompt:
        "Compile a concise morning brief: include overnight queued notifications, review active tasks and deadlines, check connected read-only MCP workspace tools if available, prepare first steps or drafts via task_propose, publish the brief as a deliverable with sources, and send one clean summary via notify_owner with urgency 'normal'.",
      checkScript: null,
      quietIfUnchanged: false,
      enabled: settings.proactiveHeartbeat && Boolean(settings.morningBriefTime),
    });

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
    this.cache = null;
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
    existing.lastHash = nextHash;
    existing.lastRunAt = now;
    existing.updatedAt = now;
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
    this.sql.exec(
      `DELETE FROM tock_routine_runs WHERE routine_id = ? AND id NOT IN (
         SELECT id FROM tock_routine_runs WHERE routine_id = ? ORDER BY started_at DESC LIMIT 40
       )`,
      routineId,
      routineId,
    );
    return id;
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
    return rows.map((r) => {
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
      };
    });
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
    };
  }
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
