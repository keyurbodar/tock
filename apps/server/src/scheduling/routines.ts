import { CLOCK_TIME_RE } from "@tock/protocol";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { pruneByCutoff } from "../lib/sql.js";
import { clipOneLine } from "../lib/text.js";
import type { EmailThreadRecord } from "../channels/email.js";
import type { TaskRecord } from "../duet/tasks.js";
import type { OwnerSettings, QueuedNotificationRecord, RoutineRecord } from "../types.js";
import type { WebhookErrorRecord } from "../webhooks/store.js";

export { sha256Hex } from "../lib/crypto.js";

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
  second: number;
} {
  const zoned = DateTime.makeZoned(date, { timeZone: timezone });
  if (Option.isNone(zoned)) {
    throw new RangeError(`invalid_timezone:${timezone}`);
  }
  const p = DateTime.toParts(zoned.value);
  return {
    year: p.year,
    month: p.month,
    day: p.day,
    hour: p.hour,
    minute: p.minute,
    second: p.second,
  };
}

function localFloatingDate(date: Date, timezone: string): Date {
  const p = localPartsInZone(date, timezone);
  return new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second));
}

function formatDtstart(date: Date, timezone: string): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  if (timezone.toUpperCase() === "UTC") {
    return `DTSTART:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  }
  const p = localPartsInZone(date, timezone);
  return `DTSTART;TZID=${timezone}:${p.year}${pad(p.month)}${pad(p.day)}T${pad(p.hour)}${pad(p.minute)}${pad(p.second)}`;
}

function wallClockToUtcMs(
  parts: {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second?: number;
    ms?: number;
  },
  timezone: string,
): number {
  const zoned = DateTime.makeZoned(
    {
      year: parts.year,
      month: parts.month,
      day: parts.day,
      hour: parts.hour,
      minute: parts.minute,
      second: parts.second ?? 0,
      millisecond: parts.ms ?? 0,
    },
    { timeZone: timezone, adjustForTimeZone: true },
  );
  if (Option.isNone(zoned)) {
    throw new Error(`invalid_wall_clock:${parts.year}-${parts.month}-${parts.day}`);
  }
  return DateTime.toEpochMillis(zoned.value);
}

export function nextLocalOccurrence(hhmm: string, timezone: string, now = new Date()): Date {
  const m = CLOCK_TIME_RE.exec(hhmm.trim());
  if (!m) {
    throw new Error(`invalid_daily_time:${hhmm}`);
  }
  const zone = DateTime.zoneFromString(timezone);
  if (Option.isNone(zone)) {
    throw new RangeError(`invalid_timezone:${timezone}`);
  }
  const targetH = Number(m[1]);
  const targetM = Number(m[2]);
  const parsed = Cron.parse(`${targetM} ${targetH} * * *`, zone.value);
  if (Result.isFailure(parsed)) {
    throw new Error(`invalid_daily_time:${hhmm}`);
  }
  return Cron.next(parsed.success, now);
}

const DTSTART_LINE_RE = /^\s*DTSTART(?:;([^:\r\n]+))?:([^\r\n]+)/im;

export async function nextRruleOccurrence(
  rruleStr: string,
  timezone: string,
  now = new Date(),
): Promise<Date | null> {
  const trimmed = rruleStr.trim();
  if (!trimmed) {
    throw new Error("invalid_rrule:empty");
  }
  const { RRule, rrulestr } = await import("rrule");
  const dtstartMatch = DTSTART_LINE_RE.exec(trimmed);
  let rule;
  try {
    if (dtstartMatch) {
      const parsed = rrulestr(trimmed);
      const hasTzid = Boolean(dtstartMatch[1] && /TZID=/i.test(dtstartMatch[1]));
      const hasUtcZ = dtstartMatch[2]!.trim().toUpperCase().endsWith("Z");
      rule =
        !hasTzid && !hasUtcZ && timezone.toUpperCase() !== "UTC" && parsed instanceof RRule
          ? new RRule({ ...parsed.origOptions, tzid: timezone })
          : parsed;
    } else {
      const dtstart = localFloatingDate(now, timezone);
      const parsed = rrulestr(trimmed, { dtstart });
      rule =
        parsed instanceof RRule && !parsed.origOptions.tzid
          ? new RRule({ ...parsed.origOptions, tzid: timezone })
          : parsed;
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`invalid_rrule:${detail}`);
  }
  return rule.after(now, false);
}

export interface FollowupWhenInput {
  readonly delaySeconds?: number;
  readonly runAt?: string;
}

export interface FollowupRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly note: string;
  readonly runAt: number;
  readonly type: "scheduled" | "delayed";
}

const WALL_CLOCK_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;
const EXPLICIT_OFFSET_RE = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

export function resolveFollowupWhen(
  input: FollowupWhenInput,
  timezone: string,
  now = new Date(),
): Date | number {
  const rawRunAt = input.runAt?.trim() ?? "";
  const hasRunAt = rawRunAt.length > 0;
  const hasDelay = input.delaySeconds !== undefined;

  if (!hasRunAt && !hasDelay) {
    throw new Error("followup_schedule_required");
  }
  if (hasRunAt && hasDelay) {
    throw new Error("followup_schedule_ambiguous");
  }
  if (hasDelay) {
    const secs = input.delaySeconds!;
    if (!Number.isFinite(secs) || secs <= 0) {
      throw new Error(`invalid_followup_delay:${secs}`);
    }
    return Math.max(5, Math.min(86_400, Math.floor(secs)));
  }

  let target: Date;
  if (EXPLICIT_OFFSET_RE.test(rawRunAt)) {
    const normalized = rawRunAt.includes(" ") ? rawRunAt.replace(" ", "T") : rawRunAt;
    target = new Date(normalized);
    if (Number.isNaN(target.getTime())) {
      throw new Error(`invalid_followup_run_at:${rawRunAt}`);
    }
  } else if (WALL_CLOCK_RE.test(rawRunAt)) {
    const m = WALL_CLOCK_RE.exec(rawRunAt)!;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    const second = m[6] ? Number(m[6]) : 0;
    const ms = m[7] ? Number(m[7].padEnd(3, "0")) : 0;
    const calendarCheck = new Date(Date.UTC(year, month - 1, day));
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hour > 23 ||
      minute > 59 ||
      second > 59 ||
      calendarCheck.getUTCFullYear() !== year ||
      calendarCheck.getUTCMonth() !== month - 1 ||
      calendarCheck.getUTCDate() !== day
    ) {
      throw new Error(`invalid_followup_run_at:${rawRunAt}`);
    }
    target = new Date(
      wallClockToUtcMs({ year, month, day, hour, minute, second, ms }, timezone),
    );
  } else if (CLOCK_TIME_RE.test(rawRunAt)) {
    target = nextLocalOccurrence(rawRunAt, timezone, now);
  } else {
    throw new Error(`invalid_followup_run_at:${rawRunAt}`);
  }

  if (target.getTime() <= now.getTime()) {
    throw new Error(`followup_run_at_in_past:${rawRunAt}`);
  }
  return target;
}

export interface MorningBriefSnapshotInput {
  readonly queuedNotifications: readonly Pick<QueuedNotificationRecord, "title" | "body" | "urgency">[];
  readonly dueTasks: readonly Pick<TaskRecord, "id" | "title" | "status" | "dueAt">[];
  readonly recentEmails: readonly Pick<EmailThreadRecord, "fromAddr" | "subject" | "receivedAt">[];
  readonly webhookErrors: readonly Pick<WebhookErrorRecord, "hookId" | "error" | "createdAt">[];
}

export interface MorningBriefSnapshot {
  readonly isEmpty: boolean;
  readonly counts: {
    readonly queuedNotifications: number;
    readonly dueTasks: number;
    readonly recentEmails: number;
    readonly webhookErrors: number;
  };
  readonly text: string;
}

const BRIEF_BUCKET_LIMIT = 10;

function formatBriefBucket<T>(
  heading: string,
  items: readonly T[],
  formatItem: (item: T) => string,
): string | null {
  if (items.length === 0) return null;
  const shown = items.slice(0, BRIEF_BUCKET_LIMIT).map(formatItem);
  if (items.length > BRIEF_BUCKET_LIMIT) {
    shown.push(`- ...and ${items.length - BRIEF_BUCKET_LIMIT} more`);
  }
  return `${heading} (${items.length}):\n${shown.join("\n")}`;
}

export function assembleMorningBriefSnapshot(
  input: MorningBriefSnapshotInput,
): MorningBriefSnapshot {
  const counts = {
    queuedNotifications: input.queuedNotifications.length,
    dueTasks: input.dueTasks.length,
    recentEmails: input.recentEmails.length,
    webhookErrors: input.webhookErrors.length,
  };
  const isEmpty =
    counts.queuedNotifications === 0 &&
    counts.dueTasks === 0 &&
    counts.recentEmails === 0 &&
    counts.webhookErrors === 0;
  if (isEmpty) {
    return { isEmpty: true, counts, text: "" };
  }

  const sections = [
    formatBriefBucket(
      "Overnight queued notifications",
      input.queuedNotifications,
      (n) => `- [${n.urgency}] ${clipOneLine(n.title, 80)}: ${clipOneLine(n.body, 160)}`,
    ),
    formatBriefBucket("Due tasks", input.dueTasks, (t) => {
      const due = t.dueAt !== null ? ` (due ${new Date(t.dueAt).toISOString()})` : "";
      return `- [${t.status}] ${clipOneLine(t.title, 120)}${due}`;
    }),
    formatBriefBucket(
      "Recent emails",
      input.recentEmails,
      (e) => `- ${clipOneLine(e.fromAddr, 80)}: ${clipOneLine(e.subject, 120)}`,
    ),
    formatBriefBucket(
      "Webhook errors",
      input.webhookErrors,
      (w) => `- [${w.hookId}] ${clipOneLine(w.error, 160)}`,
    ),
  ].filter((section): section is string => section !== null);

  return {
    isEmpty: false,
    counts,
    text: `Morning brief snapshot:\n${sections.join("\n\n")}`,
  };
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

  async upsert(input: RoutineInput, timezone = "UTC", now = new Date()): Promise<RoutineRecord> {
    const id = input.id || crypto.randomUUID();
    const existing = this.get(id);

    let schedulerJobId: string | null = null;
    let enabled = input.enabled;
    let schedule = input.schedule;
    if (enabled) {
      switch (input.scheduleType) {
        case "interval": {
          const secs = Math.max(10, Number(input.schedule));
          const job = await this.scheduler.every(secs, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
          break;
        }
        case "delayed": {
          const secs = Math.max(1, Number(input.schedule));
          const job = await this.scheduler.set(secs, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
          break;
        }
        case "daily": {
          const when = nextLocalOccurrence(input.schedule, timezone, now);
          const job = await this.scheduler.set(when, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
          break;
        }
        case "rrule": {
          const when = await nextRruleOccurrence(input.schedule, timezone, now);
          if (!when) {
            enabled = false;
            break;
          }
          const trimmed = input.schedule.trim();
          if (!DTSTART_LINE_RE.test(trimmed) && /\bCOUNT=\d+/i.test(trimmed)) {
            const rruleLine = /^\s*RRULE:/im.test(trimmed) ? trimmed : `RRULE:${trimmed}`;
            schedule = `${formatDtstart(when, timezone)}\n${rruleLine}`;
          }
          const job = await this.scheduler.set(when, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
          break;
        }
        case "cron": {
          const job = await this.scheduler.set(input.schedule, "runRoutine", { routineId: id });
          schedulerJobId = job.id;
          break;
        }
        default: {
          const _exhaustive: never = input.scheduleType;
          throw new Error(`unsupported_schedule_type:${String(_exhaustive)}`);
        }
      }
    }

    if (existing?.schedulerJobId && existing.schedulerJobId !== schedulerJobId) {
      await this.scheduler.cancel(existing.schedulerJobId);
    }

    const updatedAt = Date.now();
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
      schedule,
      input.scheduleType,
      input.prompt,
      input.checkScript ?? null,
      input.quietIfUnchanged ? 1 : 0,
      existing?.lastHash ?? null,
      enabled ? 1 : 0,
      schedulerJobId,
      existing?.lastRunAt ?? null,
      updatedAt,
      input.channelId ?? null,
      input.watchKind ?? null,
      input.watchTarget ?? null,
      input.autoDeleteOnMatch ? 1 : 0,
      input.surfaceId ?? null,
    );

    return this.get(id)!;
  }

  async reschedule(
    id: string,
    timezone: string,
    now = new Date(),
  ): Promise<RoutineRecord | undefined> {
    const routine = this.get(id);
    if (!routine || !routine.enabled) return routine;
    if (routine.scheduleType !== "daily" && routine.scheduleType !== "rrule") return routine;
    const next =
      routine.scheduleType === "daily"
        ? nextLocalOccurrence(routine.schedule, timezone, now)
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
      return this.get(id);
    }
    const job = await this.scheduler.set(next, "runRoutine", { routineId: routine.id });
    if (routine.schedulerJobId && routine.schedulerJobId !== job.id) {
      await this.scheduler.cancel(routine.schedulerJobId);
    }
    this.sql.exec(
      `UPDATE tock_routines SET scheduler_job_id = ?, updated_at = ? WHERE id = ?`,
      job.id,
      Date.now(),
      id,
    );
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
    const heartbeat = await sync({
      id: HEARTBEAT_ROUTINE_ID,
      name: "Ambient Heartbeat",
      schedule: "0 */3 * * *",
      scheduleType: "cron",
      prompt:
        'Proactive triage check (Notice -> Decide -> Prepare -> Propose): inspect active tasks, memory, recent inbound emails, and connected read-only MCP tools. Check tock.wasReported via codemode before flagging anything. If nothing genuinely needs attention, stay silent. Otherwise prepare first steps (drafts, /workspace notes, or deliverables via codemode tock.publishDeliverable with sources), propose actionable work via task_write (action: "propose"), record via codemode tock.markReported, and notify_owner only when warranted.',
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
          'Compile a concise morning brief: include overnight queued notifications, review active tasks and deadlines, check connected read-only MCP workspace tools if available, prepare first steps or drafts via task_write (action: "propose"), publish the brief as a deliverable with sources via codemode (tock.publishDeliverable), and send one clean summary via notify_owner with urgency \'normal\'.',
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
       WHERE id = ?`,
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
