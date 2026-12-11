import { ROUTINE_TRIGGER_KINDS, type RoutineTriggerKind } from "@kiko/protocol";
import * as Schema from "effect/Schema";
import type { OwnerSettings, RoutineRecord } from "../types.js";

const TRIAGE_SESSION_PREFIX = "triage:";
export const HEARTBEAT_ROUTINE_ID = "builtin:heartbeat";
export const HEARTBEAT_TRIAGE_SESSION = `${TRIAGE_SESSION_PREFIX}heartbeat`;
export const MORNING_BRIEF_ROUTINE_ID = "builtin:morning_brief";
/** A run still `running` after this long is expired, so it cannot block its routine forever. */
export const ROUTINE_OVERLAP_TIMEOUT_MS = 10 * 60_000;
export const ROUTINE_RETRY_DELAY_S = 120;

export type RoutineRunStatus = "running" | "done" | "skipped" | "failed";

export interface RoutineRunRecord {
  readonly id: string;
  readonly routineId: string;
  readonly status: RoutineRunStatus;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly changed: boolean;
  readonly wokeModel: boolean;
  readonly error: string | null;
  readonly summary: string | null;
  readonly sessionId: string | null;
  readonly operationId: string | null;
}

export interface RoutineRunStats {
  readonly runCount: number;
  readonly lastRunStatus: RoutineRunStatus | null;
  readonly lastRunError: string | null;
  readonly hasActiveRun: boolean;
}

export const EMPTY_RUN_STATS: RoutineRunStats = {
  runCount: 0,
  lastRunStatus: null,
  lastRunError: null,
  hasActiveRun: false,
};

export interface RoutineRunOutcome {
  readonly status: "done" | "skipped" | "failed";
  readonly changed?: boolean;
  readonly wokeModel?: boolean;
  readonly error?: string | null;
  readonly summary?: string | null;
}

/** What one execution did: whether it ran, skipped an unchanged watch, or woke the model. */
export interface RoutineExecution {
  readonly ran: boolean;
  readonly skippedUnchanged: boolean;
  readonly wokeModel: boolean;
  readonly runId?: string;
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

export class RoutineInvalid extends Schema.TaggedError<RoutineInvalid>()("RoutineInvalid", {
  reason: Schema.Literals(["name_required", "prompt_required", "interval", "delayed", "daily", "cron"]),
  schedule: Schema.String,
}) {
  override get message(): string {
    switch (this.reason) {
      case "name_required":
        return "Routine name is required";
      case "prompt_required":
        return "Routine prompt is required";
      case "interval":
      case "delayed":
        return `Invalid ${this.reason} schedule "${this.schedule}": expected a positive finite number of seconds`;
      case "daily":
        return `Invalid daily schedule "${this.schedule}": expected HH:MM (00:00-23:59)`;
      case "cron":
        return `Invalid cron schedule "${this.schedule}"`;
    }
  }
}

function parseTriggerKind(value: unknown): RoutineTriggerKind | null {
  if (typeof value !== "string") return null;
  return ROUTINE_TRIGGER_KINDS.find((kind) => kind === value) ?? null;
}

export function deriveTriggerKind(
  routine: Pick<RoutineRecord, "id" | "watchKind" | "triggerKind">,
): RoutineTriggerKind {
  if (routine.triggerKind) return routine.triggerKind;
  if (routine.watchKind) return "event";
  if (routine.id.startsWith("builtin:")) return "builtin";
  return "schedule";
}

export function toRoutineInput(routine: RoutineRecord): RoutineInput {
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
  };
}

/** The two built-in routines, as the owner's proactivity settings define them. */
export function builtinRoutines(settings: OwnerSettings): { heartbeat: RoutineInput; morningBrief: RoutineInput } {
  return {
    heartbeat: {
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
    morningBrief: {
      id: MORNING_BRIEF_ROUTINE_ID,
      name: "Morning Brief",
      triggerKind: "builtin",
      schedule: settings.morningBriefTime ?? "08:00",
      scheduleType: "daily",
      prompt:
        "Compile a concise morning brief: include overnight queued notifications, review active tasks and deadlines, check connected read-only MCP workspace tools if available, prepare first steps or drafts via task_write (action: \"propose\"), publish the brief as a deliverable with sources via codemode (kiko.publishDeliverable), and send one clean summary via notify_owner with urgency 'normal'.",
      checkScript: null,
      quietIfUnchanged: false,
      enabled: settings.proactiveHeartbeat && Boolean(settings.morningBriefTime),
    },
  };
}

/** True when a stored built-in already matches its definition and needs no re-upsert. */
export function builtinUnchanged(current: RoutineRecord, input: RoutineInput): boolean {
  return (
    current.name === input.name &&
    current.schedule === input.schedule &&
    current.scheduleType === input.scheduleType &&
    current.prompt === input.prompt &&
    current.checkScript === input.checkScript &&
    current.quietIfUnchanged === input.quietIfUnchanged &&
    current.enabled === input.enabled &&
    (!input.enabled || Boolean(current.schedulerJobId))
  );
}

export const ROUTINE_COLUMNS =
  "id, name, description, trigger_kind, schedule, schedule_type, prompt, check_script, quiet_if_unchanged, last_hash, enabled, scheduler_job_id, last_run_at, updated_at, channel_id, watch_kind, watch_target, auto_delete_on_match, surface_id";

export function mapRoutineRow(r: Record<string, SqlStorageValue>): RoutineRecord {
  const wk = r.watch_kind;
  const st = r.schedule_type;
  return {
    id: String(r.id),
    name: String(r.name),
    description: r.description === null || r.description === undefined ? null : String(r.description) || null,
    triggerKind: parseTriggerKind(r.trigger_kind),
    schedule: String(r.schedule),
    scheduleType: st === "interval" || st === "delayed" || st === "daily" || st === "rrule" ? st : "cron",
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
