import { CLOCK_TIME_RE } from "@kiko/protocol";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export interface FollowupWhenInput {
  readonly delaySeconds?: number;
  readonly runAt?: string;
}

/** A schedule, time or timezone that cannot be evaluated. The message is the reason code, with the offending value. */
export class ScheduleInvalid extends Schema.TaggedError<ScheduleInvalid>()("ScheduleInvalid", {
  reason: Schema.Literals([
    "invalid_timezone",
    "invalid_wall_clock",
    "invalid_daily_time",
    "invalid_cron",
    "invalid_rrule",
    "followup_schedule_required",
    "followup_schedule_ambiguous",
    "invalid_followup_delay",
    "invalid_followup_run_at",
    "followup_run_at_in_past",
  ]),
  value: Schema.optional(Schema.String),
}) {
  override get message(): string {
    return this.value === undefined ? this.reason : `${this.reason}:${this.value}`;
  }
}

const isScheduleInvalid = Schema.is(ScheduleInvalid);

const refail = (cause: unknown): Effect.Effect<never, ScheduleInvalid> =>
  isScheduleInvalid(cause) ? Effect.fail(cause) : Effect.die(cause);

/** Runs a schedule computation: its ScheduleInvalid is a typed failure, anything else it throws is a defect. */
export const evaluateSchedule = <A>(compute: () => A): Effect.Effect<A, ScheduleInvalid> =>
  Effect.suspend(() => {
    try {
      return Effect.succeed(compute());
    } catch (cause) {
      return refail(cause);
    }
  });

/** The next RRULE occurrence as an effect; rrule loads on first use. */
export const nextRrule = (
  rrule: string,
  timezone: string,
  now: Date,
): Effect.Effect<Date | null, ScheduleInvalid> =>
  Effect.promise(() =>
    nextRruleOccurrence(rrule, timezone, now).then(
      (next): Effect.Effect<Date | null, ScheduleInvalid> => Effect.succeed(next),
      refail,
    ),
  ).pipe(Effect.flatten);

export const DTSTART_LINE_RE = /^\s*DTSTART(?:;([^:\r\n]+))?:([^\r\n]+)/im;
const WALL_CLOCK_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;
const EXPLICIT_OFFSET_RE = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

function zoneOf(timezone: string): DateTime.TimeZone {
  const zone = DateTime.zoneFromString(timezone);
  if (Option.isNone(zone)) throw new ScheduleInvalid({ reason: "invalid_timezone", value: timezone });
  return zone.value;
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
    throw new ScheduleInvalid({ reason: "invalid_timezone", value: timezone });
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

/** The schedule as stored: an RRULE without DTSTART is anchored at `at` so later reschedules keep its phase. */
export function anchorRrule(rrule: string, at: Date, timezone: string): string {
  if (DTSTART_LINE_RE.test(rrule)) return rrule;
  const rruleLine = /^\s*RRULE:/im.test(rrule) ? rrule : `RRULE:${rrule}`;
  return `${formatDtstart(at, timezone)}\n${rruleLine}`;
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
    throw new ScheduleInvalid({
      reason: "invalid_wall_clock",
      value: `${parts.year}-${parts.month}-${parts.day}`,
    });
  }
  return DateTime.toEpochMillis(zoned.value);
}

export function nextLocalOccurrence(hhmm: string, timezone: string, now = new Date()): Date {
  const m = CLOCK_TIME_RE.exec(hhmm.trim());
  if (!m) {
    throw new ScheduleInvalid({ reason: "invalid_daily_time", value: hhmm });
  }
  const zone = zoneOf(timezone);
  const targetH = Number(m[1]);
  const targetM = Number(m[2]);
  const parsed = Cron.parse(`${targetM} ${targetH} * * *`, zone);
  if (Result.isFailure(parsed)) {
    throw new ScheduleInvalid({ reason: "invalid_daily_time", value: hhmm });
  }
  return Cron.next(parsed.success, now);
}

export function nextCronOccurrence(expr: string, timezone: string, now = new Date()): Date {
  const trimmed = expr.trim();
  if (!trimmed) {
    throw new ScheduleInvalid({ reason: "invalid_cron", value: expr });
  }
  const zone = zoneOf(timezone);
  const parsed = Cron.parse(trimmed, zone);
  if (Result.isFailure(parsed)) {
    throw new ScheduleInvalid({ reason: "invalid_cron", value: expr });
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
    throw new ScheduleInvalid({ reason: "invalid_rrule", value: "empty" });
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
    if (isScheduleInvalid(err)) throw err;
    const detail = err instanceof Error ? err.message : String(err);
    throw new ScheduleInvalid({ reason: "invalid_rrule", value: detail });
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
    throw new ScheduleInvalid({ reason: "followup_schedule_required" });
  }
  if (hasRunAt && hasDelay) {
    throw new ScheduleInvalid({ reason: "followup_schedule_ambiguous" });
  }
  if (hasDelay) {
    const secs = input.delaySeconds!;
    if (!Number.isFinite(secs) || secs <= 0) {
      throw new ScheduleInvalid({ reason: "invalid_followup_delay", value: String(secs) });
    }
    return Math.max(5, Math.min(86_400, Math.floor(secs)));
  }

  const invalidRunAt = () => new ScheduleInvalid({ reason: "invalid_followup_run_at", value: rawRunAt });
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
        throw invalidRunAt();
      }
    }
    target = new Date(normalized);
    if (Number.isNaN(target.getTime())) {
      throw invalidRunAt();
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
      throw invalidRunAt();
    }
    target = new Date(
      wallClockToUtcMs({ year, month, day, hour, minute, second, ms }, timezone),
    );
  } else if (CLOCK_TIME_RE.test(rawRunAt)) {
    target = nextLocalOccurrence(rawRunAt, timezone, now);
  } else {
    throw invalidRunAt();
  }

  if (target.getTime() <= now.getTime()) {
    throw new ScheduleInvalid({ reason: "followup_run_at_in_past", value: rawRunAt });
  }
  return target;
}

function parseMinutes(hhmm: string): number | null {
  const m = CLOCK_TIME_RE.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function getLocalMinutes(now: Date, timezone: string): number {
  const zoned = DateTime.makeZoned(now, { timeZone: timezone });
  if (Option.isSome(zoned)) {
    const parts = DateTime.toParts(zoned.value);
    return parts.hour * 60 + parts.minute;
  }
  return now.getUTCHours() * 60 + now.getUTCMinutes();
}

export function isWithinQuietHours(
  now: Date,
  timezone: string,
  startHHMM: string | null,
  endHHMM: string | null,
): boolean {
  if (!startHHMM || !endHHMM) return false;
  zoneOf(timezone);
  const start = parseMinutes(startHHMM);
  const end = parseMinutes(endHHMM);
  if (start === null || end === null || start === end) return false;
  const cur = getLocalMinutes(now, timezone);
  if (start < end) {
    return cur >= start && cur < end;
  }
  return cur >= start || cur < end;
}
