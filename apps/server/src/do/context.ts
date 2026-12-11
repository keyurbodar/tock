import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import {
  ROOT_CONVERSATION_ID,
  type ConversationId,
  type EntryRecord,
  type TaskId,
} from "@earendil-works/pi-durable";
import { ROOT_SESSION, type PiHarness, type PiReceipt } from "agents/harness/pi";
import { fileParts, newChatId, type ArtifactRefreshResult, type Mention, type ThreadMeta } from "@kiko/protocol";
import { executePipeline, resumePipeline } from "../automation/pipeline-runner.js";
import type { PipelineStore } from "../automation/pipelines.js";
import type { PushNotifier } from "../automation/push.js";
import type { RoutineStore } from "../automation/routines.js";
import {
  cancelFollowup,
  listFollowups,
  scheduleFollowup,
  type FollowupSchedulerLike,
} from "../automation/schedule.js";
import type { WebhookDeliveryPayload } from "../platform/DoTasks.js";
import type { WebhookStore } from "../automation/webhooks.js";
import type { EmailStore } from "../channels/email.js";
import { replyOutboundEmail, sendOutboundEmail } from "../channels/email-service.js";
import type { Threads } from "../channels/Threads.js";
import type { ThreadRow } from "../channels/thread-row.js";
import type { Env } from "../env.js";
import type { Files } from "../files/Files.js";
import type { Workspace } from "../files/Workspace.js";
import type { Guards } from "../runtime/Guards.js";
import type { Catalog } from "../mcp/Catalog.js";
import type { Mcp } from "../mcp/Mcp.js";
import type { Plugins } from "../mcp/Plugins.js";
import type { Notes } from "../memory/Notes.js";
import type { Reports } from "../memory/Reports.js";
import type { Skills } from "../memory/Skills.js";
import type { Memory } from "../memory/Memory.js";
import { DjsRuntime } from "../runtime/djs.js";
import { allowedSpec, parseModelSpec } from "../runtime/models.js";
import type { SubagentPool } from "../runtime/subagents.js";
import { createKikoExtension } from "../runtime/tools/index.js";
import type { Vault } from "../storage/Vault.js";
import type { ArtifactFormulaRunner, ArtifactStore } from "../storage/artifacts.js";
import { ConversationSqliteStorage } from "../storage/conversation-storage.js";
import type { DeliverableRecord, Deliverables } from "../storage/Deliverables.js";
import type { Settings } from "../storage/Settings.js";
import type { DomainRuntime } from "../platform/DomainRuntime.js";
import type { SurfaceRecord, Surfaces } from "../storage/Surfaces.js";
import type { TaskRecord, Tasks } from "../storage/Tasks.js";
import type { Visuals } from "../storage/Visuals.js";
import type {
  NotificationUrgency,
  NotifyResult,
  ThinkingLevelOption,
  WakeSessionOptions,
} from "../types.js";
import type { PendingAskRecord, RunStateStore } from "./run-state.js";
import { inputText } from "./stream-diff.js";
import type { SessionStreamHub } from "./stream.js";

export interface KikoScheduler extends FollowupSchedulerLike {
  set(
    when: Date | string | number,
    callback: "runFollowup",
    payload: { sessionId: string; note: string },
  ): Promise<{ id: string }>;
  set(
    when: Date | string | number,
    callback: "retryRoutine",
    payload: { routineId: string },
  ): Promise<unknown>;
  set(
    when: Date | string | number,
    callback: "processWebhook",
    payload: WebhookDeliveryPayload,
  ): Promise<unknown>;
}

/** Single immutable dependency context constructed once per TockDO instance. */
export interface KikoContext {
  readonly ctx: DurableObjectState;
  readonly env: Env;
  readonly domain: DomainRuntime;
  readonly harness: PiHarness;
  readonly scheduler: KikoScheduler;
  readonly settingsStore: Settings["Service"];
  readonly vault: Vault["Service"];
  readonly memory: Memory["Service"];
  readonly guards: Guards["Service"];
  readonly mcp: Mcp["Service"];
  readonly catalog: Catalog["Service"];
  readonly plugins: Plugins["Service"];
  readonly subagents: SubagentPool;
  readonly files: Files["Service"];
  readonly skills: Skills["Service"];
  readonly workspace: Workspace["Service"];
  readonly routines: RoutineStore;
  readonly pipelines: PipelineStore;
  readonly reports: Reports["Service"];
  readonly surfaces: Surfaces["Service"];
  readonly visuals: Visuals["Service"];
  readonly artifacts: ArtifactStore;
  readonly emails: EmailStore;
  readonly webhooks: WebhookStore;
  readonly tasks: Tasks["Service"];
  readonly deliverables: Deliverables["Service"];
  readonly push: PushNotifier;
  readonly notes: Notes["Service"];
  readonly djs: DjsRuntime;
  readonly models: MutableModels;
  readonly credentials: CredentialStore;
  readonly threads: Threads["Service"];
  readonly stream: SessionStreamHub;
  readonly runState: RunStateStore;
  readonly runningSessions: Set<string>;
  readonly backgroundSessions: Set<string>;
  readonly syncedModels: Map<string, string>;
  readonly naming: Set<string>;
  readonly getOwner: () => string;
  readonly getPiStorage: () => ConversationSqliteStorage | null;
  readonly startLifecycle: () => Promise<void>;
  readonly modelsReadyNow: () => Promise<void>;
  readonly announce: (event: string, payload: unknown) => void;
  readonly broadcastMeta: (threadId: string, meta: ThreadMeta) => void;
  readonly wakeSession: (opts: WakeSessionOptions) => Promise<PiReceipt>;
  readonly beginWake: (sessionId: string) => void;
  readonly endWake: (sessionId: string) => void;
  readonly chatPrompt: (
    text: string,
    sessionId: string,
  ) => Promise<{ status: string; text?: string; reason?: string }>;
  readonly endRun: (sessionId: string) => Promise<void>;
  readonly listSessionSummaries: () => Promise<unknown>;
  readonly busySessions: () => Promise<ReadonlySet<string>>;
  readonly listed: (
    rows: readonly ThreadRow[],
    busy: ReadonlySet<string>,
    asks?: ReadonlyMap<string, PendingAskRecord>,
  ) => unknown[];
  readonly refreshModels: (
    providers?: readonly string[],
  ) => Promise<{ refreshed: boolean; errorCount: number }>;
  readonly syncSessionModel: (sessionId: string) => Promise<void>;
  readonly notifyOwner: (
    title: string,
    body: string,
    urgency?: NotificationUrgency,
    sessionId?: string,
  ) => Promise<NotifyResult>;
  readonly consolidateSessionMemory: (
    sessionId: string,
    preloadedEntries?: readonly EntryRecord[],
  ) => Promise<void>;
  readonly warn: (key: string, message: string, cause: unknown) => void;
}

export function openPiStorage(
  doStorage: DurableObjectStorage,
  domain: DomainRuntime,
  threads: Threads["Service"],
): ConversationSqliteStorage {
  return ConversationSqliteStorage.open(doStorage, {
    resolveChannelId: (cid) =>
      domain.runSync(threads.threadOfSession(cid === ROOT_CONVERSATION_ID ? ROOT_SESSION : String(cid))) ?? ROOT_SESSION,
    resolveConversationId: (ch) => {
      const s = ch === ROOT_SESSION ? ROOT_SESSION : domain.runSync(threads.session(ch));
      if (!s) return undefined;
      if (s === ROOT_SESSION) return ROOT_CONVERSATION_ID;
      const n = Number(s);
      return Number.isSafeInteger(n) && n >= 1 ? (n as ConversationId) : undefined;
    },
  });
}

export function createDjsRuntime(
  stores: Pick<
    KikoContext,
    "vault" | "memory" | "guards" | "files" | "workspace" | "reports" | "deliverables" | "stream" | "mcp" | "settingsStore" | "domain"
  >,
  callbacks: {
    readonly notifyOwner: (title: string, body: string, urgency?: NotificationUrgency) => Promise<NotifyResult>;
    readonly scheduleFollowup: (delaySeconds: number, note: string) => Promise<string>;
  },
): DjsRuntime {
  return new DjsRuntime({
    domain: stores.domain,
    vault: stores.vault,
    memory: stores.memory,
    guards: stores.guards,
    files: stores.files,
    workspace: stores.workspace,
    reports: stores.reports,
    deliverables: stores.deliverables,
    onDeliverablePublished: (d: DeliverableRecord) => stores.stream.announce("deliverable.published", d),
    notifyOwner: callbacks.notifyOwner,
    scheduleFollowup: callbacks.scheduleFollowup,
    callMcpTool: (s, t, a) => stores.domain.runPromise(stores.mcp.callTool(s, t, a)),
    isMcpToolReadOnly: (s, t) => stores.domain.runPromise(stores.mcp.isToolReadOnly(s, t)),
    isMemoryPaused: () => stores.domain.runSync(stores.settingsStore.get()).memoryPaused,
  });
}

async function createChannelByAgent(
  ctx: KikoContext,
  input: { title: string; folder?: string | null; brief?: string | null; emailAlias?: string | null },
) {
  const session = await ctx.harness.sessions.create();
  await ctx.syncSessionModel(session.id);
  const channelId = ctx.domain.runSync(ctx.threads.thread(String(session.id)));
  ctx.domain.runSync(ctx.threads.update(channelId, { title: input.title, folder: input.folder ?? null }));
  if (input.brief || input.emailAlias) {
    ctx.domain.runSync(ctx.threads.configureChannel(channelId, { brief: input.brief ?? null, emailAlias: input.emailAlias ?? null }));
  }
  ctx.announce("thread.created", { threadId: channelId, title: input.title, folder: input.folder ?? null });
  return { channelId, title: input.title };
}

async function postToChannel(ctx: KikoContext, channelId: string, text: string) {
  const targetSession = ctx.domain.runSync(ctx.threads.session(channelId));
  if (!targetSession) throw new Error(`unknown_channel:${channelId}`);
  await ctx.wakeSession({
    sessionId: targetSession,
    threadId: channelId,
    text: `[channel-handoff] ${text}`,
    runContextQuery: text,
    background: true,
    entry: { kind: "kiko.handoff", data: { channelId } },
  });
  return { ok: true, channelId };
}

async function readChannelHistory(ctx: KikoContext, channelId: string, limit = 15) {
  const session = channelId ? ctx.domain.runSync(ctx.threads.session(channelId)) : ROOT_SESSION;
  if (!session) return [];
  const clamped = Math.max(1, Math.min(50, limit));
  const page = await ctx.harness.session(session).entries({ order: "descending" }, Math.min(150, clamped * 3));
  const out: Array<{ channelId: string; role: string; text: string; timestamp?: number }> = [];
  for (const entry of [...page.items].reverse()) {
    const rec = entry as unknown as {
      role?: string;
      content?: unknown;
      timestamp?: number;
      model?: readonly { role?: string; content?: unknown; timestamp?: number }[];
      data?: { role?: string; content?: unknown; timestamp?: number };
    };
    const items = rec.model?.length
      ? rec.model
      : [{ role: rec.role ?? rec.data?.role, content: rec.content ?? rec.data?.content, timestamp: rec.timestamp ?? rec.data?.timestamp }];
    for (const m of items) {
      if (m.role !== "user" && m.role !== "assistant") continue;
      const text = inputText(m.content).trim();
      if (!text) continue;
      out.push({ channelId: channelId || ROOT_SESSION, role: m.role, text: text.slice(0, 1200), timestamp: m.timestamp });
    }
  }
  return out.slice(-clamped);
}

export function searchHistory(ctx: KikoContext, query: string, channelId?: string, limit = 10) {
  const needle = query.trim();
  if (!needle) return [];
  const piStorage = ctx.getPiStorage();
  if (!piStorage) throw new Error("pi_storage_not_initialized");
  return piStorage.searchTranscript(needle, channelId, limit).map((hit) => ({
    channelId: hit.channelId,
    role: "turn",
    text: hit.text.slice(0, 1200),
    ...(hit.timestamp !== undefined ? { timestamp: hit.timestamp } : {}),
  }));
}

function describeMention(ctx: Pick<KikoContext, "threads" | "skills" | "domain">, mention: Mention): string | null {
  switch (mention.kind) {
    case "channel": {
      const meta = ctx.domain.runSync(ctx.threads.meta(mention.value));
      return meta ? `the chat "${meta.title || "untitled"}" (id ${mention.value})` : null;
    }
    case "file": {
      const { id, name } = fileParts(mention.value);
      return `the file "${name}" (file id ${id}; read it with your file tools)`;
    }
    case "skill": {
      const skill = ctx.domain.runSync(ctx.skills.get(mention.value));
      return skill ? `the skill ${skill.name}: ${skill.description} (call skill_read to load it)` : null;
    }
    case "helper":
      return mention.value === "toast" ? "you, toast" : null;
    case "app":
      return `the connected app ${mention.value}`;
    case "date":
      return `the time ${mention.value}`;
    default:
      return `a ${mention.kind} named ${mention.value}`;
  }
}

export async function cancelSubagentTask(
  ctx: KikoContext,
  taskId: string,
  conversationId?: string,
): Promise<boolean> {
  const pi = await ctx.harness.pi();
  let cancelled = false;
  const numericConv = conversationId ? Number(conversationId) : NaN;
  if (Number.isSafeInteger(numericConv) && numericConv >= 1) {
    const conv = await pi.conversation(numericConv as ConversationId, BACKGROUND_CONTEXT);
    if (conv) {
      await conv.abort(BACKGROUND_CONTEXT, { background: true });
      cancelled = true;
    }
  }
  const numericTask = Number(taskId);
  if (Number.isSafeInteger(numericTask) && numericTask >= 1) {
    if ((await pi.abortTask(numericTask as TaskId, BACKGROUND_CONTEXT)) === "marked") cancelled = true;
  }
  return cancelled;
}

const VALID_THINKING_LEVELS = new Set<ThinkingLevelOption>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

async function configureSubagentBackgroundModel(ctx: KikoContext, conversationId: string): Promise<void> {
  const parsed = parseModelSpec(allowedSpec(ctx.env, ctx.domain.runSync(ctx.settingsStore.get()).backgroundModel || ctx.env.BACKGROUND_MODEL));
  if (parsed) await ctx.harness.session(conversationId).setModel(parsed);
}

async function configureSubagentModel(
  ctx: KikoContext,
  childConvId: string,
  parentConvId: string,
  background: boolean,
): Promise<void> {
  const settings = ctx.domain.runSync(ctx.settingsStore.get());
  const parentChannel = ctx.domain.runSync(ctx.threads.channelConfigBySession(parentConvId));
  const rawSpec = background
    ? settings.backgroundModel || ctx.env.BACKGROUND_MODEL || settings.model
    : parentChannel?.config.model || settings.model;
  const parsed = parseModelSpec(allowedSpec(ctx.env, rawSpec));
  const rawThinking = parentChannel?.config.thinkingLevel;
  const thinking =
    rawThinking && VALID_THINKING_LEVELS.has(rawThinking as ThinkingLevelOption)
      ? (rawThinking as ThinkingLevelOption)
      : undefined;
  if (!parsed) {
    ctx.warn(
      `subagentModel:${childConvId}`,
      `unable to resolve subagent model from "${rawSpec ?? ""}"`,
      null,
    );
  }
  if (thinking) {
    const conv = await ctx.harness.conversation(childConvId);
    await conv.configure(
      { ...(parsed ? { model: { provider: parsed.provider, modelId: parsed.id } } : {}), thinkingLevel: thinking },
      BACKGROUND_CONTEXT,
    );
  } else if (parsed) {
    await ctx.harness.session(childConvId).setModel(parsed);
  }
}

function extractTextBlocks(content: unknown): string | null {
  if (typeof content === "string") {
    const trimmed = content.trim();
    return trimmed || null;
  }
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const block of content) {
    if (
      block &&
      typeof block === "object" &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
    ) {
      const text = (block as { text: string }).text.trim();
      if (text) parts.push(text);
    }
  }
  return parts.length > 0 ? parts.join("\n\n") : null;
}

function extractAssistantTextFromEntry(entry: unknown): string | null {
  if (!entry || typeof entry !== "object") return null;
  const rec = entry as {
    role?: unknown;
    content?: unknown;
    model?: readonly { role?: unknown; content?: unknown }[];
    data?: { role?: unknown; content?: unknown; message?: { role?: unknown; content?: unknown } };
  };
  if (Array.isArray(rec.model) && rec.model.length > 0) {
    const parts: string[] = [];
    for (const m of rec.model) {
      if (m.role !== "assistant") continue;
      const text = extractTextBlocks(m.content);
      if (text) parts.push(text);
    }
    if (parts.length > 0) return parts.join("\n\n");
  }
  if (rec.role === "assistant") {
    return extractTextBlocks(rec.content);
  }
  if (rec.data?.message?.role === "assistant") {
    return extractTextBlocks(rec.data.message.content);
  }
  if (rec.data?.role === "assistant") {
    return extractTextBlocks(rec.data.content);
  }
  return null;
}

async function readSubagentAnswer(
  ctx: KikoContext,
  childConvId: string,
  answerEntryId?: unknown,
): Promise<string | null> {
  try {
    const page = await ctx.harness.session(childConvId).entries({ order: "descending" }, 20);
    if (answerEntryId !== undefined && answerEntryId !== null) {
      const targetId = String(answerEntryId);
      const matched = page.items.find((e) => String((e as { id?: unknown }).id) === targetId);
      if (matched) {
        const text = extractAssistantTextFromEntry(matched);
        if (text) return text;
      }
    }
    for (const entry of page.items) {
      const text = extractAssistantTextFromEntry(entry);
      if (text) return text;
    }
    return null;
  } catch (cause) {
    ctx.warn(`readSubagentAnswer:${childConvId}`, "readSubagentAnswer failed", cause);
    return null;
  }
}

export function buildKikoExtension(ctx: KikoContext) {
  return createKikoExtension({
    memory: ctx.memory,
    vault: ctx.vault,
    guards: ctx.guards,
    mcp: ctx.mcp,
    subagents: ctx.subagents,
    domain: ctx.domain,
    settings: ctx.settingsStore,
    routines: ctx.routines,
    files: ctx.files,
    skills: ctx.skills,
    workspace: ctx.workspace,
    surfaces: ctx.surfaces,
    visuals: ctx.visuals,
    tasks: ctx.tasks,
    djs: ctx.djs,
    getLastUserQuery: (cid) => ctx.runState.readRunContext(cid).lastUserQuery,
    getVisualContext: (cid) => ctx.runState.readRunContext(cid).lastVisualContext,
    isBackgroundSession: (cid) => ctx.backgroundSessions.has(cid),
    getChannelForSession: (cid) => ctx.domain.runSync(ctx.threads.channelConfigBySession(cid)),
    listChannels: () => ctx.domain.runSync(ctx.threads.list()),
    createChannel: (input) => createChannelByAgent(ctx, input),
    postToChannel: (ch, text) => postToChannel(ctx, ch, text),
    readChannelHistory: (ch, limit) => readChannelHistory(ctx, ch, limit),
    searchHistory: async (q, ch, limit) => {
      await ctx.startLifecycle();
      return searchHistory(ctx, q, ch, limit);
    },
    sendEmail: (input) => sendOutboundEmail(ctx, input),
    replyEmail: (input) => replyOutboundEmail(ctx, input),
    listPipelines: () => ctx.pipelines.list(),
    runPipeline: (id, input) => executePipeline(ctx, id, input ?? ""),
    resumePipeline: (id, ok, note) => resumePipeline(ctx, id, ok, note),
    onSurfaceUpdated: (s: SurfaceRecord) => ctx.announce("surface.updated", s),
    onTaskUpdated: (t: TaskRecord) => ctx.announce("task.updated", t),
    onWorkspaceUpdated: (ev) => ctx.announce("workspace.updated", ev),
    notifyOwner: (t, b, u, sid) => ctx.notifyOwner(t, b, u, sid),
    scheduleFollowup: (w, n, sid) => scheduleFollowup(ctx.scheduler, ctx.domain.runSync(ctx.settingsStore.get()).timezone, w, n, sid),
    listFollowups: (sid) => listFollowups(ctx.scheduler, sid),
    cancelFollowup: (id) => cancelFollowup(ctx.scheduler, id),
    listWebhooks: async () => { await ctx.startLifecycle(); return ctx.webhooks.listHooks(); },
    upsertWebhook: async (i) => { await ctx.startLifecycle(); return ctx.webhooks.upsertHook(i); },
    deleteWebhook: async (id) => { await ctx.startLifecycle(); return ctx.webhooks.deleteHook(id); },
    listWebhookErrors: async (id, limit) => { await ctx.startLifecycle(); return ctx.webhooks.listErrors(id, limit); },
    onAsk: (sid, tid, ask) => ctx.runState.trackAsk(sid, tid, ask),
    describeMention: (m) => describeMention(ctx, m),
    onBeforeCompact: async (sid) => {
      await ctx
        .consolidateSessionMemory(sid)
        .catch((c) => ctx.warn(`beforeCompact:${sid}`, "consolidateSessionMemory failed", c));
    },
    cancelSubagent: (tid, cid) => cancelSubagentTask(ctx, tid, cid),
    configureSubagentBackgroundModel: (cid) => configureSubagentBackgroundModel(ctx, cid),
    configureSubagentModel: (childConvId, parentConvId, background) =>
      configureSubagentModel(ctx, childConvId, parentConvId, background),
    readSubagentAnswer: (childConvId, answerEntryId) =>
      readSubagentAnswer(ctx, childConvId, answerEntryId),
    resolveThreadId: (cid) => ctx.domain.runSync(ctx.threads.thread(cid)),
    bindSubagentThread: (childConvId, parentThreadId, title) => {
      const existing = ctx.domain.runSync(ctx.threads.threadOfSession(childConvId));
      if (existing) return existing;
      const id = newChatId();
      ctx.domain.runSync(ctx.threads.bindSubagent(id, childConvId, parentThreadId, title));
      return id;
    },
    watchSubagentSession: (cid) =>
      ctx.stream
        .ensureSessionWatch(cid)
        .catch((c) => ctx.warn(`watchSubagent:${cid}`, "watchSubagentSession failed", c)),
    resolveSubagentModelInfo: (parentConvId, background) => {
      const settings = ctx.domain.runSync(ctx.settingsStore.get());
      const ch = ctx.domain.runSync(ctx.threads.channelConfigBySession(parentConvId));
      const model = background
        ? (settings.backgroundModel || ctx.env.BACKGROUND_MODEL || settings.model || null)
        : (ch?.config.model || settings.model || null);
      const thinkingLevel = ch?.config.thinkingLevel ?? null;
      return { model, thinkingLevel };
    },
  });
}

function createArtifactFormulaRunner(djs: DjsRuntime): ArtifactFormulaRunner {
  return async (code, params) => {
    const res = await djs.runCode(code, { ...params, params });
    if (!res.ok) {
      throw new Error(`artifact_formula_failed:${res.error ?? "unknown"}`);
    }
    if (!res.valueJson) return null;
    try {
      return JSON.parse(res.valueJson);
    } catch {
      return res.valueJson;
    }
  };
}

export async function refreshArtifactWithBroadcast(
  ctx: KikoContext,
  artifactId: string,
): Promise<ArtifactRefreshResult> {
  const result = await ctx.artifacts.refresh(artifactId, createArtifactFormulaRunner(ctx.djs));
  if (result.changed) {
    const artifact = ctx.artifacts.get(artifactId) ?? null;
    ctx.announce("artifact.updated", {
      artifactId,
      action: "refresh",
      channelId: artifact?.channelId ?? null,
      publishedVersion: result.version,
      artifact,
    });
  }
  return result;
}

export async function renderArtifactForHttp(
  ctx: KikoContext,
  artifactId: string,
  version?: number,
): Promise<{ readonly html: string; readonly version: number; readonly manifestHash: string } | null> {
  if (version !== undefined) {
    const ver = ctx.artifacts.getVersion(artifactId, version);
    if (!ver) return null;
    return { html: ver.html, version: ver.version, manifestHash: ver.manifestHash };
  }
  let artifact = ctx.artifacts.get(artifactId);
  if (!artifact || artifact.publishedVersion <= 0) return null;
  if (artifact.refreshPolicy === "on-visit" && ctx.artifacts.isStale(artifact)) {
    try {
      await refreshArtifactWithBroadcast(ctx, artifactId);
      artifact = ctx.artifacts.get(artifactId) ?? artifact;
    } catch (cause) {
      ctx.warn(`artifact-refresh:${artifactId}`, `on-visit artifact refresh failed for ${artifactId}`, cause);
    }
  }
  const latest = ctx.artifacts.getVersion(artifactId, artifact.publishedVersion);
  if (!latest) return null;
  return { html: latest.html, version: latest.version, manifestHash: latest.manifestHash };
}
