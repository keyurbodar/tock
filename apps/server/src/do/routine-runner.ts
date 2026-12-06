import { ROOT_SESSION, type PiReceipt } from "agents/harness/pi";
import type { SurfaceDataPatch } from "@tock/protocol/surface";
import type { EmailStore } from "../channels/email.js";
import type { ThreadIds } from "../channels/threads.js";
import type { DjsRuntime } from "../dev/djs.js";
import type { TaskStore } from "../duet/tasks.js";
import type { McpHub } from "../mcp/mcp.js";
import type { SettingsStore } from "../persistence/settings.js";
import type { SurfaceStore } from "../persistence/surfaces.js";
import type { WorkspaceStore } from "../persistence/workspace.js";
import type { ExecutionGuards } from "../runtime/guards.js";
import { isWithinQuietHours, type PushNotifier } from "../scheduling/push.js";
import {
  assembleMorningBriefSnapshot,
  HEARTBEAT_ROUTINE_ID,
  HEARTBEAT_TRIAGE_SESSION,
  MORNING_BRIEF_ROUTINE_ID,
  ROUTINE_RETRY_DELAY_S,
  sha256Hex,
  type MorningBriefSnapshot,
  type RoutineStore,
} from "../scheduling/routines.js";
import type { WakeSessionOptions } from "../transport/rpc.js";
import type { RoutineRecord } from "../types.js";
import type { WebhookStore } from "../webhooks/store.js";

export interface RoutineRunnerDeps {
  readonly guards: ExecutionGuards;
  readonly routines: RoutineStore;
  readonly settingsStore: SettingsStore;
  readonly threads: ThreadIds;
  readonly push: PushNotifier;
  readonly tasks: TaskStore;
  readonly emails: EmailStore;
  readonly webhooks: WebhookStore;
  readonly workspace: WorkspaceStore;
  readonly mcp: McpHub;
  readonly djs: DjsRuntime;
  readonly surfaces: SurfaceStore;
  readonly scheduler: {
    set(
      when: Date | string | number,
      callback: "retryRoutine",
      payload: { routineId: string },
    ): Promise<unknown>;
  };
  readonly announce: (event: string, payload: unknown) => void;
  readonly wakeSession: (opts: WakeSessionOptions) => Promise<PiReceipt>;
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

async function collectWatchPayload(
  routine: RoutineRecord,
  deps: Pick<RoutineRunnerDeps, "workspace" | "mcp" | "djs">,
): Promise<{ readonly checkPayload: string; readonly hashInput: string; readonly isWatch: boolean }> {
  const scriptSource =
    routine.watchKind === "script" && routine.watchTarget
      ? (deps.workspace.readScript(routine.watchTarget) ?? routine.checkScript)
      : routine.checkScript;

  if (routine.watchKind === "url" && routine.watchTarget) {
    const res = await fetch(routine.watchTarget);
    if (!res.ok) throw new Error(`watch_url_http_${res.status}`);
    const checkPayload = (await res.text()).slice(0, 16_000);
    return { checkPayload, hashInput: checkPayload, isWatch: true };
  }

  if (routine.watchKind === "mcp" && routine.watchTarget) {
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
    const res = await deps.mcp.callTool(serverName, toolName, toolArgs);
    const checkPayload = typeof res === "string" ? res : JSON.stringify(res);
    return { checkPayload, hashInput: checkPayload, isWatch: true };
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
): Promise<{ ran: boolean; skippedUnchanged: boolean; wokeModel: boolean }> {
  deps.guards.resetSlice();
  const routine = deps.routines.get(routineId);
  if (!routine || !routine.enabled) {
    return { ran: false, skippedUnchanged: false, wokeModel: false };
  }
  if (deps.routines.hasActiveRun(routineId)) {
    return { ran: false, skippedUnchanged: false, wokeModel: false };
  }
  const cfg = deps.settingsStore.get();
  await deps.routines.reschedule(routine.id, cfg.timezone);

  const runId = deps.routines.startRun(routineId);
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
    return { ran: true, skippedUnchanged: false, wokeModel: false };
  }

  const targetSession =
    routine.id === HEARTBEAT_ROUTINE_ID
      ? HEARTBEAT_TRIAGE_SESSION
      : ((routine.channelId ? deps.threads.session(routine.channelId) : undefined) ?? ROOT_SESSION);

  try {
    let morningBriefSnapshot: MorningBriefSnapshot | null = null;
    if (routine.id === MORNING_BRIEF_ROUTINE_ID) {
      const now = Date.now();
      const lookbackStart = now - 24 * 60 * 60_000;
      const sinceMs = routine.lastRunAt ? Math.max(lookbackStart, routine.lastRunAt) : lookbackStart;
      const dueHorizon = now + 24 * 60 * 60_000;
      const queuedNotifications = deps.push.listQueued();
      const dueTasks = deps.tasks
        .list({ status: "active", limit: 50 })
        .filter((t) => t.dueAt !== null && t.dueAt <= dueHorizon)
        .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
      const recentEmails = deps.emails.listRecent(sinceMs, 50);
      const webhookErrors = deps.webhooks
        .listErrors(undefined, 50)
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
        return { ran: true, skippedUnchanged: false, wokeModel: false };
      }
    }

    const { checkPayload, hashInput, isWatch } = await collectWatchPayload(routine, deps);
    const hash = await sha256Hex(hashInput);
    const { changed, isFirstRun } = deps.routines.markRun(routine.id, hash);
    if (routine.quietIfUnchanged && (!changed || (isWatch && isFirstRun))) {
      deps.routines.finishRun(runId, { status: "skipped", changed: false, wokeModel: false });
      return { ran: true, skippedUnchanged: true, wokeModel: false };
    }

    if (routine.surfaceId && checkPayload) {
      const extracted = extractSurfacePatches(checkPayload);
      if (extracted) {
        const updated = deps.surfaces.update({
          id: routine.surfaceId,
          dataPatches: extracted.patches,
        });
        if (!updated.ok) {
          throw new Error(`surface_patch_failed:${updated.error}`);
        }
        deps.announce("surface.updated", updated.surface);
        if (!extracted.wake) {
          deps.routines.finishRun(runId, {
            status: "done",
            changed: true,
            wokeModel: false,
            summary: `surface_patched:${routine.surfaceId}:v${updated.surface.version}`,
          });
          return { ran: true, skippedUnchanged: false, wokeModel: false };
        }
      }
    }

    let digestBlock = "";
    if (routine.id === MORNING_BRIEF_ROUTINE_ID && morningBriefSnapshot) {
      if (morningBriefSnapshot.counts.queuedNotifications > 0) {
        const queued = deps.push.drainQueued();
        if (queued.length > 0) {
          deps.announce("notification.digest", { count: queued.length, items: queued, ts: Date.now() });
        }
      }
      digestBlock = `\n\n${morningBriefSnapshot.text}`;
    }

    const promptBody = checkPayload
      ? `[routine:${routine.name}] Change detected.\nCheck output: ${checkPayload.slice(0, 3000)}\nInstruction: ${routine.prompt}${digestBlock}`
      : `[routine:${routine.name}] ${routine.prompt}${digestBlock}`;

    const receipt = await deps.wakeSession({
      sessionId: targetSession,
      text: promptBody,
      runContextQuery: routine.prompt,
      background: true,
      useBackgroundModel: true,
      entry: { kind: "tock.routine", data: { routineId: routine.id, name: routine.name, runId } },
    });
    deps.routines.attachOperation(runId, targetSession, String(receipt.operationId));
    if (routine.autoDeleteOnMatch) {
      await deps.routines.delete(routine.id);
    }
    return { ran: true, skippedUnchanged: false, wokeModel: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    deps.routines.finishRun(runId, { status: "failed", error: msg });
    if (!isRetry) {
      await deps.scheduler
        .set(ROUTINE_RETRY_DELAY_S, "retryRoutine", { routineId })
        .catch((scheduleErr) => {
          console.warn(`executeRoutine retry schedule(${routineId}) failed:`, scheduleErr);
        });
    }
    return { ran: true, skippedUnchanged: false, wokeModel: false };
  }
}
