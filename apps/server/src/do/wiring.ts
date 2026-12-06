import { ROOT_CONVERSATION_ID, type ConversationId } from "@earendil-works/pi-durable";
import { ROOT_SESSION } from "agents/harness/pi";
import type { ThreadMeta } from "@tock/protocol";
import type { EmailStore } from "../channels/email.js";
import type { ThreadIds, ThreadRow } from "../channels/threads.js";
import { ConversationSqliteStorage } from "../db/conversation-storage.js";
import { DjsRuntime } from "../dev/djs.js";
import type { DeliverableRecord, DeliverableStore } from "../duet/deliverables.js";
import type { TaskRecord, TaskStore } from "../duet/tasks.js";
import type { Env } from "../env.js";
import type { McpHub } from "../mcp/mcp.js";
import type { UnifiedMemory } from "../memory/memory.js";
import type { NoteStore } from "../memory/notes.js";
import type { ReportLedger } from "../memory/reports.js";
import type { SkillStore } from "../memory/skills.js";
import type { FileStore } from "../persistence/files.js";
import type { SettingsStore } from "../persistence/settings.js";
import type { SurfaceRecord, SurfaceStore } from "../persistence/surfaces.js";
import type { HtmlVisualStore } from "../persistence/visuals.js";
import type { WorkspaceStore } from "../persistence/workspace.js";
import type { ExecutionGuards } from "../runtime/guards.js";
import type { SubagentPool } from "../runtime/subagents.js";
import { createTockExtension } from "../runtime/tools.js";
import type { PipelineRunRecord, PipelineStore } from "../scheduling/pipelines.js";
import type { PushNotifier } from "../scheduling/push.js";
import type { FollowupRecord, FollowupWhenInput, RoutineStore } from "../scheduling/routines.js";
import type { Vault } from "../secrets/vault.js";
import type { RpcDispatcherDeps, WakeSessionOptions } from "../transport/rpc.js";
import type { PendingAskRecord, RunStateStore } from "../transport/run-state.js";
import type { SessionStreamHub } from "../transport/stream.js";
import type {
  NotificationUrgency,
  OwnerSettings,
  QueuedNotificationRecord,
  ThinkingLevelOption,
} from "../types.js";
import type {
  WebhookErrorRecord,
  WebhookRecord,
  WebhookStore,
  WebhookUpsertInput,
} from "../webhooks/store.js";
import { replyOutboundEmail, sendOutboundEmail, type EmailServiceDeps } from "./email-service.js";
import type { OpenUIToolDeps } from "./openui.js";
import type { RoutineRunnerDeps } from "./routine-runner.js";
import * as ops from "./session-ops.js";

export interface TockHost {
  readonly ctx: DurableObjectState;
  readonly env: Env;
  readonly memory: UnifiedMemory;
  readonly vault: Vault;
  readonly guards: ExecutionGuards;
  readonly mcp: McpHub;
  readonly subagents: SubagentPool;
  readonly settingsStore: SettingsStore;
  readonly routines: RoutineStore;
  readonly files: FileStore;
  readonly skills: SkillStore;
  readonly workspace: WorkspaceStore;
  readonly surfaces: SurfaceStore;
  readonly visuals: HtmlVisualStore;
  readonly tasks: TaskStore;
  readonly deliverables: DeliverableStore;
  readonly reports: ReportLedger;
  readonly pipelines: PipelineStore;
  readonly emails: EmailStore;
  readonly webhooks: WebhookStore;
  readonly push: PushNotifier;
  readonly notes: NoteStore;
  readonly djs: DjsRuntime;
  readonly threads: ThreadIds;
  readonly stream: SessionStreamHub;
  readonly runState: RunStateStore;
  readonly runningSessions: Set<string>;
  readonly backgroundSessions: Set<string>;
  readonly getOwner: () => string;
  readonly startLifecycle: () => Promise<void>;
  readonly opsDeps: () => ops.SessionOpsDeps;
  readonly emailDeps: () => EmailServiceDeps;
  readonly broadcastMeta: (threadId: string, meta: ThreadMeta) => void;
  readonly configureSession: (
    sessionId: string,
    opts: { model?: string; thinkingLevel?: ThinkingLevelOption },
  ) => Promise<unknown>;
  readonly wakeSession: (opts: WakeSessionOptions) => Promise<import("agents/harness/pi").PiReceipt>;
  readonly endRun: (sessionId: string) => Promise<void>;
  readonly listSessions: () => Promise<unknown>;
  readonly listSessionSummaries: () => Promise<unknown>;
  readonly busySessions: () => Promise<ReadonlySet<string>>;
  readonly listed: (
    rows: readonly ThreadRow[],
    busy: ReadonlySet<string>,
    asks?: ReadonlyMap<string, PendingAskRecord>,
  ) => unknown[];
  readonly updateSettings: (patch: Partial<Omit<OwnerSettings, "updatedAt">>) => Promise<OwnerSettings>;
  readonly listAvailableModels: (provider?: string) => Promise<unknown>;
  readonly refreshModels: (providers?: readonly string[]) => Promise<{ refreshed: boolean; errorCount: number }>;
  readonly executePipeline: (pipelineId: string, inputText: string) => Promise<PipelineRunRecord>;
  readonly resumePipeline: (runId: string, approved?: boolean, note?: string) => Promise<PipelineRunRecord>;
  readonly createVisualShareToken: (
    visualId: string,
    ttlSeconds?: number,
  ) => Promise<{ readonly token: string; readonly urlPath: string; readonly exp?: number }>;
  readonly revokeVisualShareToken: (visualId: string) => boolean;
  readonly syncProactiveRoutines: () => Promise<unknown>;
  readonly flushQueuedNotifications: () => Promise<{ flushed: number; items: QueuedNotificationRecord[] }>;
  readonly scheduleFollowup: (when: FollowupWhenInput, note: string, sid?: string) => Promise<string>;
  readonly listFollowups: (sid?: string) => Promise<FollowupRecord[]>;
  readonly cancelFollowup: (scheduleId: string) => Promise<boolean>;
  readonly listWebhooks: () => Promise<WebhookRecord[]>;
  readonly upsertWebhook: (input: WebhookUpsertInput) => Promise<WebhookRecord>;
  readonly deleteWebhook: (id: string) => Promise<boolean>;
  readonly listWebhookErrors: (hookId?: string, limit?: number) => Promise<WebhookErrorRecord[]>;
  readonly warn: (key: string, message: string, cause: unknown) => void;
}

export function openPiStorage(doStorage: DurableObjectStorage, threads: ThreadIds): ConversationSqliteStorage {
  return ConversationSqliteStorage.open(doStorage, {
    resolveChannelId: (cid) =>
      threads.threadOfSession(cid === ROOT_CONVERSATION_ID ? ROOT_SESSION : String(cid)) ?? ROOT_SESSION,
    resolveConversationId: (ch) => {
      const s = ch === ROOT_SESSION ? ROOT_SESSION : threads.session(ch);
      if (!s) return undefined;
      if (s === ROOT_SESSION) return ROOT_CONVERSATION_ID;
      const n = Number(s);
      return Number.isSafeInteger(n) && n >= 1 ? (n as ConversationId) : undefined;
    },
  });
}

export function createDjsForHost(
  sql: SqlStorage,
  host: Pick<
    TockHost,
    | "vault"
    | "memory"
    | "guards"
    | "files"
    | "workspace"
    | "reports"
    | "deliverables"
    | "stream"
    | "opsDeps"
    | "scheduleFollowup"
    | "mcp"
    | "settingsStore"
  >,
): DjsRuntime {
  return new DjsRuntime(sql, {
    vault: host.vault,
    memory: host.memory,
    guards: host.guards,
    files: host.files,
    workspace: host.workspace,
    reports: host.reports,
    deliverables: host.deliverables,
    onDeliverablePublished: (d: DeliverableRecord) => host.stream.announce("deliverable.published", d),
    notifyOwner: (t: string, b: string, u?: NotificationUrgency) => ops.notifyOwner(host.opsDeps(), t, b, u),
    scheduleFollowup: (delay, note) => host.scheduleFollowup({ delaySeconds: delay }, note),
    callMcpTool: (s, t, a) => host.mcp.callTool(s, t, a),
    isMcpToolReadOnly: (s, t) => host.mcp.isToolReadOnly(s, t),
    isMemoryPaused: () => host.settingsStore.get().memoryPaused,
  });
}

export function buildTockExtension(host: TockHost) {
  return createTockExtension({
    memory: host.memory,
    vault: host.vault,
    guards: host.guards,
    mcp: host.mcp,
    subagents: host.subagents,
    settings: host.settingsStore,
    routines: host.routines,
    files: host.files,
    skills: host.skills,
    workspace: host.workspace,
    surfaces: host.surfaces,
    visuals: host.visuals,
    tasks: host.tasks,
    djs: host.djs,
    getLastUserQuery: (cid) => host.runState.readRunContext(cid).lastUserQuery,
    getVisualContext: (cid) => host.runState.readRunContext(cid).lastVisualContext,
    isBackgroundSession: (cid) => host.backgroundSessions.has(cid),
    getChannelForSession: (cid) => host.threads.channelConfigBySession(cid),
    listChannels: () => host.threads.list(),
    createChannel: (input) => ops.createChannelByAgent(host.opsDeps(), input),
    postToChannel: (ch, text) => ops.postToChannel(host.opsDeps(), ch, text),
    readChannelHistory: (ch, limit) => ops.readChannelHistory(host.opsDeps(), ch, limit),
    searchHistory: async (q, ch, limit) => {
      await host.startLifecycle();
      return ops.searchHistory(host.opsDeps(), q, ch, limit);
    },
    sendEmail: (input) => sendOutboundEmail(host.emailDeps(), input),
    replyEmail: (input) => replyOutboundEmail(host.emailDeps(), input),
    listPipelines: () => host.pipelines.list(),
    runPipeline: (id, input) => host.executePipeline(id, input ?? ""),
    resumePipeline: (id, ok, note) => host.resumePipeline(id, ok, note),
    onSurfaceUpdated: (s: SurfaceRecord) => host.stream.announce("surface.updated", s),
    onTaskUpdated: (t: TaskRecord) => host.stream.announce("task.updated", t),
    notifyOwner: (t, b, u, sid) => ops.notifyOwner(host.opsDeps(), t, b, u, sid),
    scheduleFollowup: (w, n, sid) => host.scheduleFollowup(w, n, sid),
    listFollowups: (sid) => host.listFollowups(sid),
    cancelFollowup: (id) => host.cancelFollowup(id),
    listWebhooks: () => host.listWebhooks(),
    upsertWebhook: (i) => host.upsertWebhook(i),
    deleteWebhook: (id) => host.deleteWebhook(id),
    listWebhookErrors: (id, limit) => host.listWebhookErrors(id, limit),
    onAsk: (sid, tid, ask) => host.runState.trackAsk(sid, tid, ask),
    describeMention: (m) => ops.describeMention(host.opsDeps(), m),
    onBeforeCompact: async (sid) => {
      await ops
        .consolidateSessionMemory(host.opsDeps(), sid)
        .catch((c) => host.warn(`beforeCompact:${sid}`, "consolidateSessionMemory failed", c));
    },
    cancelSubagent: (tid, cid) => ops.cancelSubagentTask(host.opsDeps(), tid, cid),
    configureSubagentBackgroundModel: (cid) => ops.configureSubagentBackgroundModel(host.opsDeps(), cid),
  });
}

export function buildRpcDeps(host: TockHost, harness: RpcDispatcherDeps["harness"]): RpcDispatcherDeps {
  const d = host.opsDeps();
  return {
    ctx: host.ctx,
    harness,
    threads: host.threads,
    stream: host.stream,
    runState: host.runState,
    settingsStore: host.settingsStore,
    vault: host.vault,
    memory: host.memory,
    mcp: host.mcp,
    routines: host.routines,
    pipelines: host.pipelines,
    workspace: host.workspace,
    surfaces: host.surfaces,
    tasks: host.tasks,
    deliverables: host.deliverables,
    skills: host.skills,
    files: host.files,
    push: host.push,
    notes: host.notes,
    runningSessions: host.runningSessions,
    getOwner: host.getOwner,
    broadcastMeta: host.broadcastMeta,
    syncSessionModel: (sid) => ops.syncSessionModel(d, sid),
    configureSession: host.configureSession,
    wakeSession: host.wakeSession,
    endRun: host.endRun,
    nameThread: (sid, t, pref) => ops.nameThread(d, sid, t, pref),
    listSessionSummaries: host.listSessionSummaries,
    busySessions: host.busySessions,
    listed: host.listed,
    updateSettings: host.updateSettings,
    listAvailableModels: host.listAvailableModels,
    refreshModels: host.refreshModels,
    executePipeline: host.executePipeline,
    resumePipeline: host.resumePipeline,
    createVisualShareToken: host.createVisualShareToken,
    revokeVisualShareToken: host.revokeVisualShareToken,
    syncProactiveRoutines: host.syncProactiveRoutines,
    flushQueuedNotifications: host.flushQueuedNotifications,
  };
}

export function buildRoutineDeps(
  host: TockHost,
  scheduler: RoutineRunnerDeps["scheduler"],
): RoutineRunnerDeps {
  return {
    guards: host.guards,
    routines: host.routines,
    settingsStore: host.settingsStore,
    threads: host.threads,
    push: host.push,
    tasks: host.tasks,
    emails: host.emails,
    webhooks: host.webhooks,
    workspace: host.workspace,
    mcp: host.mcp,
    djs: host.djs,
    surfaces: host.surfaces,
    scheduler,
    announce: (ev, p) => host.stream.announce(ev, p),
    wakeSession: host.wakeSession,
  };
}

export function buildOpenUIDeps(host: TockHost): OpenUIToolDeps {
  return {
    settingsStore: host.settingsStore,
    subagents: host.subagents,
    mcp: host.mcp,
    skills: host.skills,
    files: host.files,
    tasks: host.tasks,
    routines: host.routines,
    memory: host.memory,
    deliverables: host.deliverables,
    listSessions: host.listSessions,
    announce: (ev, p) => host.stream.announce(ev, p),
  };
}
