import { NoteStore } from "./memory/notes.js";
import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { Scheduler } from "agents/schedules";
import { PiHarness, ROOT_SESSION } from "agents/harness/pi";
import { isThreadId, ThreadIds, type SettledCursor, type ThreadRow } from "./channels/threads.js";
import { summarizeEntries, summarizeSend } from "./channels/summary.js";
import { MCPClientManager } from "agents/mcp/client";
import { createRegistry, Harness, SystemEntry, type ConversationView, type ConversationWatch, type InboxItem, type TaskId } from "@earendil-works/pi-durable";
import {
  getSupportedThinkingLevels,
  type CredentialStore,
  type MutableModels,
  type ModelThinkingLevel,
} from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { ensureSchema } from "./db/schema.js";
import { JournalStorage } from "./db/journal.js";
import { SettingsStore } from "./persistence/settings.js";
import { Vault } from "./secrets/vault.js";
import { createWorkersAiEmbedder, UnifiedMemory } from "./memory/memory.js";
import { TranscriptIndex } from "./memory/transcript-index.js";
import { ExecutionGuards } from "./runtime/guards.js";
import { McpHub, mcpServerView } from "./mcp/mcp.js";
import { INTEGRATIONS, searchMcpRegistry } from "./mcp/mcp-catalog.js";
import { SubagentPool } from "./runtime/subagents.js";
import {
  HEARTBEAT_ROUTINE_ID,
  HEARTBEAT_TRIAGE_SESSION,
  MORNING_BRIEF_ROUTINE_ID,
  ROUTINE_RETRY_DELAY_S,
  RoutineStore,
  sha256Hex,
  type RoutineInput,
} from "./scheduling/routines.js";
import { isWithinQuietHours, PushNotifier } from "./scheduling/push.js";
import { FileStore } from "./persistence/files.js";
import { SkillStore } from "./memory/skills.js";
import { WorkspaceStore } from "./persistence/workspace.js";
import { PipelineStore, pipelineStepPrompt, type PipelineRunRecord } from "./scheduling/pipelines.js";
import { ReportLedger } from "./memory/reports.js";
import { SurfaceStore, type SurfaceRecord } from "./persistence/surfaces.js";
import { HtmlVisualStore, signShareToken, wrapHtmlVisualDocument } from "./persistence/visuals.js";
import { buildRawMime, EmailStore, parseMimeEmail } from "./channels/email.js";
import type { SurfaceDataPatch } from "@tock/protocol/surface";
import { TaskStore, type TaskRecord } from "./duet/tasks.js";
import { DeliverableStore, type DeliverableRecord } from "./duet/deliverables.js";
import { constantTimeEqual } from "./auth/auth.js";
import { allowedSpec, buildModels, chatModelSpec, installDemoModels, OPENCODE_PROVIDER, parseModelSpec, resolveModel, usesDemo } from "./runtime/models.js";
import { nameChannel } from "./channels/namer.js";
import { StepLog } from "./runtime/steps.js";
import { fileParts, MAIN_THREAD_ID, RpcFailure, splitMentions, type AppEvent, type AssistantMessage, type ChatEvent, type ChatSnapshot, type ChatUpdate, type EntryRecord, type LiveState, type Mention, type RequestTag, type ThreadMeta } from "@tock/protocol";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { createTockExtension, OwnerAnswer, type OwnerAsk } from "./runtime/tools.js";
import { DjsRuntime, type DjsRunResult } from "./dev/djs.js";
import type {
  NotificationUrgency, NotifyResult, QueuedNotificationRecord,
  ClientFrame,
  QueuedSend,
  Env,
  FileMeta,
  OwnerSettings,
  SkillRecord,
  ThinkingLevelOption,
} from "./types.js";
import { ChatLog, type ChatPatch } from "./runtime/chatlog.js";
import { TopicBus } from "./runtime/bus.js";
import { start as startRpc, type RpcHost } from "./ws/rpc.js";

/**
 * What a client gets of the transcript: the prompt and tool-position entries pi records for the model are not its
 * business, and pi's numeric journal ids become the string ids the wire and the client's keys agree on.
 */
const publicEntries = (entries: readonly { readonly id: unknown }[]): readonly EntryRecord[] =>
  entries
    .filter((entry) => !SystemEntry.is(entry as Parameters<typeof SystemEntry.is>[0]))
    .map((entry) => ({ ...entry, id: String(entry.id) } as EntryRecord));

/** How close a send must follow an ask answer to count as the same gesture (picks plus a message), in ms. */
const ANSWER_SEND_WINDOW_MS = 10_000;
/** How long an answered ask may sit with its run not resuming before the sweep treats the run as wedged and ends it. */
const ANSWER_WEDGE_MS = 60_000;

/**
 * t3code's live stream window (orchestration-v2/ThreadLiveEventCoalescer.ts `COALESCE_WINDOW`): the answer being
 * generated reaches subscribers at most once a window, and the window's last text wins, so a burst of provider deltas
 * costs one frame of the newest message instead of one frame per delta.
 */
const STREAMING_WINDOW_MS = 50;

/**
 * The run's live state without the answer being generated: that part streams beside the journal. pi's task id is a
 * number, and the wire's is a string, so it is spelled the wire's way here, once, for every live state that leaves.
 */
const loggedLive = (live: LiveState | null): LiveState | null => {
  if (live === null) return null;
  const run = live.run === undefined ? undefined : { ...live.run, taskId: String(live.run.taskId) };
  const withRun = run === undefined ? live : { ...live, run };
  if (withRun.generation?.message === undefined) return withRun;
  const { message: _message, ...generation } = withRun.generation;
  return { ...withRun, generation };
};

const inputText = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part) => (part && typeof part === "object" && part.type === "text" ? String(part.text) : "")).join("")
      : "";

export const DEFAULT_OWNER = "owner";

const VALID_THINKING_LEVELS = new Set<ThinkingLevelOption>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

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

export class TockDO extends DurableObject<Env> {
  private readonly settingsStore: SettingsStore;
  private readonly vault: Vault;
  private readonly memory: UnifiedMemory;
  private readonly transcriptIndex: TranscriptIndex;
  private readonly guards: ExecutionGuards;
  private readonly mcp: McpHub;
  private readonly subagents: SubagentPool;
  private readonly files: FileStore;
  private readonly skills: SkillStore;
  private readonly workspace: WorkspaceStore;
  private readonly pipelines: PipelineStore;
  private readonly reports: ReportLedger;
  private readonly surfaces: SurfaceStore;
  private readonly visuals: HtmlVisualStore;
  private readonly emails: EmailStore;
  private readonly tasks: TaskStore;
  private readonly deliverables: DeliverableStore;
  private readonly djs: DjsRuntime;
  private readonly routines: RoutineStore;
  private readonly push: PushNotifier;
  private readonly notes: NoteStore;
  private readonly models: MutableModels;
  /** The dev demo model loads off the constructor (the runtime forbids imports there); every model call waits for it. */
  private demoModels: Promise<void> | undefined;
  private readonly credentials: CredentialStore;
  private readonly activeWatches = new Map<string, ConversationWatch>();
  private readonly watchStarting = new Map<string, Promise<void>>();
  /** Each chat's insert-only journal of changes, and the bus its subscribers read them from. */
  private readonly chatLog: ChatLog;
  private readonly bus = new TopicBus<ChatEvent>();
  /** The app's announcements, outside any chat's stream. */
  private readonly announcements = new TopicBus<AppEvent>();
  /** How many chat streams are open on each thread right now, so a run ending can tell whether anyone is watching. */
  private readonly watching = new Map<string, number>();
  /** How far each chat's answer has been streamed: the revision the client applies its appends on. */
  private readonly revisions = new Map<string, number>();
  /** What each stream last carried, so a watch callback that changes nothing writes no sequence step. */
  private readonly liveSent = new Map<string, string>();
  private readonly streamingSent = new Map<string, string>();
  /** What each inbox item's submission was called, so a queue read per delta costs nothing but its JSON. */
  private readonly submissionIds = new Map<string, string | null>();
  /** Each chat's answer text waiting for its next window, and the timer that opens it. */
  private readonly streamingPending = new Map<string, { message: AssistantMessage | null; timer: ReturnType<typeof setTimeout> | undefined }>();
  private readonly queuedSent = new Map<string, string>();
  /** Sends accepted but not yet carried by an entry, in the order pi took them: the placement the projection settles by. */
  private readonly placements = new Map<string, { operationId: string; text: string }[]>();
  private appSeq = 0;
  /** The owner of the accepted socket: one person's durable object, so the last accepted socket names it. */
  private owner = DEFAULT_OWNER;
  private rpcHost: RpcHost | undefined;
  private readonly runningSessions = new Set<string>();
  private readonly queuedSessions = new Set<string>();
  private readonly dirtyTranscriptSessions = new Set<string>();
  private readonly lastUserQuery = new Map<string, string>();
  private readonly lastVisualContext = new Map<string, string>();
  private readonly backgroundSessions = new Set<string>();
  private readonly naming = new Set<string>();
  private readonly pendingAsks = new Map<string, { taskId: TaskId; ask: OwnerAsk; createdAt: number; reminded?: boolean; answered?: boolean; answeredAt?: number }>();
  private readonly threads: ThreadIds;
  private readonly modelsReadyNow = (): Promise<void> => (this.demoModels ??= installDemoModels(this.models, this.env));
  private readonly steps: StepLog;
  private readonly warned = new Set<string>();

  readonly mcpManager = new MCPClientManager("tock", "0.1.0");

  readonly scheduler = new Scheduler({
    callbacks: {
      runRoutine: async (payload: { routineId: string }) => {
        await this.executeRoutine(payload.routineId, false);
      },
      retryRoutine: async (payload: { routineId: string }) => {
        await this.executeRoutine(payload.routineId, true);
      },
      runPipeline: async (payload: { pipelineId: string; input?: string }) => {
        await this.executePipeline(payload.pipelineId, payload.input ?? "");
      },
      advancePipeline: async (payload: { runId: string }) => {
        await this.advancePipelineRun(payload.runId);
      },
      pollMcpEvents: async () => {
        await this.pollMcpEvents();
      },
      sweepStuck: async () => {
        await this.sweepStuck();
      },
      sweepAnswered: async () => {
        await this.sweepStuck();
      },
      runFollowup: async (payload: { sessionId: string; note: string }) => {
        await this.executeFollowup(payload.sessionId, payload.note);
      },
      consolidateMemory: async (payload: { sessionId: string }) => {
        await this.consolidateSessionMemory(payload.sessionId);
      },
    },
  });

  readonly harness = new PiHarness({
    storage: (doStorage) => JournalStorage.open(doStorage, BACKGROUND_CONTEXT),
    harness: async ({ storage, context, onWake }) => {
      const registry = createRegistry();
      const ext = createTockExtension({
        memory: this.memory,
        vault: this.vault,
        guards: this.guards,
        mcp: this.mcp,
        subagents: this.subagents,
        settings: this.settingsStore,
        routines: this.routines,
        files: this.files,
        skills: this.skills,
        workspace: this.workspace,
        reports: this.reports,
        surfaces: this.surfaces,
        visuals: this.visuals,
        tasks: this.tasks,
        deliverables: this.deliverables,
        djs: this.djs,
        getLastUserQuery: (convId) => this.lastUserQuery.get(convId) ?? "",
        getVisualContext: (convId) => this.lastVisualContext.get(convId) ?? "",
        isBackgroundSession: (convId) => this.backgroundSessions.has(convId),
        getChannelForSession: (convId) => this.threads.channelConfigBySession(convId),
        listChannels: () => this.threads.list(),
        createChannel: (input) => this.createChannelByAgent(input),
        postToChannel: (channelId, text) => this.postToChannel(channelId, text),
        readChannelHistory: (channelId, limit) => this.readChannelHistory(channelId, limit),
        searchHistory: (query, channelId, limit) => this.searchHistory(query, channelId, limit),
        sendEmail: (input) => this.sendOutboundEmail(input),
        replyEmail: (input) => this.replyOutboundEmail(input),
        listPipelines: () => this.pipelines.list(),
        runPipeline: (pipelineId, input) => this.executePipeline(pipelineId, input ?? ""),
        resumePipeline: (runId, approved, note) => this.resumePipeline(runId, approved, note),
        scheduleEventPoll: async () => {
          await this.scheduler.set(60, "pollMcpEvents", {});
        },
        onSurfaceUpdated: (surface: SurfaceRecord) => {
          this.announce("surface.updated", surface);
        },
        onTaskUpdated: (task: TaskRecord) => {
          this.announce("task.updated", task);
        },
        onDeliverablePublished: (deliverable: DeliverableRecord) => {
          this.announce("deliverable.published", deliverable);
        },
        notifyOwner: (title, body, urgency, sessionId) => this.notifyOwner(title, body, urgency, sessionId),
        scheduleFollowup: (delay, note, sid) => this.scheduleFollowup(delay, note, sid),
        onAsk: (sessionId, taskId, ask) => this.trackAsk(sessionId, taskId, ask),
        describeMention: (mention) => this.describeMention(mention),
      });
      registry.install(ext);
      await this.modelsReadyNow();
      return Harness.open(storage, { models: this.models, registry, onWake }, context);
    },
  });

  readonly lifecycle = Lifecycle.install(this)
    .use(this.scheduler)
    .use(this.harness)
    .use(this.mcpManager);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ensureSchema(ctx.storage.sql, env.DEFAULT_TIMEZONE ?? "UTC");
    this.threads = new ThreadIds(ctx.storage.sql);
    this.steps = new StepLog(ctx.storage.sql);
    this.threads.thread(ROOT_SESSION);
    this.settingsStore = new SettingsStore(ctx.storage.sql);
    this.vault = new Vault(ctx.storage.sql, env.VAULT_MASTER_KEY ?? "");
    this.memory = new UnifiedMemory(
      ctx.storage,
      env.AI ? createWorkersAiEmbedder(env.AI, env.EMBEDDING_MODEL) : null,
    );
    this.transcriptIndex = new TranscriptIndex(ctx.storage.sql);
    this.guards = new ExecutionGuards();
    this.mcp = new McpHub(ctx.storage, this.vault, this.guards, this.mcpManager);
    this.subagents = new SubagentPool(ctx.storage.sql, this.settingsStore);
    this.files = new FileStore(ctx.storage.sql, env.FILES);
    this.skills = new SkillStore(ctx.storage.sql, this.guards);
    this.workspace = new WorkspaceStore(ctx.storage.sql);
    this.routines = new RoutineStore(ctx.storage.sql, this.scheduler);
    this.pipelines = new PipelineStore(ctx.storage.sql, this.scheduler);
    this.reports = new ReportLedger(ctx.storage.sql);
    this.surfaces = new SurfaceStore(ctx.storage.sql);
    this.visuals = new HtmlVisualStore(ctx.storage.sql);
    this.emails = new EmailStore(ctx.storage.sql);
    this.tasks = new TaskStore(ctx.storage.sql);
    this.deliverables = new DeliverableStore(ctx.storage.sql);
    // A run parked on an owner ask outlives the object (a deploy, an idle eviction): the ask is kept in storage so the
    // answer still finds its task, and the chat still shows that it waits.
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS pending_asks (session_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, ask TEXT NOT NULL, created_at INTEGER NOT NULL)");
    for (const row of ctx.storage.sql.exec<{ session_id: string; task_id: string; ask: string; created_at: number }>("SELECT session_id, task_id, ask, created_at FROM pending_asks"))
      this.pendingAsks.set(row.session_id, { taskId: JSON.parse(row.task_id) as TaskId, ask: JSON.parse(row.ask) as OwnerAsk, createdAt: row.created_at });
    this.notes = new NoteStore(ctx.storage.sql);
    this.chatLog = new ChatLog(ctx.storage.sql);
    this.push = new PushNotifier(ctx.storage.sql, this.vault, this.guards, {
      publicKey: env.VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY,
      subject: env.VAPID_SUBJECT,
    });
    const built = buildModels(this.vault);
    this.models = built.models;
    this.credentials = built.credentials;
    this.djs = new DjsRuntime(ctx.storage.sql, {
      vault: this.vault,
      memory: this.memory,
      guards: this.guards,
      files: this.files,
      workspace: this.workspace,
      notifyOwner: (title, body, urgency) => this.notifyOwner(title, body, urgency),
      scheduleFollowup: (delay, note) => this.scheduleFollowup(delay, note),
      callMcpTool: (server, tool, args) => this.mcp.callTool(server, tool, args),
      isMcpToolReadOnly: (server, tool) => this.mcp.isToolReadOnly(server, tool),
      isMemoryPaused: () => this.settingsStore.get().memoryPaused,
    });
  }

  async onStart(): Promise<void> {
    await this.seedCredentials();
    this.ctx.waitUntil(
      Promise.allSettled([
        this.mcp.dropOrphanServers(),
        this.routines.syncBuiltins(this.settingsStore.get()),
      ]),
    );
  }

  /** OPENCODE_API_KEY (a Cloudflare secret) becomes the vault credential llm:opencode-go on boot, unless one is already set. */
  private async seedCredentials(): Promise<void> {
    const key = this.env.OPENCODE_API_KEY?.trim();
    if (!key || (await this.credentials.read(OPENCODE_PROVIDER))) return;
    await this.credentials.modify(OPENCODE_PROVIDER, async () => ({ type: "api_key", key }));
  }

  override async fetch(request: Request): Promise<Response> {
    await this.lifecycle.start();
    return this.onRequest(request);
  }

  async onRequest(request: Request): Promise<Response> {
    this.guards.resetSlice();
    if (this.mcp.isOAuthCallback(request)) {
      return this.mcp.handleOAuthCallback(request);
    }
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      this.owner = request.headers.get("x-tock-owner") ?? this.owner;
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      // The platform's own accept: the socket is handed to the RPC server as it is, so every request on it is decoded
      // by the group and every chat subscription is a stream on it (t3code's websocket, without the upgrade).
      server.accept();
      this.rpc().attach(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    return Response.json({ ok: true, service: "tock" });
  }

  private async ensureSessionWatch(sessionId: string): Promise<void> {
    if (this.activeWatches.has(sessionId)) return;
    const inflight = this.watchStarting.get(sessionId);
    if (inflight) return inflight;
    const task = (async () => {
      const watch = await this.harness.session(sessionId).watch();
      this.activeWatches.set(sessionId, watch);
      watch.start(async (call) => {
        if (call.kind === "value") {
          try {
            await this.onView(sessionId, call.value);
            this.announceRun(sessionId, call.value);
          } catch (cause) {
            this.warn(`watch:${sessionId}`, `onView failed for session ${sessionId}`, cause);
            this.change(this.threads.thread(sessionId), { error: cause instanceof Error ? cause.message : String(cause) });
          }
        } else {
          this.activeWatches.delete(sessionId);
          this.change(this.threads.thread(sessionId), { error: String(call.error) });
        }
      });
    })();
    this.watchStarting.set(sessionId, task);
    try {
      await task;
    } finally {
      this.watchStarting.delete(sessionId);
    }
  }

  /**
   * Records one change to a chat at the next sequence of its stream and hands it to its subscribers (t3code appends the
   * sequenced event and publishes it on the thread's bus). A patch that changes nothing is not written, so a client's
   * next-sequence check stays exact.
   */
  private change(threadId: string, patch: ChatPatch, sentEntry?: string): ChatUpdate | null {
    if (Object.values(patch).every((value) => value === undefined)) return null;
    const update = this.chatLog.append(threadId, patch, sentEntry);
    this.bus.publish(threadId, update);
    return update;
  }

  /**
   * One watch callback: the entries the stream has not carried, the run's live state without the answer, the steps that
   * changed and the queue, appended as one update. The answer being generated is published beside the journal and never
   * stored (t3code streams the provider's deltas the same way), so the log stays a log of committed change.
   */
  private async onView(sessionId: string, view: ConversationView): Promise<void> {
    const threadId = this.threads.thread(sessionId);
    const stream = this.chatLog.stream(threadId);
    const entries = publicEntries(view.entries);
    const seen = stream.sentEntry === null ? -1 : entries.findIndex((entry) => entry.id === stream.sentEntry);
    const fresh = entries.slice(seen + 1);
    const live = (view.docs["pi.live"] as LiveState | undefined) ?? null;
    const logged = loggedLive(live);
    // The run's live state is journalled when it starts, stops or fails, not on every partial: writing it per delta cost
    // more than ten billed rows a turn, and a client that resumes reads the snapshot's live anyway.
    const marker = TockDO.liveMarker(logged);
    const liveChanged = this.liveSent.get(threadId) !== marker;
    if (liveChanged) this.liveSent.set(threadId, marker);
    const steps = "pi.live" in view.docs ? this.steps.observe(sessionId, view.docs["pi.live"] as Parameters<StepLog["observe"]>[1]) : [];
    // A send is placed once an entry carries it: pi keeps a user entry per accepted send, in order, so the oldest
    // unclaimed placement whose words match the entry is the one that bubble waited for.
    const waiting = this.placements.get(threadId) ?? [];
    const placed: { operationId: string; entryId: string }[] = [];
    for (const entry of fresh) {
      const text = inputText((entry.model ?? [])[0]?.content);
      const at = waiting.findIndex((send) => send.text === text);
      if (at < 0) continue;
      placed.push({ operationId: waiting[at]!.operationId, entryId: entry.id });
      waiting.splice(at, 1);
    }
    if (placed.length) this.placements.set(threadId, waiting);
    const queued = "pi.inbox" in view.docs ? await this.queuedSends(sessionId, view.docs["pi.inbox"]) : undefined;
    const queuedJson = queued === undefined ? undefined : JSON.stringify(queued);
    const queuedChanged = queuedJson !== undefined && this.queuedSent.get(threadId) !== queuedJson;
    if (queuedChanged) this.queuedSent.set(threadId, queuedJson!);
    if (fresh.length) {
      this.dirtyTranscriptSessions.add(sessionId);
      const hasAssistant = fresh.some((entry) =>
        (entry.model ?? []).some((m) => m.role === "assistant" && inputText(m.content).trim().length > 0),
      );
      if (hasAssistant) this.guards.noteSpoke(sessionId);
    }
    const streamingMsg = live?.generation?.message ?? null;
    if (streamingMsg && inputText(streamingMsg.content).trim().length > 0) {
      this.guards.noteSpoke(sessionId);
    }
    this.change(
      threadId,
      {
        ...(fresh.length ? { entries: fresh } : {}),
        ...(liveChanged ? { live: logged } : {}),
        ...(steps.length ? { steps } : {}),
        ...(queuedChanged ? { queued } : {}),
        ...(placed.length ? { placed } : {}),
      },
      fresh.at(-1)?.id,
    );
    this.queueStreaming(threadId, streamingMsg);
  }

  private indexTranscriptEntries(sessionId: string, entries: readonly EntryRecord[]): void {
    const channelId = this.threads.threadOfSession(sessionId) ?? sessionId;
    for (const entry of entries) {
      const models = entry.model ?? [];
      if (models.length > 0) {
        for (let i = 0; i < models.length; i++) {
          const msg = models[i]!;
          if (msg.role !== "user" && msg.role !== "assistant") continue;
          const text = inputText(msg.content).trim();
          if (!text) continue;
          const createdAt = typeof msg.timestamp === "number" ? msg.timestamp : Date.now();
          this.transcriptIndex.indexEntry({
            entryId: `${sessionId}:${entry.id}:${i}`,
            channelId,
            role: msg.role,
            text,
            createdAt,
          });
        }
      } else {
        const rec = entry as unknown as {
          role?: string;
          content?: unknown;
          timestamp?: number;
          data?: { role?: string; content?: unknown; timestamp?: number };
        };
        const role = rec.role ?? rec.data?.role;
        const content = rec.content ?? rec.data?.content;
        if (role !== "user" && role !== "assistant") continue;
        const text = inputText(content).trim();
        if (!text) continue;
        this.transcriptIndex.indexEntry({
          entryId: `${sessionId}:${entry.id}`,
          channelId,
          role,
          text,
          createdAt: rec.timestamp ?? rec.data?.timestamp ?? Date.now(),
        });
      }
    }
  }

  /** Holds the answer's newest text for this chat's window: one publication carries whatever the window accumulated. */
  private queueStreaming(threadId: string, message: AssistantMessage | null): void {
    const pending = this.streamingPending.get(threadId);
    if (pending) {
      pending.message = message;
      return;
    }
    if (this.streamingSent.get(threadId) === JSON.stringify(message)) return;
    const held = { message, timer: undefined as ReturnType<typeof setTimeout> | undefined };
    this.streamingPending.set(threadId, held);
    held.timer = setTimeout(() => this.streaming(threadId), STREAMING_WINDOW_MS);
  }

  /** Publishes the window's text beside the journal, at the chat's next revision (never stored). */
  private streaming(threadId: string): void {
    const pending = this.streamingPending.get(threadId);
    if (!pending) return;
    this.streamingPending.delete(threadId);
    this.streamingSent.set(threadId, JSON.stringify(pending.message));
    const rev = (this.revisions.get(threadId) ?? 0) + 1;
    this.revisions.set(threadId, rev);
    this.bus.publish(threadId, { type: "streaming", seq: this.chatLog.stream(threadId).seq, rev, message: pending.message });
  }

  /**
   * pi still holds queued in the chat's durable inbox, oldest first, keyed by the client's operationId. Read straight
   * from pi's inbox document, so the queue costs no writes of its own and survives a restart with pi.
   *
   * A streaming callback passes the inbox its view already carries and reads no storage for it; an item's operationId
   * is resolved once and kept, so a delta costs nothing the signal that precedes it did not.
   */
  private async queuedSends(sessionId: string, inbox?: unknown): Promise<QueuedSend[]> {
    const items = ((inbox ?? (await this.conversationDoc(sessionId, "pi.inbox"))) as { items?: InboxItem[] } | undefined)?.items?.filter((item) => item.mode !== "write") ?? [];
    if (items.length === 0) return [];
    const storage = await this.harness.storage();
    const sends = await Promise.all(
      items.map(async (item) => {
        const key = String(item.id);
        let requestId = this.submissionIds.get(key);
        if (requestId === undefined) {
          requestId = (await storage.submission(item.id, BACKGROUND_CONTEXT))?.requestId ?? null;
          this.submissionIds.set(key, requestId);
        }
        return { requestId, text: inputText(item.content) };
      }),
    );
    return sends.flatMap(({ requestId, text }) => (requestId === null ? [] : [{ operationId: requestId, text }]));
  }

  /** One of pi's documents for this chat as it stands now, such as pi.inbox or pi.live. */
  private async conversationDoc(sessionId: string, kind: string): Promise<unknown> {
    const conversationId = (await this.harness.conversation(sessionId)).id;
    const storage = await this.harness.storage();
    const record = await storage.findDocument({ kind, scope: { kind: "conversation", conversationId } }, "current", BACKGROUND_CONTEXT);
    return record ? (await storage.document(record.id, "current", BACKGROUND_CONTEXT))?.value : undefined;
  }

  /** Tells the chat's subscribers which sends are still queued, by operationId, so bubbles settle by id. */
  private async announceQueue(sessionId: string): Promise<QueuedSend[]> {
    const threadId = this.threads.thread(sessionId);
    const queued = await this.queuedSends(sessionId);
    const had = this.queuedSessions.has(sessionId);
    if (queued.length > 0) this.queuedSessions.add(sessionId);
    else this.queuedSessions.delete(sessionId);
    const queuedJson = JSON.stringify(queued);
    if ((had || queued.length > 0) && this.queuedSent.get(threadId) !== queuedJson) {
      this.queuedSent.set(threadId, queuedJson);
      this.change(threadId, { queued });
    }
    return queued;
  }

  /** Every socket hears when a chat starts or stops working, not only the one watching it, so other tabs and the notification centre stay true. */
  private announceRun(sessionId: string, value: unknown): void {
    const docs = (value as { docs?: Record<string, unknown> } | undefined)?.docs;
    const live = docs?.["pi.live"] as { run?: unknown; runFailure?: { reason: string; detail?: string } } | undefined;
    if (!docs || !("pi.live" in docs)) return;
    const busy = live?.run !== undefined;
    if (this.runningSessions.has(sessionId) === busy) return;
    if (busy) {
      this.runningSessions.add(sessionId);
      this.guards.startTurn(sessionId);
    } else {
      this.runningSessions.delete(sessionId);
    }
    this.announce("session.status", { sessionId, busy, failure: busy ? undefined : live?.runFailure });
    if (!busy) void this.settleTurn(sessionId, live?.runFailure).catch(() => undefined);
  }

  /**
   * How many sockets are open at all. The RPC server accepts them itself (the platform's `ctx.getWebSockets()` never
   * sees them), so a tab that is open on another chat still counts as someone the notification centre can reach.
   */
  private watchers(): number {
    return this.rpcHost?.open() ?? 0;
  }

  /** Is any open socket showing this chat right now? */
  private viewed(sessionId: string): boolean {
    return (this.watching.get(this.threads.thread(sessionId)) ?? 0) > 0;
  }

  /**
   * A turn ended: the reply's timestamp moves the chat's reply mark, so it reads unread until a client that shows it
   * reports the read cursor past it. With no client open at all, the owner hears about it through push.
   */
  private async settleTurn(sessionId: string, failure: { reason: string; detail?: string } | undefined): Promise<void> {
    const entries = await this.harness.session(sessionId).messages();
    this.dirtyTranscriptSessions.add(sessionId);
    const summary = summarizeEntries(entries);
    const threadId = this.threads.thread(sessionId);
    const reply = entries.flatMap((entry) => entry.model ?? []).findLast((message) => message.role === "assistant");
    if (reply) this.guards.noteSpoke(sessionId);
    const at = failure?.reason === "aborted" ? 0 : typeof reply?.timestamp === "number" ? reply.timestamp : Date.now();
    const meta = this.threads.replied(threadId, at, summary);
    if (meta) this.broadcastMeta(threadId, meta);
    this.routines.settleBySession(
      sessionId,
      failure
        ? { status: "failed", error: failure.detail ?? failure.reason }
        : { status: "done", summary: summary.preview || null },
    );
    if (failure?.reason === "aborted") return;
    if (this.viewed(sessionId) || this.watchers() > 0 || this.backgroundSessions.has(sessionId)) return;
    await this.notifyOwner(meta?.title || summary.title || "Tock", failure ? (failure.detail ?? failure.reason) : summary.preview || "Finished", failure ? "urgent" : "normal", sessionId);
  }

  /** Every tab hears a chat's metadata change (rename, glyph, read cursor), so they stay in step. Never persisted. */
  private broadcastMeta(threadId: string, meta: ThreadMeta): void {
    this.announce("thread.meta", { threadId, meta });
  }

  /**
   * Names a chat from its first message, once, off the reply's path: one small structured call on the chat's own model,
   * the keyword classifier when that fails, times out, or the chat runs on a scripted (faux) model such as the demo. Never overwrites the owner's rename.
   */
  private async nameThread(sessionId: string, text: string, spec: string): Promise<void> {
    const threadId = this.threads.thread(sessionId);
    if (threadId === MAIN_THREAD_ID || this.threads.named(threadId) || this.naming.has(threadId)) return;
    this.naming.add(threadId);
    try {
      await this.modelsReadyNow();
      const resolved = resolveModel(this.models, spec, this.env);
      const model = resolved && !String(resolved.api).startsWith("faux") ? resolved : undefined;
      const plain = splitMentions(text).map((part) => (typeof part === "string" ? part : part.kind === "file" ? fileParts(part.value).name : part.kind === "channel" ? "" : part.value)).join("");
      const named = await nameChannel(
        plain,
        model
          ? async (systemPrompt, prompt, signal) => {
              const reply = await this.models.completeSimple(model, { systemPrompt, messages: [{ role: "user", content: prompt, timestamp: Date.now() }] }, { sessionId: `tock-name-${sessionId}`, signal });
              return reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
            }
          : null,
      );
      const meta = this.threads.name(threadId, named);
      if (meta) this.broadcastMeta(threadId, meta);
    } finally {
      this.naming.delete(threadId);
    }
  }

  private async resolveThread(frame: ClientFrame): Promise<{ frame: ClientFrame; draft?: string }> {
    if (!("sessionId" in frame) || typeof frame.sessionId !== "string" || !isThreadId(frame.sessionId)) return { frame };
    const known = this.threads.session(frame.sessionId);
    if (known) return { frame: { ...frame, sessionId: known } as ClientFrame };
    if (frame.type !== "chat.send") return { frame, draft: frame.sessionId };
    const session = await this.harness.sessions.create();
    await this.syncSessionModel(String(session.id));
    this.threads.bind(frame.sessionId, String(session.id));
    return { frame: { ...frame, sessionId: String(session.id) } as ClientFrame };
  }

  /** A chat the server does not have yet (the client minted its id): it holds nothing until the first send binds it. */
  private draftFrame(frame: ClientFrame): unknown {
    switch (frame.type) {
      case "session.messages":
      case "file.list":
        return [];
      case "chat.abort":
        return { aborted: false };
      default:
        throw new Error("unknown_thread");
    }
  }

  private publicPayload(payload: unknown): unknown {
    if (!payload || typeof payload !== "object" || !("sessionId" in payload)) return payload;
    const sessionId = (payload as { sessionId: unknown }).sessionId;
    if (typeof sessionId !== "string" || isThreadId(sessionId)) return payload;
    return { ...payload, sessionId: this.threads.thread(sessionId) };
  }

  /**
   * One request from a client, as the socket answered it before the transport moved to RPC: the payload was decoded
   * with the same `Requests` table, so the tag picks the work and nothing is re-validated here.
   */
  async request(tag: RequestTag, body: Record<string, unknown>): Promise<unknown> {
    const { frame, draft } = await this.resolveThread({ ...body, type: tag } as ClientFrame);
    if (draft !== undefined) return this.draftFrame(frame);
    switch (frame.type) {
      case "chat.subscribe":
      case "events.subscribe":
        throw new Error("streamed_method");
      case "ask.answer":
        return await this.answerAsk(frame.sessionId ?? ROOT_SESSION, frame.answer);
      case "session.configure":
        return await this.configureSession(frame.sessionId ?? ROOT_SESSION, {
          model: frame.model,
          thinkingLevel: frame.thinkingLevel,
        });
      case "chat.send": {
        const sessionId = frame.sessionId ?? ROOT_SESSION;
        this.backgroundSessions.delete(sessionId);
        this.lastUserQuery.set(sessionId, frame.text);
        const cleanCtx = frame.visualContext
          ? [...frame.visualContext]
              .map((ch) => {
                const c = ch.charCodeAt(0);
                return c < 32 && c !== 10 && c !== 9 ? " " : ch;
              })
              .join("")
              .trim()
          : "";
        if (cleanCtx) {
          this.lastVisualContext.delete(sessionId);
          this.lastVisualContext.set(sessionId, cleanCtx.slice(0, 2000));
          while (this.lastVisualContext.size > 128) {
            const oldest = this.lastVisualContext.keys().next().value;
            if (oldest !== undefined) this.lastVisualContext.delete(oldest);
            else break;
          }
        } else {
          this.lastVisualContext.delete(sessionId);
        }
        const resumed = this.threads.sent(this.threads.thread(sessionId), summarizeSend(frame.text), Date.now());
        if (resumed) this.broadcastMeta(this.threads.thread(sessionId), resumed);
        if (frame.model || frame.thinkingLevel) {
          await this.configureSession(sessionId, {
            model: frame.model,
            thinkingLevel: frame.thinkingLevel,
          });
        } else {
          await this.syncSessionModel(sessionId);
        }
        // Keyur: sending ends the run. A run that is working or parked on an unanswered ask is aborted and its ask cleared
        // before the message starts the next turn, so nothing from the old run keeps going. An ask the owner just answered
        // (picks plus a message) keeps its run: the answer lands first and the message follows it.
        // Whether a run is going is read from pi's own durable live document, never only from this object's memory: after a
        // restart `runningSessions` and `pendingAsks` start empty while pi still holds the run, and a send that trusted them
        // queued behind a run nobody could end (the chat that sat on "Thinking 11h" and swallowed every message).
        const ask = this.pendingAsks.get(sessionId);
        // "Just answered" is the same moment as the send (the client answers the picks, then sends). An ask answered
        // earlier whose run never resumed is a wedge like any other, so it does not shield the run.
        const justAnswered = ask?.answered === true && Date.now() - (ask.answeredAt ?? 0) < ANSWER_SEND_WINDOW_MS;
        const text = await this.takeOver(sessionId, frame.text, justAnswered);
        // The placement is recorded before the watch can see pi's user entry: a turn's first view can land before
        // `submit` returns, and an entry nobody claimed is a bubble that never settles.
        if (frame.operationId !== undefined) {
          const threadId = this.threads.thread(sessionId);
          this.placements.set(threadId, [...(this.placements.get(threadId) ?? []), { operationId: frame.operationId, text }]);
        }
        await this.ensureSessionWatch(sessionId);
        this.guards.startTurn(sessionId);
        const receipt = await this.harness.submit(text, {
          session: sessionId,
          operationId: frame.operationId,
          onAbort: "keep",
        });
        await this.scheduler.set(300, "consolidateMemory", { sessionId }, { idempotent: true });
        void this.nameThread(sessionId, frame.text, chatModelSpec(this.env, frame.model ?? this.settingsStore.get().model)).catch(() => undefined);
        return { ...receipt, queued: await this.announceQueue(sessionId) };
      }
      case "chat.abort": {
        const sessionId = frame.sessionId ?? ROOT_SESSION;
        const aborted = await this.harness.abort({ session: sessionId, operationId: frame.operationId });
        const ask = this.pendingAsks.get(sessionId);
        if (ask && frame.operationId === undefined) this.trackAsk(sessionId, ask.taskId, null);
        if (frame.operationId === undefined && (await this.queuedSends(sessionId)).length > 0) {
          await this.harness.session(sessionId).continue();
        }
        if (frame.operationId === undefined && !aborted) {
          this.runningSessions.delete(sessionId);
          this.liveSent.delete(this.threads.thread(sessionId));
          this.announce("session.status", { sessionId, busy: false });
        }
        return { aborted, queued: await this.announceQueue(sessionId) };
      }
      case "chat.steer": {
        const sessionId = frame.sessionId ?? ROOT_SESSION;
        const queued = await this.queuedSends(sessionId);
        const target = queued.find((q) => q.operationId === frame.operationId);
        if (!target) return { accepted: false, queued };
        await this.harness.abort({ session: sessionId, operationId: frame.operationId });
        await this.harness.abort({ session: sessionId });
        const steeredOpId = `${frame.operationId}:steer:${Date.now()}`;
        this.lastUserQuery.set(sessionId, target.text);
        await this.ensureSessionWatch(sessionId);
        this.guards.startTurn(sessionId);
        const receipt = await this.harness.submit(target.text, {
          session: sessionId,
          operationId: steeredOpId,
          onAbort: "keep",
        });
        return { ...receipt, queued: await this.announceQueue(sessionId) };
      }
      case "session.list":
        return await this.listSessionSummaries();
      case "session.settled":
        return { threads: this.listed(this.threads.settledPage(frame.before satisfies SettledCursor, frame.limit), await this.busySessions()) };
      case "session.search":
        return { threads: this.listed(this.threads.search(frame.query, frame.limit ?? 20), await this.busySessions()) };
      case "owner.get": {
        const email = this.owner;
        const local = email.split("@")[0] || email;
        return { email, name: local.charAt(0).toUpperCase() + local.slice(1) };
      }
      case "session.create": {
        const session = await this.harness.sessions.create();
        await this.syncSessionModel(session.id);
        return { id: this.threads.thread(String(session.id)) };
      }
      case "thread.update": {
        const { type: _type, threadId, ...patch } = frame;
        const meta = this.threads.update(threadId, patch);
        this.broadcastMeta(threadId, meta);
        return { threadId, meta };
      }
      case "thread.read": {
        const meta = this.threads.read(frame.threadId, frame.at);
        if (meta) this.broadcastMeta(frame.threadId, meta);
        return { threadId: frame.threadId, meta: meta ?? this.threads.meta(frame.threadId) ?? null };
      }
      case "thread.delete": {
        const sessionId = this.threads.session(frame.threadId);
        this.lastVisualContext.delete(frame.threadId);
        if (sessionId) this.lastVisualContext.delete(sessionId);
        return { deleted: this.threads.remove(frame.threadId) };
      }
      case "session.messages":
        return publicEntries(await this.harness.messages({ session: frame.sessionId ?? ROOT_SESSION }));
      case "settings.get":
        return this.settingsStore.get();
      case "settings.update":
        return await this.updateSettings(frame.patch);
      case "models.list":
        return this.listAvailableModels(frame.provider);
      case "models.refresh":
        return await this.refreshModels(frame.providers);
      case "vault.list":
        return this.vault.listMeta().filter((meta) => meta.scopes !== "llm");
      case "vault.set":
        if (this.vault.listMeta().some((meta) => meta.name === frame.name && meta.scopes === "llm")) {
          throw new Error(`secret_exists:${frame.name}`);
        }
        await this.vault.set(
          frame.name,
          frame.value,
          frame.description,
          frame.scopes,
          frame.origin,
        );
        await this.mcp.invalidateSecret(frame.name);
        return { name: frame.name, saved: true };
      case "vault.update":
        await this.vault.update(frame.name, {
          rename: frame.rename,
          value: frame.value,
          description: frame.description,
          origin: frame.origin,
        });
        await this.mcp.invalidateSecret(frame.name);
        if (frame.rename) await this.mcp.invalidateSecret(frame.rename);
        return { name: frame.rename ?? frame.name, saved: true };
      case "vault.delete": {
        const deleted = this.vault.delete(frame.name);
        if (deleted) await this.mcp.invalidateSecret(frame.name);
        return { deleted };
      }
      case "thread.configure": {
        const config = this.threads.configureChannel(frame.threadId, frame.patch);
        this.announce("thread.configured", { threadId: frame.threadId, config });
        return config;
      }
      case "mcp.list":
        return this.mcp.listServerViews();
      case "mcp.upsert":
        return mcpServerView(
          await this.mcp.upsertServer(frame.name, frame.url, frame.headers, frame.authMode),
        );
      case "mcp.test":
        return mcpServerView(await this.mcp.checkServer(frame.idOrName));
      case "mcp.enable":
        return mcpServerView(await this.mcp.setEnabled(frame.idOrName, frame.enabled));
      case "mcp.delete":
        return { deleted: await this.mcp.deleteServer(frame.idOrName) };
      case "mcp.connectOAuth":
        return await this.mcp.connectOAuth(frame.name, frame.url, frame.callbackHost);
      case "mcp.freshSignIn":
        return await this.mcp.freshSignIn(frame.idOrName, frame.callbackHost);
      case "mcp.reconnect":
        return await this.mcp.reconnect(frame.idOrName, frame.callbackHost);
      case "mcp.tools":
        return { tools: await this.mcp.discoverTools(frame.serverName, frame.force ?? false) };
      case "mcp.catalog":
        return { integrations: INTEGRATIONS };
      case "mcp.registrySearch":
        return await searchMcpRegistry(frame.query, frame.cursor);
      case "routine.list":
        return this.routines.list();
      case "routine.runs":
        return this.routines.listRuns(frame.routineId, frame.limit ?? 25);
      case "routine.upsert":
        return await this.routines.upsert(frame.routine, this.settingsStore.get().timezone);
      case "routine.delete":
        return { deleted: await this.routines.delete(frame.routineId) };
      case "pipeline.list":
        return this.pipelines.list();
      case "pipeline.upsert":
        return await this.pipelines.upsert(
          frame.pipeline,
          (channelId) => Boolean(this.threads.session(channelId)),
        );
      case "pipeline.delete":
        return { deleted: await this.pipelines.delete(frame.pipelineId) };
      case "pipeline.run":
        return await this.executePipeline(frame.pipelineId, frame.input ?? "");
      case "pipeline.resume":
        return await this.resumePipeline(frame.runId, frame.approved ?? true, frame.note);
      case "pipeline.runs":
        return this.pipelines.listRuns(frame.pipelineId, frame.limit ?? 20);
      case "workspace.list":
        return { files: this.workspace.list(frame.prefix) };
      case "workspace.read":
        return { path: frame.path, content: this.workspace.read(frame.path) };
      case "workspace.write":
        return this.workspace.write(frame.path, frame.content);
      case "workspace.delete":
        return { deleted: this.workspace.delete(frame.path) };
      case "surface.list":
        return { surfaces: this.surfaces.list({ channelId: frame.channelId, status: frame.status }) };
      case "surface.get":
        return { surface: this.surfaces.get(frame.surfaceId) ?? null };
      case "surface.action": {
        const sessionId = frame.sessionId;
        const channelId = this.threads.channelConfigBySession(sessionId)?.threadId ?? null;
        const checked = this.surfaces.validateAction(frame.surfaceId, frame.version, frame.target, frame.values, channelId);
        if (!checked.ok) return { ok: false, error: checked.error };
        this.announce("surface.updated", checked.surface);
        const payload = JSON.stringify({
          surfaceId: checked.surface.id,
          title: checked.surface.title ?? checked.surface.id,
          event: checked.event,
          values: checked.values,
        });
        const message = `[surface-action] ${payload}`;
        this.backgroundSessions.delete(sessionId);
        await this.syncSessionModel(sessionId);
        const text = await this.takeOver(sessionId, message, false);
        this.lastUserQuery.set(sessionId, text);
        await this.ensureSessionWatch(sessionId);
        this.guards.startTurn(sessionId);
        await this.harness.submit(text, { session: sessionId, onAbort: "keep" });
        await this.announceQueue(sessionId);
        return { ok: true, event: checked.event, surfaceId: checked.surface.id, version: checked.surface.version };
      }
      case "surface.close": {
        const closed = this.surfaces.close(frame.surfaceId);
        if (closed) this.announce("surface.updated", closed);
        return { surface: closed };
      }
      case "surface.delete":
        return { deleted: this.surfaces.delete(frame.surfaceId) };
      case "visual.share":
        return await this.createVisualShareToken(frame.visualId, frame.ttlSeconds);
      case "visual.unshare":
        return { revoked: this.revokeVisualShareToken(frame.visualId) };
      case "proactive.sync":
        return await this.syncProactiveRoutines();
      case "notifications.list":
        return this.push.listQueued();
      case "notifications.flush":
        return await this.flushQueuedNotifications();
      case "task.list":
        return {
          tasks: this.tasks.list({
            channelId: frame.channelId,
            status: frame.status,
            limit: frame.limit,
          }),
        };
      case "task.decide": {
        const task = this.tasks.decideByOwner(frame.taskId, frame.status);
        this.announce("task.updated", task);
        return task;
      }
      case "task.delete":
        return { deleted: this.tasks.delete(frame.taskId) };
      case "deliverable.list":
        return {
          deliverables: this.deliverables.list({
            channelId: frame.channelId,
            taskId: frame.taskId,
            limit: frame.limit,
          }),
        };
      case "deliverable.delete":
        return { deleted: this.deliverables.delete(frame.deliverableId) };
      case "memory.topics":
        return { topics: this.memory.listTopics(frame.channelId) };
      case "memory.deleteTopic":
        return { deleted: this.memory.deleteTopic(frame.topic, frame.channelId) };
      case "memory.reset":
        return this.memory.reset(frame.channelId ?? null);
      case "skill.list":
        return this.skills.list();
      case "skill.upsert":
        return this.skills.upsert({
          name: frame.name,
          description: frame.description,
          bodyMd: frame.bodyMd,
          files: frame.files,
        });
      case "skill.update":
        return this.skills.update(frame.name, { description: frame.description, bodyMd: frame.bodyMd });
      case "skill.import":
        return await this.skills.importSource(frame.source);
      case "skill.delete":
        return { deleted: this.skills.delete(frame.name) };
      case "file.list":
        return this.files.list(frame.sessionId);
      case "file.delete":
        return { deleted: await this.files.delete(frame.fileId) };
      case "push.subscribe":
        return this.push.subscribe(frame.endpoint, frame.p256dh, frame.auth, frame.label);
      case "push.list":
        return { devices: this.push.listDevices(frame.endpoint) };
      case "notes.list":
        return this.notes.list();
      case "notes.put": {
        const changed = this.notes.put(frame.notes);
        if (changed.length) this.announce("notes.sync", { put: changed });
        return { changed: changed.length };
      }
      case "notes.read":
        this.notes.read(frame);
        this.announce("notes.sync", { read: { chat: frame.chat ?? null, all: frame.all === true } });
        return { ok: true };
      case "notes.drop":
        this.notes.drop(frame.ids);
        this.announce("notes.sync", { drop: frame.ids });
        return { ok: true };
      case "push.unsubscribe":
        return { deleted: this.push.unsubscribe(frame.endpoint) };
      case "memory.get":
        return {
          core: this.memory.getCore(),
          ...(frame.channelId ? { channel: this.memory.getChannelMemory(frame.channelId) } : {}),
          openItems: this.memory.listOpenItems("open", frame.channelId),
          recent: this.memory.recent(10, frame.channelId),
        };
      case "memory.search":
        return await this.memory.searchHybrid(frame.query, frame.limit ?? 8, frame.channelId);
    }
  }

  /** Sessions the harness reports busy; every session it knows is bound to a thread id on the way. */
  private async busySessions(): Promise<ReadonlySet<string>> {
    // pi's own list is a speed-up for the busy flags, never the source of the rows: a pi that cannot answer leaves the
    // sidebar readable from its summary rows instead of failing the whole request.
    const sessions = await this.harness.sessions
      .list()
      .catch((cause) => {
        this.warn("session.list", "pi sessions could not be listed", cause);
        return [];
      });
    for (const session of sessions) {
      const sid = String(session.id);
      this.threads.thread(sid);
      if (session.busy) void this.ensureSessionWatch(sid).catch(() => undefined);
    }
    return new Set(sessions.filter((session) => session.busy).map((session) => String(session.id)));
  }

  private listed(rows: readonly ThreadRow[], busy: ReadonlySet<string>) {
    return rows.map(({ session, ...row }) => ({
      ...row,
      busy: busy.has(session),
      needs: this.pendingAsks.get(session)?.ask.question ?? null,
      needsKind: this.pendingAsks.get(session)?.ask.kind ?? null,
    }));
  }

  /**
   * The sidebar's list, as t3code's shell snapshot: every chat from its summary row (never its transcript), with
   * settled chats past the newest NEWEST_SETTLED_KEPT left out and counted in `olderSettled`; session.settled pages
   * them. Auto-settle runs first, as t3code's settlement sweep does, so the list is never staler than the request.
   */
  private async listSessionSummaries() {
    const busy = await this.busySessions();
    for (const { id, session } of this.threads.unsummarized()) await this.backfillSummary(id, session);
    const held = (session: string) => busy.has(session) || this.pendingAsks.has(session) || this.queuedSessions.has(session);
    const settled = this.threads.autoSettle(Date.now(), held);
    if (settled.length) this.announce("threads.settled", { settled: settled.map(({ threadId, meta }) => ({ threadId, settledAt: meta.settledAt })) });
    const cut = this.threads.settledCut();
    const rows = this.threads.list().filter((row) => !cut || !row.meta.archived || (row.meta.settledAt ?? 0) >= cut.before);
    return { threads: this.listed(rows, busy), olderSettled: cut };
  }

  /**
   * One row's summary, from its transcript. A row whose pi conversation is gone (pi restarted without it, or a leftover id)
   * keeps the title and preview it stored and is read again on the next list, so one orphan never empties the sidebar.
   */
  private async backfillSummary(threadId: string, session: string): Promise<void> {
    try {
      this.threads.summarize(threadId, summarizeEntries(await this.harness.session(session).messages()));
    } catch (cause) {
      this.warn(`session.list:${threadId}`, `pi session ${session} could not be read for ${threadId}`, cause);
    }
  }

  /** One line per key, so a row that fails on every list does not fill the log. */
  private warn(key: string, message: string, cause: unknown): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(`${message}:`, cause instanceof Error ? cause.message : cause);
  }

  private async syncSessionModel(sessionId: string): Promise<void> {
    const chCfg = this.threads.channelConfigBySession(sessionId)?.config;
    const rawSpec = chCfg?.model ?? this.settingsStore.get().model;
    const parsed = parseModelSpec(chatModelSpec(this.env, rawSpec));
    const thinking =
      chCfg?.thinkingLevel && VALID_THINKING_LEVELS.has(chCfg.thinkingLevel as ThinkingLevelOption)
        ? (chCfg.thinkingLevel as ThinkingLevelOption)
        : undefined;
    if (!parsed && !thinking) return;
    if (thinking) {
      const conv = await this.harness.conversation(sessionId);
      await conv.configure(
        {
          ...(parsed ? { model: { provider: parsed.provider, modelId: parsed.id } } : {}),
          thinkingLevel: thinking,
        },
        BACKGROUND_CONTEXT,
      );
      return;
    }
    if (parsed) {
      await this.harness.session(sessionId).setModel(parsed);
    }
  }

  async listSessions() {
    await this.lifecycle.start();
    return await this.listSessionSummaries();
  }

  async listAvailableModels(provider?: string): Promise<Array<{
    provider: string;
    id: string;
    name: string;
    reasoning: boolean;
    thinkingLevels: ModelThinkingLevel[];
    contextWindow: number;
    cost: { input: number; output: number };
  }>> {
    await this.modelsReadyNow();
    const providers = provider ? [provider] : this.models.getProviders().map((p) => p.id);
    const out: Array<{
      provider: string;
      id: string;
      name: string;
      reasoning: boolean;
      thinkingLevels: ModelThinkingLevel[];
      contextWindow: number;
      cost: { input: number; output: number };
    }> = [];
    for (const pid of providers) {
      for (const m of this.models.getModels(pid)) {
        out.push({
          provider: m.provider,
          id: m.id,
          name: m.name,
          reasoning: m.reasoning,
          thinkingLevels: getSupportedThinkingLevels(m),
          contextWindow: m.contextWindow,
          cost: { input: m.cost.input, output: m.cost.output },
        });
      }
    }
    return out;
  }

  async refreshModels(providers?: readonly string[]): Promise<{ refreshed: boolean; errorCount: number }> {
    await this.lifecycle.start();
    const res = await this.models.refresh({ providers: providers ? [...providers] : undefined, force: true });
    return { refreshed: !res.aborted, errorCount: res.errors.size };
  }

  async listProviders(): Promise<Array<{ id: string; name: string; configured: boolean }>> {
    await this.lifecycle.start();
    const creds = new Set((await this.credentials.list()).map((c) => c.providerId));
    return this.models.getProviders().map((p) => ({
      id: p.id,
      name: p.name,
      configured: creds.has(p.id),
    }));
  }

  async setProviderCredential(
    providerId: string,
    apiKey: string,
  ): Promise<{ saved: true; providerId: string }> {
    await this.lifecycle.start();
    await this.credentials.modify(providerId, async () => ({ type: "api_key", key: apiKey }));
    return { saved: true, providerId };
  }

  async deleteProviderCredential(
    providerId: string,
  ): Promise<{ deleted: true; providerId: string }> {
    await this.lifecycle.start();
    await this.credentials.delete(providerId);
    return { deleted: true, providerId };
  }

  async configureSession(
    sessionId: string,
    opts: { model?: string; thinkingLevel?: ThinkingLevelOption },
  ): Promise<{
    sessionId: string;
    model?: { provider: string; id: string };
    thinkingLevel?: ThinkingLevelOption;
  }> {
    await this.lifecycle.start();
    const conv = await this.harness.conversation(sessionId);
    const parsedModel = opts.model ? parseModelSpec(allowedSpec(this.env, opts.model)) : undefined;
    if (opts.model && !parsedModel) {
      throw new Error("invalid_model_spec");
    }
    await conv.configure(
      {
        ...(parsedModel
          ? { model: { provider: parsedModel.provider, modelId: parsedModel.id } }
          : {}),
        ...(opts.thinkingLevel ? { thinkingLevel: opts.thinkingLevel } : {}),
      },
      BACKGROUND_CONTEXT,
    );
    return { sessionId, model: parsedModel ?? undefined, thinkingLevel: opts.thinkingLevel };
  }

  async getHealth(): Promise<{
    ok: true;
    settings: OwnerSettings;
    activeSubagents: number;
    mcpServers: number;
    skills: number;
    files: number;
    pushPublicKey: string | null;
  }> {
    await this.lifecycle.start();
    return {
      ok: true,
      settings: this.settingsStore.get(),
      activeSubagents: this.subagents.runningCount,
      mcpServers: this.mcp.listServers().length,
      skills: this.skills.list().length,
      files: this.files.list().length,
      pushPublicKey: this.env.VAPID_PUBLIC_KEY ?? null,
    };
  }

  async updateSettings(patch: Partial<Omit<OwnerSettings, "updatedAt">>): Promise<OwnerSettings> {
    await this.lifecycle.start();
    for (const key of ["model", "backgroundModel", "fallbackModel"] as const) {
      if (patch[key] && !allowedSpec(this.env, patch[key])) throw new Error("invalid_model_spec");
    }
    const updated = this.settingsStore.update(patch);
    if (patch.model) {
      const parsed = parseModelSpec(patch.model);
      if (parsed) {
        await this.harness.session(ROOT_SESSION).setModel(parsed);
      }
    }
    if (
      patch.proactiveHeartbeat !== undefined ||
      patch.morningBriefTime !== undefined ||
      patch.timezone !== undefined
    ) {
      await this.routines.syncBuiltins(updated, patch.timezone !== undefined);
    }
    return updated;
  }

  async syncProactiveRoutines() {
    await this.lifecycle.start();
    return this.routines.syncBuiltins(this.settingsStore.get());
  }

  async notifyOwnerNow(
    title: string,
    body: string,
    urgency: NotificationUrgency = "normal"
  ): Promise<NotifyResult> {
    await this.lifecycle.start();
    return this.notifyOwner(title, body, urgency);
  }

  async listQueuedNotifications(): Promise<QueuedNotificationRecord[]> {
    await this.lifecycle.start();
    return this.push.listQueued();
  }

  async flushQueuedNotifications(): Promise<{ flushed: number; items: QueuedNotificationRecord[] }> {
    await this.lifecycle.start();
    const items = this.push.drainQueued();
    if (items.length > 0) {
      const summary = items.map((n) => `- [${n.urgency}] ${n.title}: ${n.body}`).join("\n");
      this.announce("notification.digest", { count: items.length, items, ts: Date.now() });
      await this.push.deliverOffline(`Tock Digest (${items.length})`, summary, "normal");
    }
    return { flushed: items.length, items };
  }

  async setSecret(
    name: string,
    value: string,
    description = "",
    scopes = "",
    origin = "",
  ): Promise<{ saved: true }> {
    await this.lifecycle.start();
    await this.vault.set(name, value, description, scopes, origin);
    return { saved: true };
  }

  async listSecrets() {
    await this.lifecycle.start();
    return this.vault.listMeta();
  }

  async uploadFile(
    name: string,
    mime: string,
    bytes: Uint8Array,
    sessionId?: string,
  ): Promise<FileMeta> {
    await this.lifecycle.start();
    return this.files.put(name, mime, bytes, sessionId ?? null);
  }

  async renderHtmlVisual(
    visualId: string,
    origin?: string,
  ): Promise<{ readonly document: string; readonly version: number } | null> {
    const found = this.visuals.get(visualId);
    if (!found) return null;
    const roughUrl = origin ? `${origin.replace(/\/+$/, "")}/vendor/rough.js?v=4.6.6` : undefined;
    return { document: wrapHtmlVisualDocument(found.title, found.html, { roughUrl }), version: found.version };
  }

  async createVisualShareToken(
    visualId: string,
    ttlSeconds?: number,
  ): Promise<{ readonly token: string; readonly urlPath: string; readonly exp?: number }> {
    await this.lifecycle.start();
    const found = this.visuals.get(visualId);
    if (!found) throw new Error(`visual_not_found:${visualId}`);
    const nonce = crypto.randomUUID().replace(/-/g, "");
    this.visuals.setShareToken(visualId, nonce);
    const exp = ttlSeconds !== undefined ? Date.now() + ttlSeconds * 1000 : undefined;
    const token = await signShareToken(
      { owner: this.owner, visualId, nonce, ...(exp !== undefined ? { exp } : {}) },
      this.env.VAULT_MASTER_KEY ?? "",
    );
    return { token, urlPath: `/p/${token}`, ...(exp !== undefined ? { exp } : {}) };
  }

  revokeVisualShareToken(visualId: string): boolean {
    return this.visuals.setShareToken(visualId, null) !== null;
  }

  async renderSharedHtmlVisual(
    visualId: string,
    nonce: string,
    origin?: string,
  ): Promise<{ readonly document: string; readonly version: number } | null> {
    const found = this.visuals.get(visualId);
    if (!found || !found.shareToken || !constantTimeEqual(found.shareToken, nonce)) {
      return null;
    }
    const roughUrl = origin ? `${origin.replace(/\/+$/, "")}/vendor/rough.js?v=4.6.6` : undefined;
    return { document: wrapHtmlVisualDocument(found.title, found.html, { roughUrl }), version: found.version };
  }

  /** Executes an authenticated OpenUI Query() or Mutation() tool call inside this owner's DO. */
  async callOpenUITool(
    toolName: string,
    args: Record<string, unknown> = {},
    readOnly = false,
  ): Promise<{ readonly status: number; readonly bodyJson: string }> {
    await this.lifecycle.start();
    const ok = (data: unknown) => ({ status: 200, bodyJson: JSON.stringify({ ok: true, data }) });
    const fail = (status: number, error: string) => ({ status, bodyJson: JSON.stringify({ ok: false, error }) });
    const READ_ONLY_BUILTINS = new Set([
      "system_status",
      "tasks_list",
      "routines_list",
      "memory_search",
      "sessions_list",
      "files_list",
      "deliverables_list",
      "skills_list",
      "mcp_servers_list",
    ]);
    if (readOnly && !toolName.startsWith("mcp:") && !READ_ONLY_BUILTINS.has(toolName)) {
      return fail(403, `openui_query_readonly_violation:${toolName}`);
    }
    const safeArgs = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    const str = (key: string) => (typeof safeArgs[key] === "string" ? safeArgs[key].trim() : "");
    const num = (key: string, fallback: number, min: number, max: number) => {
      const n = Number(safeArgs[key]);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
    };

    try {
      switch (toolName) {
        case "system_status": {
          const settings = this.settingsStore.get();
          const now = Date.now();
          return ok({
            ok: true,
            timestamp: now,
            isoTime: new Date(now).toISOString(),
            activeSubagents: this.subagents.runningCount,
            mcpServers: this.mcp.listServers().length,
            skills: this.skills.list().length,
            files: this.files.list().length,
            tasksOpen: this.tasks.list({ status: "active", limit: 200 }).length,
            routinesEnabled: this.routines.list().filter((r) => r.enabled).length,
            model: settings.model,
            timezone: settings.timezone,
          });
        }
        case "tasks_list": {
          const rawStatus = str("status") || "all";
          const allowedStatuses = new Set([
            "all",
            "active",
            "proposed",
            "working",
            "needs_input",
            "suggested_done",
            "to_do",
            "completed",
            "dismissed",
          ]);
          const status = (allowedStatuses.has(rawStatus) ? rawStatus : "all") as Parameters<typeof this.tasks.list>[0] extends infer P
            ? P extends { status?: infer S }
              ? S
              : never
            : never;
          const limit = num("limit", 50, 1, 100);
          const tasks = this.tasks.list({ status, limit });
          const openCount = tasks.filter((t) => t.status !== "completed" && t.status !== "dismissed").length;
          const doneCount = tasks.filter((t) => t.status === "completed").length;
          return ok({ tasks, total: tasks.length, openCount, doneCount });
        }
        case "task_create": {
          const title = str("title");
          if (!title) return fail(400, "task_title_required");
          const description = str("description") || undefined;
          const rawStatus = str("status");
          const status = rawStatus === "proposed" || rawStatus === "working" || rawStatus === "to_do" ? rawStatus : "to_do";
          const task = this.tasks.propose({ title, description, status, source: "openui" });
          this.announce("task.updated", task);
          return ok({ task });
        }
        case "task_update": {
          const id = str("id");
          const rawStatus = str("status");
          const allowed = new Set([
            "proposed",
            "working",
            "needs_input",
            "suggested_done",
            "to_do",
            "completed",
            "dismissed",
          ]);
          if (!id || !allowed.has(rawStatus)) {
            return fail(400, "invalid_task_update");
          }
          const task = this.tasks.decideByOwner(id, rawStatus as TaskRecord["status"]);
          this.announce("task.updated", task);
          return ok({ task });
        }
        case "routines_list": {
          const routines = this.routines.list();
          return ok({
            routines,
            total: routines.length,
            enabledCount: routines.filter((r) => r.enabled).length,
          });
        }
        case "routine_toggle": {
          const id = str("id");
          const existing = id ? this.routines.get(id) : undefined;
          if (!existing) return fail(404, "routine_not_found");
          const nextEnabled = typeof safeArgs.enabled === "boolean" ? safeArgs.enabled : !existing.enabled;
          const routine = await this.routines.upsert({
            id: existing.id,
            name: existing.name,
            schedule: existing.schedule,
            scheduleType: existing.scheduleType,
            prompt: existing.prompt,
            checkScript: existing.checkScript ?? null,
            quietIfUnchanged: existing.quietIfUnchanged,
            enabled: nextEnabled,
            channelId: existing.channelId,
            watchKind: existing.watchKind,
            watchTarget: existing.watchTarget,
          });
          return ok({ routine });
        }
        case "memory_search": {
          const query = str("query");
          const limit = num("limit", 10, 1, 30);
          const items = query ? this.memory.search(query, limit) : [];
          return ok({ items, total: items.length });
        }
        case "sessions_list": {
          const res = await this.listSessions();
          const sessions = Array.isArray(res) ? res : (res as { sessions?: unknown[] }).sessions ?? [];
          return ok({ sessions, total: sessions.length });
        }
        case "files_list": {
          const sessionId = str("sessionId") || undefined;
          const files = this.files.list(sessionId);
          return ok({ files, total: files.length });
        }
        case "deliverables_list": {
          const limit = num("limit", 30, 1, 100);
          const deliverables = this.deliverables.list({ limit });
          return ok({ deliverables, total: deliverables.length });
        }
        case "skills_list": {
          const skills = this.skills.list();
          return ok({ skills, total: skills.length });
        }
        case "mcp_servers_list": {
          const servers = this.mcp.listServerViews();
          return ok({ servers, total: servers.length });
        }
        case "mcp_call": {
          const server = str("server");
          const tool = str("tool");
          const callArgs =
            safeArgs.args && typeof safeArgs.args === "object" && !Array.isArray(safeArgs.args)
              ? (safeArgs.args as Record<string, unknown>)
              : {};
          if (!server || !tool) return fail(400, "mcp_server_and_tool_required");
          const data = await this.mcp.callTool(server, tool, callArgs);
          return ok(data);
        }
        default: {
          if (toolName.startsWith("mcp:")) {
            const parts = toolName.split(":");
            const server = parts[1]?.trim() ?? "";
            const tool = parts.slice(2).join(":").trim();
            if (server && tool) {
              if (readOnly && !this.mcp.isToolReadOnly(server, tool)) {
                return fail(403, `openui_query_mcp_not_readonly:${server}:${tool}`);
              }
              const data = await this.mcp.callTool(server, tool, safeArgs);
              return ok(data);
            }
          }
          return fail(404, `unknown_openui_tool:${toolName}`);
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return fail(500, msg.slice(0, 300));
    }
  }

  async getFile(id: string): Promise<{ meta: FileMeta; bytes: Uint8Array } | null> {
    await this.lifecycle.start();
    return this.files.get(id);
  }

  async listFiles(sessionId?: string): Promise<FileMeta[]> {
    await this.lifecycle.start();
    return this.files.list(sessionId);
  }

  async upsertSkill(input: {
    name?: string;
    description?: string;
    bodyMd: string;
    files?: Record<string, string>;
  }): Promise<SkillRecord> {
    await this.lifecycle.start();
    return this.skills.upsert(input);
  }

  async importSkill(source: string): Promise<SkillRecord[]> {
    await this.lifecycle.start();
    return this.skills.importSource(source);
  }

  async listSkills(): Promise<SkillRecord[]> {
    await this.lifecycle.start();
    return this.skills.list();
  }

  async upsertMcpServer(
    name: string,
    url: string,
    headers: Record<string, string> = {},
    authMode: "headers" | "oauth" | "sse" = "headers",
  ) {
    await this.lifecycle.start();
    return this.mcp.upsertServer(name, url, headers, authMode);
  }

  async connectMcpOAuth(name: string, url: string, callbackHost: string) {
    await this.lifecycle.start();
    return this.mcp.connectOAuth(name, url, callbackHost);
  }

  async upsertRoutine(input: RoutineInput) {
    await this.lifecycle.start();
    return this.routines.upsert(input, this.settingsStore.get().timezone);
  }

  async triggerRoutineNow(
    routineId: string,
  ): Promise<{ ran: boolean; skippedUnchanged: boolean; wokeModel: boolean }> {
    await this.lifecycle.start();
    return this.executeRoutine(routineId);
  }

  async runCodemode(code: string, params: Record<string, unknown> = {}): Promise<DjsRunResult> {
    await this.lifecycle.start();
    this.guards.resetSlice();
    return this.djs.runCode(code, params);
  }

  async writeMemory(batch: Parameters<UnifiedMemory["applyBatch"]>[0]) {
    await this.lifecycle.start();
    return this.memory.applyBatch(batch);
  }

  async searchMemory(query: string, limit = 6, channelId?: string) {
    await this.lifecycle.start();
    return this.memory.searchHybrid(query, limit, channelId);
  }

  async listChannelsForMcp() {
    await this.lifecycle.start();
    return this.threads.list().map((c) => ({
      id: c.id,
      title: c.meta.title ?? c.title,
      preview: c.preview,
      unread: c.meta.unread,
      archived: c.meta.archived,
      folder: c.meta.folder,
    }));
  }

  async readWorkspaceFile(path: string): Promise<{ path: string; content: string | null }> {
    await this.lifecycle.start();
    return { path, content: this.workspace.read(path) };
  }

  async renderAutoContext(query: string, channelId?: string): Promise<string> {
    await this.lifecycle.start();
    return this.memory.renderAutoContext(query, channelId);
  }

  async listMemoryRevisions(limit = 20) {
    await this.lifecycle.start();
    return this.memory.listCoreRevisions(limit);
  }

  async restoreMemoryRevision(revisionId: number) {
    await this.lifecycle.start();
    return this.memory.restoreCoreRevision(revisionId);
  }

  async chatPrompt(
    text: string,
    sessionId = ROOT_SESSION,
    opts?: { model?: string; thinkingLevel?: ThinkingLevelOption },
  ): Promise<{ status: string; text?: string; reason?: string }> {
    await this.lifecycle.start();
    this.backgroundSessions.delete(sessionId);
    this.lastUserQuery.set(sessionId, text);
    if (opts?.model || opts?.thinkingLevel) {
      await this.configureSession(sessionId, opts);
    } else {
      await this.syncSessionModel(sessionId);
    }
    this.guards.startTurn(sessionId);
    const res = await this.harness.prompt(text, { session: sessionId });
    if (res.text) this.guards.noteSpoke(sessionId);
    this.dirtyTranscriptSessions.add(sessionId);
    if (res.status !== "done" && (res.reason === "model_error" || res.reason === "no_model")) {
      const fallback = parseModelSpec(allowedSpec(this.env, this.settingsStore.get().fallbackModel));
      if (fallback && this.settingsStore.get().fallbackModel !== opts?.model) {
        const session = this.harness.session(sessionId);
        await session.setModel(fallback);
        const receipt = await session.continue();
        const retry = await session.wait(receipt.operationId);
        return { status: retry.status, text: retry.text, reason: retry.reason };
      }
    }
    return { status: res.status, text: res.text, reason: res.reason };
  }

  async handleWebhook(
    hookId: string,
    token: string,
    payload: unknown,
    filterPlugin?: string,
    channelId?: string,
  ): Promise<{ accepted: boolean; filtered?: boolean; channelId?: string; reason?: string }> {
    await this.lifecycle.start();
    const expected = await this.vault.resolve(`webhook_${hookId}`);
    if (!expected || !constantTimeEqual(expected, token)) {
      return { accepted: false, reason: "invalid_webhook_token" };
    }
    let summary: string | undefined;
    if (filterPlugin) {
      const verdict = await this.djs.runWebhookFilter(filterPlugin, payload);
      if (!verdict.pass) {
        return { accepted: true, filtered: true };
      }
      summary = verdict.summary;
    }
    const targetSession =
      (channelId ? this.threads.session(channelId) : undefined) ?? ROOT_SESSION;
    const text = summary
      ? `[webhook:${hookId}] ${summary}`
      : `[webhook:${hookId}] ${JSON.stringify(payload).slice(0, 4000)}`;
    this.backgroundSessions.add(targetSession);
    this.lastUserQuery.set(targetSession, text);
    const cfg = this.settingsStore.get();
    const bgModel = parseModelSpec(
      chatModelSpec(this.env, cfg.backgroundModel || this.env.BACKGROUND_MODEL || cfg.model),
    );
    if (bgModel) {
      await this.harness.session(targetSession).setModel(bgModel);
    } else {
      await this.syncSessionModel(targetSession);
    }
    this.guards.startTurn(targetSession);
    await this.harness.submit(text, {
      session: targetSession,
      entry: { kind: "tock.webhook", data: { hookId, ...(channelId ? { channelId } : {}) } },
    });
    return { accepted: true, filtered: false, ...(channelId ? { channelId } : {}) };
  }

  async handleEmail(
    from: string,
    to: string,
    subject: string,
    rawBody: string,
    messageId?: string | null,
  ): Promise<{ accepted: boolean; channelId?: string; emailId: string; attachmentIds?: string[] }> {
    await this.lifecycle.start();
    const localPart = to.split("@")[0]?.trim().toLowerCase() ?? "";
    const routed = localPart ? this.threads.findByEmailAlias(localPart) : undefined;
    const targetSession = routed?.session ?? ROOT_SESSION;
    const parsed = parseMimeEmail(rawBody);
    const cleanSubject = parsed.subject || subject;
    const recorded = this.emails.recordInbound({
      channelId: routed?.threadId ?? null,
      messageId: messageId ?? null,
      fromAddr: from,
      toAddr: to,
      subject: cleanSubject,
    });
    const attachmentRefs: string[] = [];
    const attachmentIds: string[] = [];
    for (const att of parsed.attachments) {
      const stored = await this.files.put(att.filename, att.mime, att.bytes, targetSession);
      attachmentIds.push(stored.id);
      const refValue = `${stored.id}/${stored.name}`;
      attachmentRefs.push(/\s/.test(refValue) ? `@file:"${refValue}"` : `@file:${refValue}`);
    }
    const cleanText = parsed.text.slice(0, 8000);
    const attachmentBlock =
      attachmentRefs.length > 0 ? `\n\nAttachments:\n${attachmentRefs.map((r) => `- ${r}`).join("\n")}` : "";
    this.backgroundSessions.add(targetSession);
    const text = `[inbound-email:${recorded.id}]\nFrom: ${from}\nTo: ${to}\nSubject: ${cleanSubject}\n\n${cleanText}${attachmentBlock}`;
    this.lastUserQuery.set(targetSession, `${cleanSubject} ${cleanText.slice(0, 200)}`);
    await this.syncSessionModel(targetSession);
    this.guards.startTurn(targetSession);
    await this.harness.submit(text, {
      session: targetSession,
      entry: {
        kind: "tock.email",
        data: {
          emailId: recorded.id,
          from,
          to,
          subject: cleanSubject,
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
          ...(routed ? { channelId: routed.threadId } : {}),
        },
      },
    });
    return {
      accepted: true,
      emailId: recorded.id,
      ...(routed ? { channelId: routed.threadId } : {}),
      ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
    };
  }

  private async readChannelHistory(channelId: string, limit = 15) {
    const session = channelId ? this.threads.session(channelId) : ROOT_SESSION;
    if (!session) return [];
    const entries = await this.harness.messages({ session });
    const out: Array<{ channelId: string; role: string; text: string; timestamp?: number }> = [];
    for (const entry of entries) {
      const rec = entry as unknown as {
        role?: string;
        content?: unknown;
        timestamp?: number;
        data?: { role?: string; content?: unknown; timestamp?: number };
      };
      const role = rec.role ?? rec.data?.role;
      const content = rec.content ?? rec.data?.content;
      if (role !== "user" && role !== "assistant") continue;
      const text = inputText(content).trim();
      if (!text) continue;
      out.push({
        channelId: channelId || ROOT_SESSION,
        role,
        text: text.slice(0, 1200),
        timestamp: rec.timestamp ?? rec.data?.timestamp,
      });
    }
    return out.slice(-Math.max(1, Math.min(50, limit)));
  }

  private async flushDirtyTranscripts(): Promise<void> {
    if (this.dirtyTranscriptSessions.size === 0) return;
    const sessions = [...this.dirtyTranscriptSessions];
    this.dirtyTranscriptSessions.clear();
    for (const sid of sessions) {
      const entries = await this.harness.messages({ session: sid });
      this.indexTranscriptEntries(sid, publicEntries(entries));
    }
  }

  private async searchHistory(query: string, channelId?: string, limit = 10) {
    await this.flushDirtyTranscripts();
    return this.transcriptIndex.search(query, channelId, limit).map((hit) => ({
      channelId: hit.channelId,
      role: hit.role,
      text: hit.text,
      timestamp: hit.timestamp,
    }));
  }

  private resolveFromAddress(channelId?: string | null): string {
    const domain = this.env.EMAIL_DOMAIN?.trim().toLowerCase();
    if (channelId && domain) {
      const alias = this.threads.channelConfig(channelId)?.emailAlias;
      if (alias) return `${alias}@${domain}`;
    }
    if (this.env.EMAIL_OWNER?.trim()) return this.env.EMAIL_OWNER.trim();
    if (domain) return `tock@${domain}`;
    throw new Error("email_from_not_configured");
  }

  private async sendOutboundEmail(input: {
    channelId?: string | null;
    to: string;
    subject: string;
    body: string;
    inReplyTo?: string | null;
    references?: string | null;
  }): Promise<{ ok: boolean; messageId?: string; error?: string }> {
    if (!this.env.SEND_EMAIL) {
      return { ok: false, error: "email_sending_not_configured" };
    }
    try {
      const from = this.resolveFromAddress(input.channelId);
      const { messageId, raw } = buildRawMime({
        from,
        to: input.to,
        subject: input.subject,
        body: input.body,
        inReplyTo: input.inReplyTo,
        references: input.references,
      });
      let msg: unknown;
      try {
        const mod = (await import("cloudflare:email")) as {
          EmailMessage?: new (from: string, to: string, raw: string) => unknown;
        };
        msg = mod.EmailMessage ? new mod.EmailMessage(from, input.to, raw) : { from, to: input.to, raw };
      } catch {
        msg = { from, to: input.to, raw };
      }
      await this.env.SEND_EMAIL.send(msg);
      return { ok: true, messageId };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async replyOutboundEmail(input: {
    channelId?: string | null;
    emailId?: string;
    body: string;
  }): Promise<{ ok: boolean; messageId?: string; error?: string }> {
    const target = input.emailId
      ? this.emails.get(input.emailId)
      : this.emails.latestForChannel(input.channelId);
    if (!target) {
      return { ok: false, error: "no_inbound_email_to_reply" };
    }
    const subject = /^re:/i.test(target.subject) ? target.subject : `Re: ${target.subject}`;
    return this.sendOutboundEmail({
      channelId: input.channelId ?? target.channelId,
      to: target.fromAddr,
      subject,
      body: input.body,
      inReplyTo: target.messageId,
      references: target.messageId,
    });
  }

  private async createChannelByAgent(input: {
    title: string;
    folder?: string | null;
    brief?: string | null;
    emailAlias?: string | null;
  }): Promise<{ channelId: string; title: string }> {
    const session = await this.harness.sessions.create();
    await this.syncSessionModel(session.id);
    const channelId = this.threads.thread(String(session.id));
    this.threads.update(channelId, { title: input.title, folder: input.folder ?? null });
    if (input.brief || input.emailAlias) {
      this.threads.configureChannel(channelId, {
        brief: input.brief ?? null,
        emailAlias: input.emailAlias ?? null,
      });
    }
    this.announce("thread.created", { threadId: channelId, title: input.title, folder: input.folder ?? null });
    return { channelId, title: input.title };
  }

  private async postToChannel(channelId: string, text: string): Promise<{ ok: boolean; channelId: string }> {
    const targetSession = this.threads.session(channelId);
    if (!targetSession) throw new Error(`unknown_channel:${channelId}`);
    this.backgroundSessions.add(targetSession);
    this.lastUserQuery.set(targetSession, text);
    await this.syncSessionModel(targetSession);
    this.guards.startTurn(targetSession);
    await this.harness.submit(`[channel-handoff] ${text}`, {
      session: targetSession,
      entry: { kind: "tock.handoff", data: { channelId } },
    });
    return { ok: true, channelId };
  }

  private async pollMcpEvents(): Promise<void> {
    const deliveries = await this.mcp.pollEventWatches();
    for (const { watch, events } of deliveries) {
      const targetSession = this.threads.session(watch.channelId) ?? ROOT_SESSION;
      const summary = JSON.stringify(events).slice(0, 4000);
      this.backgroundSessions.add(targetSession);
      this.lastUserQuery.set(targetSession, `${watch.eventName} ${watch.note}`);
      await this.syncSessionModel(targetSession);
      await this.harness.submit(
        `[mcp-event:${watch.serverName}/${watch.eventName}] ${watch.note}\nEvents: ${summary}`,
        {
          session: targetSession,
          entry: { kind: "tock.mcp_event", data: { server: watch.serverName, event: watch.eventName } },
        },
      );
    }
    if (this.mcp.hasActiveEventWatches()) {
      await this.scheduler.set(60, "pollMcpEvents", {});
    }
  }

  private async sweepStuck(): Promise<void> {
    const now = Date.now();
    const FOUR_HOURS = 4 * 3_600_000;
    const TWENTY_FOUR_HOURS = 24 * 3_600_000;
    for (const [sessionId, pending] of this.pendingAsks.entries()) {
      // An answer the run never took (it was delivered, then the run sat parked: the chat on "Thinking 11h"). End that
      // run so the chat reads idle again and anything queued behind it goes out.
      if (pending.answered && now - (pending.answeredAt ?? 0) >= ANSWER_WEDGE_MS) {
        await this.endRun(sessionId).catch(() => {});
        if ((await this.queuedSends(sessionId).catch(() => [])).length > 0) await this.harness.session(sessionId).continue().catch(() => {});
        void this.announceQueue(sessionId).catch(() => {});
        continue;
      }
      const age = now - pending.createdAt;
      if (age >= TWENTY_FOUR_HOURS) {
        await this.answerAsk(sessionId, "expired_no_response").catch(() => {});
        this.trackAsk(sessionId, pending.taskId, null);
      } else if (age >= FOUR_HOURS && !pending.reminded) {
        pending.reminded = true;
        await this.notifyOwner(
          "Waiting on your answer",
          pending.ask.question.slice(0, 180),
          "normal",
          sessionId,
        ).catch(() => {});
      }
    }
    if (this.pendingAsks.size > 0) await this.scheduler.set(3600, "sweepStuck", {}, { idempotent: true }).catch(() => {});
  }

  private async executePipeline(pipelineId: string, inputText: string): Promise<PipelineRunRecord> {
    const pipeline = this.pipelines.get(pipelineId);
    if (!pipeline || !pipeline.enabled) {
      throw new Error(`pipeline_not_found_or_disabled:${pipelineId}`);
    }
    const run = this.pipelines.createRun(pipeline, inputText);
    return this.advancePipelineRun(run.id);
  }

  async resumePipeline(
    runId: string,
    approved = true,
    note?: string,
  ): Promise<PipelineRunRecord> {
    await this.lifecycle.start();
    const existing = this.pipelines.getRun(runId);
    if (!existing) {
      throw new Error(`pipeline_run_not_found:${runId}`);
    }
    if (existing.status !== "waiting_approval") {
      throw new Error(`pipeline_run_not_waiting_approval:${existing.status}`);
    }
    const steps = [...existing.steps];
    const idx = existing.currentStep;
    const now = Date.now();
    if (!approved) {
      const reason = note?.trim() || "denied_by_owner";
      steps[idx] = { ...steps[idx]!, status: "skipped", error: reason, endedAt: now };
      const cancelled: PipelineRunRecord = {
        ...existing,
        status: "cancelled",
        steps,
        endedAt: now,
        error: reason,
      };
      this.pipelines.saveRun(cancelled);
      return cancelled;
    }

    steps[idx] = {
      ...steps[idx]!,
      status: "done",
      output: note?.trim() || "approved",
      endedAt: now,
    };
    const nextStep = idx + 1;
    const resumed: PipelineRunRecord = {
      ...existing,
      status: "running",
      currentStep: nextStep,
      steps,
    };
    this.pipelines.saveRun(resumed);
    return this.advancePipelineRun(runId);
  }

  private async advancePipelineRun(runId: string): Promise<PipelineRunRecord> {
    let run = this.pipelines.getRun(runId);
    if (!run) throw new Error(`pipeline_run_not_found:${runId}`);
    if (run.status !== "running") return run;
    const pipeline = this.pipelines.get(run.pipelineId);
    if (!pipeline) {
      const failed: PipelineRunRecord = {
        ...run,
        status: "failed",
        endedAt: Date.now(),
        error: `pipeline_not_found:${run.pipelineId}`,
      };
      this.pipelines.saveRun(failed);
      return failed;
    }

    const steps = [...run.steps];
    let currentInput = run.inputText;
    let fromLabel = "the user";
    for (let prev = run.currentStep - 1; prev >= 0; prev--) {
      const prevRun = steps[prev];
      const prevDef = pipeline.steps[prev];
      if (prevRun?.kind === "channel" && prevRun.output !== undefined) {
        currentInput = prevRun.output;
        if (prevDef?.kind === "channel") {
          fromLabel = this.threads.meta(prevDef.channelId)?.title ?? prevDef.channelId;
        }
        break;
      }
    }

    for (let i = run.currentStep; i < pipeline.steps.length; i++) {
      const step = pipeline.steps[i]!;
      const nextStep = pipeline.steps[i + 1];
      const nextLabel =
        nextStep?.kind === "channel"
          ? (this.threads.meta(nextStep.channelId)?.title ?? nextStep.channelId)
          : "the user";

      if (step.kind === "approval") {
        steps[i] = { ...steps[i]!, status: "waiting_approval", startedAt: Date.now() };
        run = { ...run, status: "waiting_approval", currentStep: i, steps };
        this.pipelines.saveRun(run);
        await this.notifyOwner(
          `Pipeline "${pipeline.name}" paused for approval`,
          step.note || `Step ${i + 1} requires approval.`,
          "normal",
        );
        return run;
      }

      const targetSession = this.threads.session(step.channelId);
      if (!targetSession) {
        const err = `unknown_channel:${step.channelId}`;
        steps[i] = { ...steps[i]!, status: "failed", error: err, endedAt: Date.now() };
        run = { ...run, status: "failed", currentStep: i, steps, endedAt: Date.now(), error: err };
        this.pipelines.saveRun(run);
        return run;
      }

      steps[i] = { ...steps[i]!, status: "running", startedAt: Date.now() };
      run = { ...run, currentStep: i, steps };
      this.pipelines.saveRun(run);

      const prompt = pipelineStepPrompt({
        pipeline: pipeline.name,
        step: i,
        steps: pipeline.steps.length,
        instructions: step.instructions,
        from: fromLabel,
        input: currentInput,
        next: nextLabel,
      });
      try {
        const res = await this.chatPrompt(prompt, targetSession);
        if (res.status !== "done") {
          const err = res.reason ?? res.status;
          steps[i] = { ...steps[i]!, status: "failed", error: err, endedAt: Date.now() };
          run = { ...run, status: "failed", currentStep: i, steps, endedAt: Date.now(), error: err };
          this.pipelines.saveRun(run);
          return run;
        }
        currentInput = res.text ?? "";
        fromLabel = this.threads.meta(step.channelId)?.title ?? step.channelId;
        steps[i] = { ...steps[i]!, status: "done", output: currentInput.slice(0, 4000), endedAt: Date.now() };
        run = { ...run, currentStep: i + 1, steps };
        this.pipelines.saveRun(run);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        steps[i] = { ...steps[i]!, status: "failed", error: msg, endedAt: Date.now() };
        run = { ...run, status: "failed", currentStep: i, steps, endedAt: Date.now(), error: msg };
        this.pipelines.saveRun(run);
        return run;
      }
    }

    run = { ...run, status: "done", currentStep: pipeline.steps.length, endedAt: Date.now() };
    this.pipelines.saveRun(run);
    return run;
  }

  private async scheduleFollowup(
    delaySeconds: number,
    note: string,
    sessionId = ROOT_SESSION,
  ): Promise<string> {
    const clamped = Math.max(5, Math.min(86_400, Math.floor(delaySeconds)));
    const job = await this.scheduler.set(clamped, "runFollowup", { sessionId, note });
    return job.id;
  }

  private async executeFollowup(sessionId: string, note: string): Promise<void> {
    this.guards.resetSlice();
    this.backgroundSessions.add(sessionId);
    this.lastUserQuery.set(sessionId, note);
    await this.syncSessionModel(sessionId);
    this.guards.startTurn(sessionId);
    await this.harness.submit(`[scheduled-followup] ${note}`, {
      session: sessionId,
      entry: { kind: "tock.followup", data: { note } },
    });
  }

  private async executeRoutine(
    routineId: string,
    isRetry = false,
  ): Promise<{ ran: boolean; skippedUnchanged: boolean; wokeModel: boolean }> {
    this.guards.resetSlice();
    const routine = this.routines.get(routineId);
    if (!routine || !routine.enabled) {
      return { ran: false, skippedUnchanged: false, wokeModel: false };
    }
    if (this.routines.hasActiveRun(routineId)) {
      return { ran: false, skippedUnchanged: false, wokeModel: false };
    }
    const cfg = this.settingsStore.get();
    if (routine.scheduleType === "daily") {
      await this.routines.rescheduleDaily(routine.id, cfg.timezone);
    }
    const runId = this.routines.startRun(routineId);
    if (
      routine.id === HEARTBEAT_ROUTINE_ID &&
      isWithinQuietHours(new Date(), cfg.timezone, cfg.quietHoursStart, cfg.quietHoursEnd)
    ) {
      this.routines.finishRun(runId, {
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
        : ((routine.channelId ? this.threads.session(routine.channelId) : undefined) ?? ROOT_SESSION);

    try {
      let checkPayload = "";
      const scriptSource =
        routine.watchKind === "script" && routine.watchTarget
          ? (this.workspace.readScript(routine.watchTarget) ?? routine.checkScript)
          : routine.checkScript;

      if (routine.watchKind === "url" && routine.watchTarget) {
        const res = await fetch(routine.watchTarget);
        if (!res.ok) throw new Error(`watch_url_http_${res.status}`);
        checkPayload = (await res.text()).slice(0, 16_000);
        const hash = await sha256Hex(checkPayload);
        const { changed, isFirstRun } = this.routines.markRun(routine.id, hash);
        if (routine.quietIfUnchanged && (!changed || isFirstRun)) {
          this.routines.finishRun(runId, { status: "skipped", changed: false, wokeModel: false });
          return { ran: true, skippedUnchanged: true, wokeModel: false };
        }
      } else if (routine.watchKind === "mcp" && routine.watchTarget) {
        const [serverName, toolName] = routine.watchTarget.split(":", 2);
        if (!serverName || !toolName) throw new Error(`invalid_watch_mcp:${routine.watchTarget}`);
        const res = await this.mcp.callTool(serverName, toolName, {});
        checkPayload = typeof res === "string" ? res : JSON.stringify(res);
        const hash = await sha256Hex(checkPayload);
        const { changed, isFirstRun } = this.routines.markRun(routine.id, hash);
        if (routine.quietIfUnchanged && (!changed || isFirstRun)) {
          this.routines.finishRun(runId, { status: "skipped", changed: false, wokeModel: false });
          return { ran: true, skippedUnchanged: true, wokeModel: false };
        }
      } else if (scriptSource) {
        const checkRes = await this.djs.runCode(scriptSource, {}, { readOnly: true });
        if (!checkRes.ok) {
          throw new Error(checkRes.error ?? "check_script_failed");
        }
        checkPayload = checkRes.valueJson ?? "";
        const hash = await sha256Hex(checkPayload);
        const { changed, isFirstRun } = this.routines.markRun(routine.id, hash);
        if (routine.quietIfUnchanged && (!changed || isFirstRun)) {
          this.routines.finishRun(runId, { status: "skipped", changed: false, wokeModel: false });
          return { ran: true, skippedUnchanged: true, wokeModel: false };
        }
      } else {
        const hash = await sha256Hex(
          `${routine.id}:${routine.prompt}:${Math.floor(Date.now() / 60_000)}`,
        );
        const { changed } = this.routines.markRun(routine.id, hash);
        if (routine.quietIfUnchanged && !changed) {
          this.routines.finishRun(runId, { status: "skipped", changed: false, wokeModel: false });
          return { ran: true, skippedUnchanged: true, wokeModel: false };
        }
      }

      if (routine.surfaceId && checkPayload) {
        const extracted = extractSurfacePatches(checkPayload);
        if (extracted) {
          const updated = this.surfaces.update({
            id: routine.surfaceId,
            dataPatches: extracted.patches,
          });
          if (!updated.ok) {
            throw new Error(`surface_patch_failed:${updated.error}`);
          }
          this.announce("surface.updated", updated.surface);
          if (!extracted.wake) {
            this.routines.finishRun(runId, {
              status: "done",
              changed: true,
              wokeModel: false,
              summary: `surface_patched:${routine.surfaceId}:v${updated.surface.version}`,
            });
            return { ran: true, skippedUnchanged: false, wokeModel: false };
          }
        }
      }

      const bgModel = parseModelSpec(
        chatModelSpec(this.env, cfg.backgroundModel || this.env.BACKGROUND_MODEL || cfg.model),
      );
      if (bgModel) {
        await this.harness.session(targetSession).setModel(bgModel);
      }
      let digestBlock = "";
      if (routine.id === MORNING_BRIEF_ROUTINE_ID) {
        const queued = this.push.drainQueued();
        if (queued.length > 0) {
          this.announce("notification.digest", { count: queued.length, items: queued, ts: Date.now() });
          digestBlock = `\nOvernight queued notifications (${queued.length}):\n${queued
            .map((n) => `- [${n.urgency}] ${n.title}: ${n.body}`)
            .join("\n")}`;
        }
      }
      const promptBody = checkPayload
        ? `[routine:${routine.name}] Change detected.\nCheck output: ${checkPayload.slice(0, 3000)}\nInstruction: ${routine.prompt}${digestBlock}`
        : `[routine:${routine.name}] ${routine.prompt}${digestBlock}`;
      this.backgroundSessions.add(targetSession);
      this.lastUserQuery.set(targetSession, routine.prompt);
      await this.ensureSessionWatch(targetSession);
      this.guards.startTurn(targetSession);
      const receipt = await this.harness.submit(promptBody, {
        session: targetSession,
        entry: { kind: "tock.routine", data: { routineId: routine.id, name: routine.name, runId } },
      });
      this.routines.attachOperation(runId, targetSession, String(receipt.operationId));
      return { ran: true, skippedUnchanged: false, wokeModel: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.routines.finishRun(runId, { status: "failed", error: msg });
      if (!isRetry) {
        await this.scheduler.set(ROUTINE_RETRY_DELAY_S, "retryRoutine", { routineId }).catch(() => {});
      }
      return { ran: true, skippedUnchanged: false, wokeModel: false };
    }
  }

  private async consolidateSessionMemory(sessionId: string): Promise<void> {
    const cfg = this.settingsStore.get();
    if (cfg.memoryPaused) return;
    await this.modelsReadyNow();
    const entries = await this.harness.messages({ session: sessionId });
    if (entries.length === 0) return;
    this.indexTranscriptEntries(sessionId, publicEntries(entries));
    this.dirtyTranscriptSessions.delete(sessionId);
    const spec = chatModelSpec(this.env, cfg.backgroundModel || cfg.model);
    const model = usesDemo(spec) ? undefined : resolveModel(this.models, spec, this.env);
    if (!model) return;
    const channelId = this.threads.channelConfigBySession(sessionId)?.threadId ?? null;
    const transcriptText = entries
      .slice(-20)
      .map((e) => JSON.stringify(e))
      .join("\n");
    try {
      await this.memory.consolidateWithModel(
        this.models,
        model,
        sessionId,
        transcriptText,
        (text) => this.vault.redact(text),
        channelId,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.memory.recordConsolidationFailure(sessionId, msg);
      console.warn(`consolidateSessionMemory failed for ${sessionId}:`, msg);
    }
  }

  private async notifyOwner(
    title: string,
    body: string,
    urgency: NotificationUrgency = "normal",
    sessionId?: string,
  ): Promise<NotifyResult> {
    const cfg = this.settingsStore.get();
    const inQuiet = isWithinQuietHours(new Date(), cfg.timezone, cfg.quietHoursStart, cfg.quietHoursEnd);
    if (inQuiet && urgency !== "urgent") {
      const queued = this.push.enqueue(title, body, urgency);
      this.announce("notification.queued", queued);
      return { delivered: false, queued: true, urgency };
    }
    const ts = Date.now();
    // Kept on the server too, so a note raised while no browser is open is waiting in the centre when one opens.
    this.notes.put([{ id: `push:${ts}`, chat: sessionId ?? null, tone: urgency === "urgent" ? "needs" : "done", title, body, at: ts }]);
    this.announce("notification.push", { title, body, urgency, ts, ...(sessionId ? { sessionId } : {}) });
    if (this.watchers() === 0) {
      await this.push.deliverOffline(title, body, urgency, sessionId);
    }
    return { delivered: true, queued: false, urgency };
  }

  /** A mention in words for the agent: what a chat is called, which file an id is, what a skill does. */
  private describeMention(mention: Mention): string | null {
    switch (mention.kind) {
      case "channel": {
        const meta = this.threads.meta(mention.value);
        return meta ? `the chat "${meta.title || "untitled"}" (id ${mention.value})` : null;
      }
      case "file": {
        const { id, name } = fileParts(mention.value);
        return `the file "${name}" (file id ${id}; read it with your file tools)`;
      }
      case "skill": {
        const skill = this.skills.get(mention.value);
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

  private trackAsk(sessionId: string, taskId: TaskId, ask: OwnerAsk | null): void {
    if (ask) {
      const createdAt = Date.now();
      this.pendingAsks.set(sessionId, { taskId, ask, createdAt });
      this.ctx.storage.sql.exec("INSERT OR REPLACE INTO pending_asks (session_id, task_id, ask, created_at) VALUES (?, ?, ?, ?)", sessionId, JSON.stringify(taskId), JSON.stringify(ask), createdAt);
      // The hourly sweep (4h reminder, 24h expiry, wedged answers) was registered but never scheduled, so it never ran.
      void this.scheduler.set(3600, "sweepStuck", {}, { idempotent: true }).catch(() => {});
    } else {
      this.pendingAsks.delete(sessionId);
      this.ctx.storage.sql.exec("DELETE FROM pending_asks WHERE session_id = ?", sessionId);
    }
    this.announce("session.needs", { sessionId, needs: ask?.question ?? null, needsKind: ask?.kind ?? null });
  }

  async answerAsk(sessionId: string, answer: string): Promise<{ answered: boolean }> {
    const pending = this.pendingAsks.get(sessionId);
    if (!pending) throw new Error("no_pending_ask");
    const pi = await this.harness.pi();
    const result = await pi.signal(pending.taskId, OwnerAnswer, "answer", { answer }, BACKGROUND_CONTEXT);
    const answered = result === "delivered" || result === "duplicate";
    if (answered) {
      pending.answered = true;
      pending.answeredAt = Date.now();
      // The run should take the answer within moments; if it has not by then, the sweep ends it.
      await this.scheduler.set(ANSWER_WEDGE_MS / 1000 + 5, "sweepAnswered", {}, { idempotent: true }).catch(() => {});
    }
    return { answered };
  }

  /**
   * Clears the way for a new send and returns the text to submit. Unless the owner just answered an ask (whose run must
   * take the answer first), any run pi still holds is ended, whatever this object remembers. Sends an earlier stuck run
   * left in pi's inbox are pulled out and folded into this one, oldest first, so a backlog becomes one turn that answers
   * all of it instead of replaying as a turn per message with each reply drawn above the sends still waiting.
   */
  private async takeOver(sessionId: string, text: string, answered: boolean): Promise<string> {
    const live = (await this.conversationDoc(sessionId, "pi.live").catch(() => undefined)) as { run?: unknown } | undefined;
    if (!answered && (live?.run !== undefined || this.pendingAsks.has(sessionId) || this.runningSessions.has(sessionId))) await this.endRun(sessionId);
    const backlog = await this.queuedSends(sessionId);
    if (backlog.length === 0) return text;
    for (const send of backlog) await this.harness.abort({ session: sessionId, operationId: send.operationId });
    const threadId = this.threads.thread(sessionId);
    const dropped = new Set(backlog.map((send) => send.operationId));
    this.placements.set(threadId, (this.placements.get(threadId) ?? []).filter((placed) => !dropped.has(placed.operationId)));
    return [...backlog.map((send) => send.text), text].join("\n\n");
  }

  /**
   * Ends a chat's run for a new send: the model call is aborted, a waiting ask is cleared for every surface, and the chat
   * reads idle at once, so no stale "Thinking" timer or "Waiting on you" outlives the run.
   */
  private async endRun(sessionId: string): Promise<void> {
    await this.harness.abort({ session: sessionId });
    const ask = this.pendingAsks.get(sessionId);
    if (ask) this.trackAsk(sessionId, ask.taskId, null);
    if (!this.runningSessions.delete(sessionId)) return;
    this.announce("session.status", { sessionId, busy: false });
  }

  /** One app-wide announcement to every tab: a thread row, a note, a run starting (never replayed; a client refetches). */
  private announce(event: string, payload: unknown): void {
    this.appSeq += 1;
    this.announcements.publish("app", { seq: this.appSeq, event, payload: TockDO.wire(this.publicPayload(payload)) });
  }

  private static liveMarker(logged: LiveState | null): string {
    const toolSig = (logged?.tools ?? []).map((slot) => `${slot.callId}:${slot.status}`).join(",");
    const retrySig = logged?.generation?.retry?.error ?? null;
    return JSON.stringify([logged?.run !== undefined, logged?.runFailure?.reason ?? null, toolSig, retrySig]);
  }

  /** A payload as JSON holds it: an absent field is absent, never a key whose value the wire cannot carry. */
  private static wire(payload: unknown): unknown {
    return payload === undefined ? null : (JSON.parse(JSON.stringify(payload)) as unknown);
  }

  /** The RPC server for this durable object, built on the first socket and kept for its lifetime. */
  private rpc(): RpcHost {
    if (this.rpcHost === undefined) {
      this.rpcHost = startRpc({
        request: (tag, payload) => this.request(tag, payload),
        chatEvents: (payload) => this.chatEvents(payload),
        appEvents: () => this.announcements.subscribe("app"),
      });
    }
    return this.rpcHost;
  }

  /**
   * One chat's stream (t3code's thread subscription): the bus subscription happens first, then the snapshot and the
   * journal after the client's cursor, so nothing published in between is lost and the sequence dedupes what is both.
   * A client that resumes a stream it already holds pays for the changes only.
   */
  private chatEvents(payload: { readonly sessionId?: string; readonly cursor?: number; readonly streamId?: string; readonly seq?: number }): Stream.Stream<ChatEvent, RpcFailure> {
    // oxlint-disable-next-line typescript/no-this-alias
    const self = this;
    return Stream.unwrap(
      Effect.gen(function* () {
        // A route the client made up (/t/anything) reads as an empty chat; only a session the server holds is mapped.
        const asked = payload.sessionId ?? ROOT_SESSION;
        const threadId = asked === ROOT_SESSION || isThreadId(asked) ? asked : (self.threads.threadOfSession(asked) ?? asked);
        // Subscribed before the journal is read and drained only after the head is sent: a change published while the
        // snapshot and the updates are being read waits in the subscription instead of falling into the gap between them.
        const live = yield* PubSub.subscribe(self.bus.topic(threadId));
        yield* Effect.acquireRelease(
          Effect.promise(async () => {
            self.watching.set(threadId, (self.watching.get(threadId) ?? 0) + 1);
            const session = self.threads.session(threadId);
            if (session !== undefined) await self.ensureSessionWatch(session);
          }),
          () =>
            Effect.sync(() => {
              const next = Math.max(0, (self.watching.get(threadId) ?? 1) - 1);
              if (next === 0) self.watching.delete(threadId);
              else self.watching.set(threadId, next);
            }),
        );
        const resumed = payload.streamId !== undefined && payload.seq !== undefined && self.chatLog.replayable(threadId, payload.streamId, payload.seq);
        const snapshot = resumed ? undefined : yield* Effect.promise(() => self.snapshotFor(threadId));
        const from = resumed ? payload.seq! : snapshot!.seq;
        const updates = self.chatLog.after(threadId, from);
        const head: ChatEvent[] = snapshot === undefined ? [] : [snapshot];
        const lastSeq = updates.at(-1)?.seq ?? from;
        let seenSeq = lastSeq;
        let seenRev = snapshot?.rev ?? 0;
        const tail = Stream.fromSubscription(live).pipe(
          Stream.filter((event) => {
            if (event.type === "update") {
              if (event.seq <= seenSeq) return false;
              seenSeq = event.seq;
              return true;
            }
            if (event.type === "streaming") {
              if (event.rev <= seenRev) return false;
              seenRev = event.rev;
              return true;
            }
            return false;
          }),
        );
        return Stream.concat(Stream.fromIterable<ChatEvent>([...head, ...updates, { type: "synced", seq: lastSeq }]), tail);
      }),
    );
  }

  /** Everything a client needs to render a chat at one sequence: the transcript, the run, the answer, steps and queue. */
  private async snapshotFor(threadId: string): Promise<ChatSnapshot> {
    const session = this.threads.session(threadId);
    const stream = this.chatLog.stream(threadId);
    const live = session === undefined ? null : (((await this.conversationDoc(session, "pi.live")) as LiveState | undefined) ?? null);
    const entries = session === undefined ? [] : publicEntries(await this.harness.session(session).messages());
    const streaming = live?.generation?.message ?? null;
    const logged = loggedLive(live);
    this.chatLog.markSent(threadId, entries.at(-1)?.id);
    this.liveSent.set(threadId, TockDO.liveMarker(logged));
    this.streamingSent.set(threadId, JSON.stringify(streaming));
    return {
      type: "snapshot",
      streamId: stream.streamId,
      seq: stream.seq,
      entries,
      live: logged,
      streaming,
      rev: this.revisions.get(threadId) ?? 0,
      steps: session === undefined ? [] : Object.values(this.steps.list(session)),
      queued: session === undefined ? [] : await this.queuedSends(session),
      placed: [],
    };
  }

  /**
   * The public thread id for whatever a client sent: a thread id stays itself (a chat the first send has not bound yet
   * is a draft with no session and an empty snapshot), a pi session id maps to its chat.
   */
  private publicThread(sessionId: string | undefined): string {
    const id = sessionId ?? ROOT_SESSION;
    return id === ROOT_SESSION || isThreadId(id) ? id : this.threads.thread(id);
  }
}
