import { CLOCK_TIME_RE } from "@kiko/protocol";
import { ROOT_SESSION } from "agents/harness/pi";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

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

export interface FollowupSchedulerLike {
  set(
    when: Date | string | number,
    callback: "runFollowup",
    payload: { sessionId: string; note: string },
  ): Promise<{ id: string }>;
  list(): Promise<Array<{ id: string; callback: string; payload: unknown; time: number; type: string }>>;
  get(id: string): Promise<{ callback: string } | undefined>;
  cancel(id: string): Promise<boolean>;
}

export const DTSTART_LINE_RE = /^\s*DTSTART(?:;([^:\r\n]+))?:([^\r\n]+)/im;
const WALL_CLOCK_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;
const EXPLICIT_OFFSET_RE = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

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

export function formatDtstart(date: Date, timezone: string): string {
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

export function nextCronOccurrence(expr: string, timezone: string, now = new Date()): Date {
  const trimmed = expr.trim();
  if (!trimmed) {
    throw new Error(`invalid_cron:${expr}`);
  }
  const zone = DateTime.zoneFromString(timezone);
  if (Option.isNone(zone)) {
    throw new RangeError(`invalid_timezone:${timezone}`);
  }
  const parsed = Cron.parse(trimmed, zone.value);
  if (Result.isFailure(parsed)) {
    throw new Error(`invalid_cron:${expr}`);
  }
  return Cron.next(parsed.success, now);
}

export async function nextRruleOccurrence(
  rruleStr: string,
  timezone: string,
  now = new Date(),
): Promise<Date | null> {
  const trimmed = rruleStr.trim();
  if (!trimmed) {
    throw new Error("invalid_rrule:empty");
  }
  const { RRule, RRuleSet, rrulestr } = await import("rrule");
  const dtstartMatch = DTSTART_LINE_RE.exec(trimmed);
  const withTzid = (parsed: ReturnType<typeof rrulestr>) => {
    if (timezone.toUpperCase() === "UTC") return parsed;
    if (parsed instanceof RRuleSet) {
      const set = new RRuleSet();
      for (const sub of parsed._rrule) {
        set.rrule(sub.origOptions.tzid ? sub : new RRule({ ...sub.origOptions, tzid: timezone }));
      }
      for (const sub of parsed._exrule) {
        set.exrule(sub.origOptions.tzid ? sub : new RRule({ ...sub.origOptions, tzid: timezone }));
      }
      for (const d of parsed._rdate) set.rdate(d);
      for (const d of parsed._exdate) set.exdate(d);
      return set;
    }
    return parsed instanceof RRule && !parsed.origOptions.tzid
      ? new RRule({ ...parsed.origOptions, tzid: timezone })
      : parsed;
  };
  let rule;
  try {
    if (dtstartMatch) {
      const parsed = rrulestr(trimmed);
      const hasTzid = Boolean(dtstartMatch[1] && /TZID=/i.test(dtstartMatch[1]));
      const hasUtcZ = dtstartMatch[2]!.trim().toUpperCase().endsWith("Z");
      rule = !hasTzid && !hasUtcZ ? withTzid(parsed) : parsed;
    } else {
      const dtstart = localFloatingDate(now, timezone);
      const parsed = rrulestr(trimmed, { dtstart });
      rule = withTzid(parsed);
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`invalid_rrule:${detail}`);
  }
  return rule.after(now, false);
}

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
    // Validate calendar components: Date parsing silently rolls 2026-02-30 over to March.
    const isoParts = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(?:[zZ]|[+-]\d{2}:?\d{2})$/.exec(normalized);
    if (isoParts) {
      const y = Number(isoParts[1]);
      const mo = Number(isoParts[2]);
      const d = Number(isoParts[3]);
      const hh = Number(isoParts[4]);
      const mm = Number(isoParts[5]);
      const ss = isoParts[6] ? Number(isoParts[6]) : 0;
      const check = new Date(Date.UTC(y, mo - 1, d));
      if (
        mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59 ||
        check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d
      ) {
        throw new Error(`invalid_followup_run_at:${rawRunAt}`);
      }
    }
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

function isFollowupPayload(payload: unknown): payload is { readonly sessionId: string; readonly note: string } {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "sessionId" in payload &&
    "note" in payload &&
    typeof payload.sessionId === "string" &&
    typeof payload.note === "string"
  );
}

export async function scheduleFollowup(
  scheduler: FollowupSchedulerLike,
  timezone: string,
  when: FollowupWhenInput,
  note: string,
  sessionId = ROOT_SESSION,
): Promise<string> {
  const resolved = resolveFollowupWhen(when, timezone);
  const job = await scheduler.set(resolved, "runFollowup", { sessionId, note });
  return job.id;
}

export async function listFollowups(
  scheduler: FollowupSchedulerLike,
  sessionId?: string,
): Promise<FollowupRecord[]> {
  const out: FollowupRecord[] = [];
  for (const s of await scheduler.list()) {
    if (s.callback !== "runFollowup" || !isFollowupPayload(s.payload)) continue;
    if (sessionId && s.payload.sessionId !== sessionId) continue;
    out.push({
      id: s.id,
      sessionId: s.payload.sessionId,
      note: s.payload.note,
      runAt: s.time * 1000,
      type: s.type === "delayed" ? "delayed" : "scheduled",
    });
  }
  return out.sort((a, b) => a.runAt - b.runAt);
}

export async function cancelFollowup(
  scheduler: FollowupSchedulerLike,
  scheduleId: string,
): Promise<boolean> {
  const existing = await scheduler.get(scheduleId);
  return existing?.callback === "runFollowup" ? scheduler.cancel(scheduleId) : false;
}
