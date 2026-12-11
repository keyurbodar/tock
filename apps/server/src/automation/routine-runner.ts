import { ROOT_SESSION, type PiReceipt } from "agents/harness/pi";
import type { SurfaceDataPatch } from "@kiko/protocol/surface";
import { clipOneLine } from "../lib/text.js";
import type { EmailThreadRecord, EmailStore } from "../channels/email.js";
import type { Threads } from "../channels/Threads.js";
import type { DjsRuntime } from "../runtime/djs.js";
import type { TaskRecord, Tasks } from "../storage/Tasks.js";
import type { Mcp } from "../mcp/Mcp.js";
import type { Settings } from "../storage/Settings.js";
import type { DomainRuntime } from "../platform/DomainRuntime.js";
import type { Surfaces } from "../storage/Surfaces.js";
import type { WorkspaceStore } from "../files/workspace.js";
import type { Guards } from "../runtime/Guards.js";
import { sha256Hex } from "../lib/crypto.js";
import type { Push } from "./Push.js";
import { isWithinQuietHours } from "./schedule.js";
import {
  HEARTBEAT_ROUTINE_ID,
  HEARTBEAT_TRIAGE_SESSION,
  MORNING_BRIEF_ROUTINE_ID,
  ROUTINE_RETRY_DELAY_S,
  type RoutineStore,
} from "./routines.js";
import type { QueuedNotificationRecord, RoutineRecord, WakeSessionOptions } from "../types.js";
import type { WebhookErrorRecord, Webhooks } from "./Webhooks.js";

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

export interface RoutineRunnerDeps {
  readonly guards: Guards["Service"];
  readonly routines: RoutineStore;
  readonly domain: DomainRuntime;
  readonly settingsStore: Settings["Service"];
  readonly threads: Threads["Service"];
  readonly push: Push["Service"];
  readonly tasks: Tasks["Service"];
  readonly emails: EmailStore;
  readonly webhooks: Webhooks["Service"];
  readonly workspace: WorkspaceStore;
  readonly mcp: Mcp["Service"];
  readonly djs: DjsRuntime;
  readonly surfaces: Surfaces["Service"];
  readonly scheduler: {
    set(
      when: Date | string | number,
      callback: "retryRoutine",
      payload: { routineId: string },
    ): Promise<unknown>;
  };
  readonly announce: (event: string, payload: unknown) => void;
  readonly wakeSession: (opts: WakeSessionOptions) => Promise<PiReceipt & { readonly sessionId?: string }>;
}

function extractSurfacePatches(
  rawJson: string,
): { readonly patches: SurfaceDataPatch[]; readonly wake: boolean } | null {
  if (!rawJson.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const toPatches = (arr: unknown): SurfaceDataPatch[] | null => {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const out: SurfaceDataPatch[] = [];
    for (const item of arr) {
      if (
        item &&
        typeof item === "object" &&
        typeof (item as { path?: unknown }).path === "string" &&
        "value" in item
      ) {
        out.push({ path: (item as { path: string }).path, value: (item as { value: unknown }).value });
      }
    }
    return out.length > 0 ? out : null;
  };
  if (Array.isArray(parsed)) {
    const patches = toPatches(parsed);
    return patches ? { patches, wake: false } : null;
  }
  if (parsed && typeof parsed === "object") {
    const rec = parsed as { patches?: unknown; dataPatches?: unknown; wake?: unknown };
    const patches = toPatches(rec.patches ?? rec.dataPatches);
    if (patches) {
      return { patches, wake: rec.wake === true };
    }
  }
  return null;
}

const WATCH_URL_MAX_BYTES = 16_000;

/** Reads a watch response body with a hard byte cap (streaming when available). */
async function readWatchBodyCapped(res: Response): Promise<string> {
  const body = (res as { body?: ReadableStream<Uint8Array> | null }).body;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        text += decoder.decode(value.subarray(0, Math.max(0, WATCH_URL_MAX_BYTES - (total - value.byteLength))), {
          stream: true,
        });
        if (total >= WATCH_URL_MAX_BYTES) {
          await reader.cancel().catch(() => {});
          break;
        }
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    return text.slice(0, WATCH_URL_MAX_BYTES);
  }
  return (await res.text()).slice(0, WATCH_URL_MAX_BYTES);
}

async function collectWatchPayload(
  routine: RoutineRecord,
  deps: Pick<RoutineRunnerDeps, "workspace" | "mcp" | "djs" | "domain">,
): Promise<{ readonly checkPayload: string; readonly hashInput: string; readonly isWatch: boolean }> {
  const scriptSource =
    routine.watchKind === "script" && routine.watchTarget
      ? (deps.workspace.readScript(routine.watchTarget) ?? routine.checkScript)
      : routine.checkScript;

  if (routine.watchKind === "url") {
    if (!routine.watchTarget) throw new Error(`watch_target_missing:url:${routine.id}`);
    const res = await fetch(routine.watchTarget, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) throw new Error(`watch_url_http_${res.status}`);
    const checkPayload = (await readWatchBodyCapped(res)).slice(0, 16_000);
    return { checkPayload, hashInput: checkPayload, isWatch: true };
  }

  if (routine.watchKind === "mcp") {
    if (!routine.watchTarget) throw new Error(`watch_target_missing:mcp:${routine.id}`);
    let serverName = "";
    let toolName = "";
    let toolArgs: Record<string, unknown> = {};
    if (routine.watchTarget.trim().startsWith("{")) {
      const parsed = JSON.parse(routine.watchTarget) as {
        server?: unknown;
        tool?: unknown;
        args?: unknown;
      };
      serverName = typeof parsed.server === "string" ? parsed.server : "";
      toolName = typeof parsed.tool === "string" ? parsed.tool : "";
      toolArgs = parsed.args && typeof parsed.args === "object" ? (parsed.args as Record<string, unknown>) : {};
    } else {
      const [s, t] = routine.watchTarget.split(":", 2);
      serverName = s ?? "";
      toolName = t ?? "";
    }
    if (!serverName || !toolName) throw new Error(`invalid_watch_mcp:${routine.watchTarget}`);
    const res = await deps.domain.runPromise(deps.mcp.callTool(serverName, toolName, toolArgs));
    const checkPayload = typeof res === "string" ? res : JSON.stringify(res);
    return { checkPayload, hashInput: checkPayload, isWatch: true };
  }

  if (routine.watchKind === "script" && !scriptSource) {
    throw new Error(`watch_script_missing:${routine.watchTarget ?? routine.id}`);
  }
  if (routine.watchKind) {
    throw new Error(`watch_target_missing:${routine.watchKind}:${routine.id}`);
  }

  if (scriptSource) {
    const checkRes = await deps.djs.runCode(scriptSource, {}, { readOnly: true });
    if (!checkRes.ok) {
      throw new Error(checkRes.error ?? "check_script_failed");
    }
    const checkPayload = checkRes.valueJson ?? "";
    return { checkPayload, hashInput: checkPayload, isWatch: true };
  }

  return {
    checkPayload: "",
    hashInput: `${routine.id}:${routine.prompt}:${Math.floor(Date.now() / 60_000)}`,
    isWatch: false,
  };
}

export async function executeRoutine(
  deps: RoutineRunnerDeps,
  routineId: string,
  isRetry = false,
  opts?: { readonly manual?: boolean },
): Promise<{ ran: boolean; skippedUnchanged: boolean; wokeModel: boolean; runId?: string }> {
  deps.domain.runSync(deps.guards.resetSlice());
  const manual = opts?.manual === true;
  const routine = deps.routines.get(routineId);
  if (!routine || (!routine.enabled && !manual)) {
    return { ran: false, skippedUnchanged: false, wokeModel: false };
  }
  const cfg = deps.domain.runSync(deps.settingsStore.get());
  if (routine.enabled) {
    try {
      await deps.routines.reschedule(routine.id, cfg.timezone);
    } catch (err) {
      console.warn(`executeRoutine reschedule(${routine.id}) failed:`, err);
    }
  }
  if (deps.routines.hasActiveRun(routineId)) {
    return { ran: false, skippedUnchanged: false, wokeModel: false };
  }

  const announceSchedule = () =>
    deps.announce("domain.changed", {
      domain: "schedules",
      action: "refresh",
      id: routine.id,
      ...(routine.channelId ? { channelId: routine.channelId } : {}),
    });

  const runId = deps.routines.startRun(routineId);
  announceSchedule();
  if (
    routine.id === HEARTBEAT_ROUTINE_ID &&
    isWithinQuietHours(new Date(), cfg.timezone, cfg.quietHoursStart, cfg.quietHoursEnd)
  ) {
    deps.routines.finishRun(runId, {
      status: "skipped",
      changed: false,
      wokeModel: false,
      summary: "quiet_hours",
    });
    announceSchedule();
    return { ran: true, skippedUnchanged: false, wokeModel: false, runId };
  }

  const targetSession =
    routine.id === HEARTBEAT_ROUTINE_ID
      ? HEARTBEAT_TRIAGE_SESSION
      : ((routine.channelId ? deps.domain.runSync(deps.threads.session(routine.channelId)) : undefined) ?? ROOT_SESSION);

  try {
    let morningBriefSnapshot: MorningBriefSnapshot | null = null;
    if (routine.id === MORNING_BRIEF_ROUTINE_ID) {
      const now = Date.now();
      const lookbackStart = now - 24 * 60 * 60_000;
      const sinceMs = routine.lastRunAt ? Math.max(lookbackStart, routine.lastRunAt) : lookbackStart;
      const dueHorizon = now + 24 * 60 * 60_000;
      const queuedNotifications = deps.domain.runSync(deps.push.listQueued());
      const dueTasks = deps.domain.runSync(deps.tasks
        .list({ status: "active", limit: 50 }))
        .filter((t) => t.dueAt !== null && t.dueAt <= dueHorizon)
        .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
      const recentEmails = deps.emails.listRecent(sinceMs, 50);
      const webhookErrors = deps.domain
        .runSync(deps.webhooks.listErrors(undefined, 50))
        .filter((e) => e.createdAt >= sinceMs);
      morningBriefSnapshot = assembleMorningBriefSnapshot({
        queuedNotifications,
        dueTasks,
        recentEmails,
        webhookErrors,
      });
      if (morningBriefSnapshot.isEmpty) {
        deps.routines.finishRun(runId, {
          status: "done",
          changed: false,
          wokeModel: false,
          summary: "morning_brief_empty_skipped",
        });
        announceSchedule();
        return { ran: true, skippedUnchanged: false, wokeModel: false, runId };
      }
    }

    const { checkPayload, hashInput, isWatch } = await collectWatchPayload(routine, deps);
    const hash = await sha256Hex(hashInput);
    // Preview change state without persisting: markRun (and draining queued
    // notifications) happens ONLY after a surface patch or wake succeeds, so a
    // wake failure cannot lose the change or the notifications.
    const freshRoutine = deps.routines.get(routine.id) ?? routine;
    const isFirstRun = freshRoutine.lastHash === null;
    const changed = freshRoutine.lastHash !== hash;
    let markedRun = false;
    let drainedNotifications = false;
    const commitMarkRun = () => {
      if (!markedRun) {
        markedRun = true;
        deps.routines.markRun(routine.id, hash);
      }
    };
    const commitSuccess = () => {
      commitMarkRun();
      if (
        !drainedNotifications &&
        routine.id === MORNING_BRIEF_ROUTINE_ID &&
        morningBriefSnapshot &&
        morningBriefSnapshot.counts.queuedNotifications > 0
      ) {
        drainedNotifications = true;
        const queued = deps.domain.runSync(deps.push.drainQueued());
        if (queued.length > 0) {
          deps.announce("notification.digest", { count: queued.length, items: queued, ts: Date.now() });
        }
      }
    };
    if (!manual && routine.quietIfUnchanged && (!changed || (isWatch && isFirstRun))) {
      commitMarkRun();
      deps.routines.finishRun(runId, { status: "skipped", changed: false, wokeModel: false });
      announceSchedule();
      return { ran: true, skippedUnchanged: true, wokeModel: false, runId };
    }

    if (routine.surfaceId && checkPayload) {
      const extracted = extractSurfacePatches(checkPayload);
      if (extracted) {
        const updated = await deps.domain.runPromise(deps.surfaces.update({
          id: routine.surfaceId,
          dataPatches: extracted.patches,
        }));
        if (!updated.ok) {
          throw new Error(`surface_patch_failed:${updated.error}`);
        }
        deps.announce("surface.updated", updated.surface);
        if (!extracted.wake) {
          commitSuccess();
          deps.routines.finishRun(runId, {
            status: "done",
            changed: true,
            wokeModel: false,
            summary: `surface_patched:${routine.surfaceId}:v${updated.surface.version}`,
          });
          announceSchedule();
          return { ran: true, skippedUnchanged: false, wokeModel: false, runId };
        }
      }
    }

    let digestBlock = "";
    if (routine.id === MORNING_BRIEF_ROUTINE_ID && morningBriefSnapshot) {
      digestBlock = `\n\n${morningBriefSnapshot.text}`;
    }

    const promptBody = checkPayload
      ? `[routine:${routine.name}] Change detected.\nCheck output: ${checkPayload.slice(0, 3000)}\nInstruction: ${routine.prompt}${digestBlock}`
      : `[routine:${routine.name}] ${routine.prompt}${digestBlock}`;

    const receipt = await deps.wakeSession({
      sessionId: targetSession,
      threadId: routine.channelId,
      text: promptBody,
      runContextQuery: routine.prompt,
      background: true,
      useBackgroundModel: true,
      entry: { kind: "kiko.routine", data: { routineId: routine.id, name: routine.name, runId } },
    });
    commitSuccess();
    const liveSessionId = (receipt as { sessionId?: string }).sessionId ?? targetSession;
    deps.routines.attachOperation(runId, liveSessionId, String(receipt.operationId));
    if (routine.autoDeleteOnMatch && isWatch && changed && !isFirstRun) {
      await deps.routines.delete(routine.id);
    }
    announceSchedule();
    return { ran: true, skippedUnchanged: false, wokeModel: true, runId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    deps.routines.finishRun(runId, { status: "failed", error: msg });
    announceSchedule();
    if (!isRetry) {
      await deps.scheduler
        .set(ROUTINE_RETRY_DELAY_S, "retryRoutine", { routineId })
        .catch((scheduleErr) => {
          console.warn(`executeRoutine retry schedule(${routineId}) failed:`, scheduleErr);
        });
    }
    return { ran: true, skippedUnchanged: false, wokeModel: false, runId };
  }
}
