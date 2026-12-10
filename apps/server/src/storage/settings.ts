import { CLOCK_TIME_RE } from "@kiko/protocol";
import type { StoreChangeListener } from "../lib/sql.js";
import type { OwnerSettings } from "../types.js";

function normalizeHHMM(value: string | null | undefined, fallback: string | null): string | null {
  if (value === undefined) return fallback;
  if (value === null || value === "") return null;
  const trimmed = value.trim();
  if (!CLOCK_TIME_RE.test(trimmed)) {
    throw new Error(`invalid_time_format:${trimmed}`);
  }
  return trimmed;
}

export class SettingsStore {
  private readonly sql: SqlStorage;
  private cache: OwnerSettings | null = null;
  private onChange?: StoreChangeListener;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  get(): OwnerSettings {
    if (this.cache) return this.cache;
    const row = this.sql
      .exec(
        `SELECT max_subagents, model, background_model, timezone,
                proactive_heartbeat, quiet_hours_start, quiet_hours_end, morning_brief_time, memory_paused, updated_at
         FROM tock_settings WHERE id = 1`,
      )
      .one();
    this.cache = {
      maxSubagents: Math.max(1, Math.min(10, Number(row.max_subagents ?? 3))),
      model: row.model ? String(row.model) : null,
      backgroundModel: row.background_model ? String(row.background_model) : null,
      timezone: String(row.timezone ?? "UTC"),
      proactiveHeartbeat: Number(row.proactive_heartbeat ?? 0) === 1,
      quietHoursStart: row.quiet_hours_start ? String(row.quiet_hours_start) : null,
      quietHoursEnd: row.quiet_hours_end ? String(row.quiet_hours_end) : null,
      morningBriefTime: row.morning_brief_time ? String(row.morning_brief_time) : null,
      memoryPaused: Number(row.memory_paused ?? 0) === 1,
      updatedAt: Number(row.updated_at),
    };
    return this.cache;
  }

  update(patch: Partial<Omit<OwnerSettings, "updatedAt">>): OwnerSettings {
    if (patch.timezone !== undefined) {
      if (typeof patch.timezone !== "string") {
        throw new Error(`invalid_timezone:${String(patch.timezone)}`);
      }
      const timezone = patch.timezone.trim();
      try {
        // Throws RangeError for unknown/invalid IANA zone names.
        new Intl.DateTimeFormat("en-US", { timeZone: timezone });
      } catch {
        throw new Error(`invalid_timezone:${patch.timezone}`);
      }
      patch = { ...patch, timezone };
    }
    const cur = this.get();
    const next: OwnerSettings = {
      maxSubagents: Math.max(1, Math.min(10, Math.floor(patch.maxSubagents ?? cur.maxSubagents))),
      model: patch.model !== undefined ? patch.model : cur.model,
      backgroundModel:
        patch.backgroundModel !== undefined ? patch.backgroundModel : cur.backgroundModel,
      timezone: patch.timezone ?? cur.timezone,
      proactiveHeartbeat: patch.proactiveHeartbeat ?? cur.proactiveHeartbeat,
      quietHoursStart: normalizeHHMM(patch.quietHoursStart, cur.quietHoursStart),
      quietHoursEnd: normalizeHHMM(patch.quietHoursEnd, cur.quietHoursEnd),
      morningBriefTime: normalizeHHMM(patch.morningBriefTime, cur.morningBriefTime),
      memoryPaused: patch.memoryPaused ?? cur.memoryPaused,
      updatedAt: Date.now(),
    };
    this.sql.exec(
      `UPDATE tock_settings
       SET max_subagents = ?, model = ?, background_model = ?,
           timezone = ?, proactive_heartbeat = ?, quiet_hours_start = ?, quiet_hours_end = ?,
           morning_brief_time = ?, memory_paused = ?, updated_at = ?
       WHERE id = 1`,
      next.maxSubagents,
      next.model,
      next.backgroundModel,
      next.timezone,
      next.proactiveHeartbeat ? 1 : 0,
      next.quietHoursStart,
      next.quietHoursEnd,
      next.morningBriefTime,
      next.memoryPaused ? 1 : 0,
      next.updatedAt,
    );
    this.cache = next;
    this.onChange?.({ action: "upsert" });
    return next;
  }
}
