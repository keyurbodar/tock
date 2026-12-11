import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { Scheduler } from "agents/schedules";
import { PiHarness, ROOT_SESSION, type PiReceipt } from "agents/harness/pi";
import { createRegistry, Harness, type ConversationView } from "@earendil-works/pi-durable";
import { createCloudflarePhotonImages } from "@earendil-works/pi-durable/images/cloudflare";
import { createFitImagesExtension } from "@earendil-works/pi-durable/images/fit";
import type { CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import { fillSentence, MAIN_THREAD_ID, TOOL_SENTENCES, type RequestTag, type ThreadMeta } from "@kiko/protocol";
import { advancePipelineRun, executePipeline, resumePipeline } from "../automation/pipeline-runner.js";
import { PipelineStore, type PipelineRunRecord } from "../automation/pipelines.js";
import { PushNotifier } from "../automation/push.js";
import { executeRoutine as runExecuteRoutine } from "../automation/routine-runner.js";
import { HEARTBEAT_TRIAGE_SESSION, RoutineStore, type RoutineInput } from "../automation/routines.js";
import {
  cancelFollowup,
  listFollowups,
  scheduleFollowup,
  type FollowupWhenInput,
} from "../automation/schedule.js";
import { ingestWebhook, processWebhookDelivery } from "../automation/webhook-ingress.js";
import type { WebhookDeliveryPayload } from "../platform/DoTasks.js";
import { WebhookStore, type WebhookUpsertInput } from "../automation/webhooks.js";
import { EmailStore } from "../channels/email.js";
import { handleInboundEmail } from "../channels/email-service.js";
import { summarizeEntries } from "../channels/summary.js";
import { Threads, type ThreadRow } from "../channels/Threads.js";
import type { Env } from "../env.js";
import { exportPortableZip } from "../files/backup-export.js";
import { FileStore } from "../files/store.js";
import { WorkspaceStore } from "../files/workspace.js";
import { Guards } from "../runtime/Guards.js";
import { isTriageSession } from "../lib/text.js";
import { CatalogStore } from "../mcp/catalog-store.js";
import { Mcp } from "../mcp/Mcp.js";
import { type McpToolPolicy } from "../mcp/policy.js";
import { McpOAuth, type McpScope } from "../mcp/McpOAuth.js";
import { PluginStore } from "../mcp/plugins.js";
import { Notes } from "../memory/Notes.js";
import { Reports } from "../memory/Reports.js";
import { Skills } from "../memory/Skills.js";
import { Memory } from "../memory/Memory.js";
import { ChatLog } from "../runtime/ChatLog.js";
import type { DjsRunResult, DjsRuntime } from "../runtime/djs.js";
import {
  buildModels,
  chatModelSpec,
  installDemoModels,
  OPENCODE_PROVIDER,
  parseModelSpec,
} from "../runtime/models.js";
import { classifyProviderFailure } from "../runtime/resilience.js";
import { Steps } from "../runtime/Steps.js";
import { SubagentPool } from "../runtime/subagents.js";
import { DEFAULT_LOCAL_OWNER } from "../security/access.js";
import { Vault } from "../storage/Vault.js";
import { extractDeliveryId } from "../security/webhook-auth.js";
import type { ConversationSqliteStorage } from "../storage/conversation-storage.js";
import { Deliverables } from "../storage/Deliverables.js";
import { Settings } from "../storage/Settings.js";
import { makeDomainRuntime, type DomainRuntime } from "../platform/DomainRuntime.js";
import { McpClientCapability } from "../platform/DoMcpClient.js";
import { Surfaces } from "../storage/Surfaces.js";
import { Tasks } from "../storage/Tasks.js";
import { ArtifactStore } from "../storage/artifacts.js";
import { Visuals } from "../storage/Visuals.js";
import type {
  FileMeta,
  NotificationUrgency,
  OwnerSettings,
  SkillRecord,
  ThinkingLevelOption,
  WakeSessionOptions,
} from "../types.js";
import { createWebFetchExtension } from "../runtime/tools/webfetch.js";
import { buildKikoExtension, createDjsRuntime, openPiStorage, refreshArtifactWithBroadcast, renderArtifactForHttp, type KikoContext } from "./context.js";
import { attachDomainSync } from "./domain-sync.js";
import { isMissingPiSessionError, publicPayload } from "./rpc.js";
import { makeDoRpc, type DoRpc } from "./rpc-server.js";
import { RunStateStore, type PendingAskRecord } from "./run-state.js";
import * as ops from "./session-ops.js";
import { SessionStreamHub } from "./stream.js";
import { dispatchWebSocketMessage, OWNER_WS_TAG, readAttachment, writeAttachment } from "./ws-codec.js";

const MCP_IDLE_GRACE_MS = 60_000;
const CONSOLIDATE_EVERY_MESSAGES = 10;
const HEARTBEAT_SESSION_META_KEY = "heartbeat_session_id";
const photonImages = createCloudflarePhotonImages();

export const DEFAULT_OWNER = DEFAULT_LOCAL_OWNER;

export class TockDO extends DurableObject<Env> {
  readonly domain: DomainRuntime;
  private readonly rpc: DoRpc;
  private readonly settingsStore: Settings["Service"];
  private readonly vault: Vault["Service"];
  private readonly memory: Memory["Service"];
  private readonly guards: Guards["Service"];
  private readonly mcp: Mcp["Service"];
  private readonly catalog: CatalogStore;
  private readonly plugins: PluginStore;
  private readonly oauth: McpOAuth["Service"];
  private readonly subagents: SubagentPool;
  private readonly files: FileStore;
  private readonly skills: Skills["Service"];
  private readonly workspace: WorkspaceStore;
  private readonly pipelines: PipelineStore;
  private readonly reports: Reports["Service"];
  private readonly surfaces: Surfaces["Service"];
  private readonly visuals: Visuals["Service"];
  private readonly artifacts: ArtifactStore;
  private readonly emails: EmailStore;
  private readonly webhooks: WebhookStore;
  private readonly tasks: Tasks["Service"];
  private readonly deliverables: Deliverables["Service"];
  private readonly djs: DjsRuntime;
  private readonly routines: RoutineStore;
  private readonly push: PushNotifier;
  private readonly notes: Notes["Service"];
  private readonly models: MutableModels;
  private demoModels: Promise<void> | undefined;
  private readonly credentials: CredentialStore;
  private readonly loadModelCatalog: () => Promise<void>;
  private readonly chatLog: ChatLog["Service"];
  private readonly threads: Threads["Service"];
  private readonly steps: Steps["Service"];
  private readonly stream: SessionStreamHub;
  private readonly runState: RunStateStore;
  private readonly kikoCtx: KikoContext;
  private readonly syncedModels = new Map<string, string>();
  private readonly lastOperationId = new Map<string, string>();
  private owner: string;
  private readonly runningSessions = new Set<string>();
  private readonly queuedSessions = new Set<string>();
  private readonly wakingSessions = new Set<string>();
  /** Sessions whose first post-start !busy reconcile this instance has already settled. */
  private readonly reconciledSessions = new Set<string>();
  private readonly backgroundSessions = new Set<string>();
  private readonly naming = new Set<string>();
  private mcpIdleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly warned = new Set<string>();
  private piStorage: ConversationSqliteStorage | null = null;
  private readonly modelsReadyNow = (): Promise<void> =>
    (this.demoModels ??= this.loadModelCatalog().then(() => installDemoModels(this.models, this.env)));

  readonly mcpClient = new McpClientCapability();

  readonly scheduler = new Scheduler({
    callbacks: {
      runRoutine: async (p: { routineId: string }) => { this.domain.runSync(this.guards.resetSlice()); await runExecuteRoutine(this.kikoCtx, p.routineId, false); },
      retryRoutine: async (p: { routineId: string }) => { this.domain.runSync(this.guards.resetSlice()); await runExecuteRoutine(this.kikoCtx, p.routineId, true); },
      runPipeline: async (p: { pipelineId: string; input?: string }) => { this.domain.runSync(this.guards.resetSlice()); await executePipeline(this.kikoCtx, p.pipelineId, p.input ?? ""); },
      advancePipeline: async (p: { runId: string }) => { this.domain.runSync(this.guards.resetSlice()); await advancePipelineRun(this.kikoCtx, p.runId); },
      sweepStuck: async () => { this.domain.runSync(this.guards.resetSlice()); await this.runState.sweepStuck(); },
      sweepAnswered: async () => { this.domain.runSync(this.guards.resetSlice()); await this.runState.sweepStuck(); },
      runFollowup: async (p: { sessionId: string; note: string }) => { this.domain.runSync(this.guards.resetSlice()); await this.executeFollowup(p.sessionId, p.note); },
      consolidateMemory: async (p: { sessionId: string }) => { this.domain.runSync(this.guards.resetSlice()); await ops.consolidateSessionMemory(this.kikoCtx, p.sessionId); },
      refreshArtifact: async (p: { artifactId: string }) => { this.domain.runSync(this.guards.resetSlice()); await refreshArtifactWithBroadcast(this.kikoCtx, p.artifactId); },
      processWebhook: async (payload: WebhookDeliveryPayload) => {
        this.domain.runSync(this.guards.resetSlice());
        try {
          await processWebhookDelivery(this.kikoCtx, payload);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.webhooks.recordError({ hookId: payload.hookId, deliveryId: payload.deliveryId, filterScript: payload.filterPlugin ?? null, error: `webhook_delivery_failed:${msg}` });
          console.warn(`processWebhook(${payload.hookId}/${payload.deliveryId}) failed:`, msg);
        }
      },
    },
  });

  readonly harness = new PiHarness({
    storage: async (doStorage) => {
      this.piStorage = openPiStorage(doStorage, this.domain, this.threads);
      return this.piStorage;
    },
    harness: async ({ storage, context, onWake }) => {
      const registry = createRegistry();
      registry.install(buildKikoExtension(this.kikoCtx));
      registry.install(createFitImagesExtension(photonImages));
      registry.install(createWebFetchExtension());
      await this.modelsReadyNow();
      return Harness.open(storage, { models: this.models, registry, onWake, settings: { compaction: { enabled: true } } }, context);
    },
  });

  readonly lifecycle = Lifecycle.install(this).use(this.scheduler).use(this.harness).use(this.mcpClient);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"_tag":"Ping"}', '{"_tag":"Pong"}'));
    this.owner = env.EMAIL_OWNER?.trim() || DEFAULT_LOCAL_OWNER;
    this.domain = makeDomainRuntime({
      ctx, env, scheduler: this.scheduler, mcpClient: this.mcpClient,
      // Changes made while the constructor is still wiring (before the stream hub exists) have no listener yet.
      announce: (ev, p) => this.stream?.announce(ev, p),
      sessions: {
        owner: () => this.owner,
        wake: (o) => this.wakeSession(o),
        prompt: (t, sid) => this.chatPrompt(t, sid),
        endRun: (sid) => this.endRun(sid),
        syncModel: (sid) => ops.syncSessionModel(this.kikoCtx, sid),
        notifyOwner: (t, b, u, sid) => ops.notifyOwner(this.kikoCtx, t, b, u, sid),
        refreshModels: (providers) => this.refreshModels(providers),
      },
    });
    this.settingsStore = this.domain.runSync(Settings);
    this.threads = this.domain.runSync(Threads);
    this.steps = this.domain.runSync(Steps);
    this.domain.runSync(this.threads.thread(ROOT_SESSION));
    this.vault = this.domain.runSync(Vault);
    const built = buildModels(this.domain, this.vault);
    this.models = built.models;
    this.credentials = built.credentials;
    this.loadModelCatalog = built.loadCatalog;
    this.memory = this.domain.runSync(Memory);
    this.guards = this.domain.runSync(Guards);
    this.chatLog = this.domain.runSync(ChatLog);
    this.stream = new SessionStreamHub({
      domain: this.domain,
      ctx, harness: this.harness, threads: this.threads, chatLog: this.chatLog, steps: this.steps,
      guards: this.guards, runningSessions: this.runningSessions, queuedSessions: this.queuedSessions,
      onRunView: (sid, view) => this.announceRun(sid, view),
      onPlaced: (sid, opId) => this.lastOperationId.set(sid, opId),
      publicPayload: (p) => publicPayload(this.domain, this.threads, p),
      warn: (k, m, c) => this.warn(k, m, c),
    });
    this.runState = new RunStateStore({
      sql: ctx.storage.sql, scheduler: this.scheduler, harness: this.harness,
      announce: (ev, p) => this.stream.announce(ev, p),
      notifyOwner: (t, b, u, sid) => ops.notifyOwner(this.kikoCtx, t, b, u, sid),
      endRun: (sid) => this.endRun(sid), ensureSessionWatch: (sid) => this.stream.ensureSessionWatch(sid),
      queuedSends: (sid) => this.stream.queuedSends(sid),
      announceQueue: (sid) => this.stream.announceQueue(sid),
      warn: (k, m, c) => this.warn(k, m, c),
    });
    this.mcp = this.domain.runSync(Mcp);
    this.oauth = this.domain.runSync(McpOAuth);
    this.subagents = new SubagentPool(
      ctx.storage.sql,
      () => this.domain.runSync(this.settingsStore.get()).maxSubagents,
      (ev) => this.stream.announce("subagent.status", ev),
      (rec) => this.stream.announce("subagent.updated", rec),
    );
    this.files = new FileStore(ctx.storage.sql, env.FILES);
    this.skills = this.domain.runSync(Skills);
    this.plugins = new PluginStore(this.domain, ctx.storage.sql, this.skills, this.guards, env);
    this.catalog = new CatalogStore(this.domain, ctx.storage.sql, this.guards, env, {
      listMcpViews: () => this.domain.runSync(this.mcp.listServerViews()),
      listConnectedComposioToolkits: () => this.domain.runSync(this.mcp.listConnectedComposioToolkits()),
      syncComposioConnectedToolkits: (slugs) => this.domain.runPromise(this.mcp.syncComposioConnectedToolkits(slugs)),
      listPlugins: () => this.plugins.list(),
      listSkills: () => this.domain.runSync(this.skills.list()),
    });
    this.workspace = new WorkspaceStore(ctx.storage.sql, ctx.storage);
    this.routines = new RoutineStore(ctx.storage.sql, this.scheduler);
    this.pipelines = new PipelineStore(ctx.storage.sql, this.scheduler);
    this.reports = this.domain.runSync(Reports);
    this.surfaces = this.domain.runSync(Surfaces);
    this.visuals = this.domain.runSync(Visuals);
    this.artifacts = new ArtifactStore(ctx.storage.sql, { workspace: this.workspace, scheduler: this.scheduler });
    this.emails = new EmailStore(ctx.storage.sql);
    this.webhooks = new WebhookStore(ctx.storage.sql);
    this.tasks = this.domain.runSync(Tasks);
    this.deliverables = this.domain.runSync(Deliverables);
    this.notes = this.domain.runSync(Notes);
    this.push = new PushNotifier(this.domain, ctx.storage.sql, this.guards, {
      publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT,
    });
    this.djs = createDjsRuntime(
      {
        vault: this.vault, memory: this.memory, guards: this.guards, files: this.files,
        workspace: this.workspace, reports: this.reports, deliverables: this.deliverables,
        stream: this.stream, mcp: this.mcp, settingsStore: this.settingsStore, domain: this.domain,
      },
      {
        notifyOwner: (t, b, u) => ops.notifyOwner(this.kikoCtx, t, b, u),
        scheduleFollowup: (delaySeconds, note) =>
          scheduleFollowup(this.scheduler, this.domain.runSync(this.settingsStore.get()).timezone, { delaySeconds }, note),
      },
    );
    this.kikoCtx = {
      ctx: this.ctx, env: this.env, domain: this.domain, harness: this.harness, scheduler: this.scheduler,
      settingsStore: this.settingsStore, vault: this.vault, memory: this.memory, guards: this.guards,
      mcp: this.mcp, catalog: this.catalog, plugins: this.plugins, subagents: this.subagents, files: this.files, skills: this.skills,
      workspace: this.workspace, routines: this.routines, pipelines: this.pipelines, reports: this.reports,
      surfaces: this.surfaces, visuals: this.visuals, artifacts: this.artifacts, emails: this.emails, webhooks: this.webhooks,
      tasks: this.tasks, deliverables: this.deliverables, push: this.push, notes: this.notes,
      djs: this.djs, models: this.models, credentials: this.credentials, threads: this.threads,
      stream: this.stream, runState: this.runState, runningSessions: this.runningSessions,
      backgroundSessions: this.backgroundSessions, syncedModels: this.syncedModels, naming: this.naming,
      getOwner: () => this.owner,
      getPiStorage: () => this.piStorage,
      startLifecycle: () => this.lifecycle.start(),
      modelsReadyNow: this.modelsReadyNow,
      announce: (ev, p) => this.stream.announce(ev, p),
      broadcastMeta: (tid, meta) => this.broadcastMeta(tid, meta),
      wakeSession: (o) => this.wakeSession(o),
      beginWake: (sid) => { this.wakingSessions.add(sid); },
      endWake: (sid) => { this.wakingSessions.delete(sid); },
      chatPrompt: (t, sid) => this.chatPrompt(t, sid),
      endRun: (sid) => this.endRun(sid),
      listSessionSummaries: () => this.listSessionSummaries(),
      busySessions: () => this.busySessions(),
      listed: (rows, busy, asks) => this.listed(rows, busy, asks),
      refreshModels: (providers) => this.refreshModels(providers),
      syncSessionModel: (sid) => ops.syncSessionModel(this.kikoCtx, sid),
      notifyOwner: (t, b, u, sid) => ops.notifyOwner(this.kikoCtx, t, b, u, sid),
      consolidateSessionMemory: (sid, entries) => ops.consolidateSessionMemory(this.kikoCtx, sid, entries),
      warn: (k, m, c) => this.warn(k, m, c),
    };
    this.rpc = makeDoRpc(this.domain, this.kikoCtx);
    attachDomainSync(this.kikoCtx, (ev, p) => this.stream.announce(ev, p), (session) => this.domain.runSync(this.threads.threadOfSession(session)));
  }

  /**
   * Runs inside blockConcurrencyWhile on every wake, so it holds only what a request needs before it can be answered
   * (D2): the seeded provider key. Recovery work (busy-session watches, routine reconcile, subscribed watches, built-in
   * routines) runs after the first response instead of in front of it.
   */
  async onStart(): Promise<void> {
    await this.seedCredentials();
    this.ctx.waitUntil(this.recoverAfterWake());
  }

  private async recoverAfterWake(): Promise<void> {
    try {
      await this.busySessions();
      await this.reconcileRoutineSessions();
      await this.stream.restoreSubscribedWatches();
      await this.routines.syncBuiltins(this.domain.runSync(this.settingsStore.get()));
    } catch (cause) {
      this.warn("wake-recovery", "recovery after wake failed", cause);
    }
  }

  /** The real pi conversation id behind the heartbeat triage placeholder, if one was ever created. */
  private heartbeatSessionId(): string | undefined {
    return this.ctx.storage.sql
      .exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = ?`, HEARTBEAT_SESSION_META_KEY)
      .toArray()[0]?.value;
  }

  private isTriageSessionId(sessionId: string): boolean {
    return isTriageSession(sessionId) || sessionId === this.heartbeatSessionId();
  }

  private settledTurnMarker(sessionId: string): string | undefined {
    return this.ctx.storage.sql
      .exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = ?`, `settled_turn:${sessionId}`)
      .toArray()[0]?.value;
  }

  private persistSettledTurnMarker(sessionId: string, marker: string): void {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO tock_meta (key, value) VALUES (?, ?)`,
      `settled_turn:${sessionId}`,
      marker,
    );
  }

  /**
   * Watches sessions with active routine runs so a run that finished while
   * the DO was hibernated/evicted still gets its first !busy reconcile (and
   * thus settleTurn) instead of wedging the routine in `running` forever.
   */
  private async reconcileRoutineSessions(): Promise<void> {
    const sessionIds = new Set<string>();
    for (const run of this.routines.listRuns(undefined, 200)) {
      if (run.status !== "running" || !run.sessionId) continue;
      const sid =
        run.sessionId === HEARTBEAT_TRIAGE_SESSION ? this.heartbeatSessionId() : run.sessionId;
      if (sid) sessionIds.add(sid);
    }
    await Promise.allSettled(
      [...sessionIds].map((sid) =>
        this.stream.ensureSessionWatch(sid, { reconcileInitial: true }).catch((cause) =>
          this.warn(`routine-reconcile:${sid}`, `failed to reconcile routine session ${sid}`, cause),
        ),
      ),
    );
  }

  private async seedCredentials(): Promise<void> {
    const key = this.env.OPENCODE_API_KEY?.trim();
    if (!key) return;
    if (await this.credentials.read(OPENCODE_PROVIDER)) return;
    await this.credentials.modify(OPENCODE_PROVIDER, async () => ({ type: "api_key", key }));
  }

  override async fetch(request: Request): Promise<Response> {
    await this.lifecycle.start();
    return this.onRequest(request);
  }

  async onRequest(request: Request): Promise<Response> {
    this.domain.runSync(this.guards.resetSlice());
    if (this.domain.runSync(this.mcp.isOAuthCallback(request))) {
      const response = await this.domain.runPromise(this.mcp.handleOAuthCallback(request));
      this.stream.announce("domain.changed", { domain: "mcp", action: "refresh" });
      return response;
    }
    if (new URL(request.url).pathname === "/mcp/oauth/callback") {
      return Response.json(
        { ok: false, error: "invalid_oauth_state" },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const owner = request.headers.get("x-kiko-owner") ?? this.owner;
      this.owner = owner;
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server, [OWNER_WS_TAG]);
      writeAttachment(server, { owner, chatSubs: [], appSubIds: [] });
      this.ctx.waitUntil(this.domain.runPromise(this.vault.resolve(`llm:${OPENCODE_PROVIDER}`)).catch(() => undefined));
      return new Response(null, { status: 101, webSocket: client });
    }
    return Response.json({ ok: true, service: "kiko" });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.lifecycle.start();
    this.domain.runSync(this.guards.resetSlice());
    const attachment = readAttachment(ws);
    if (attachment.owner) this.owner = attachment.owner;
    await dispatchWebSocketMessage(ws, message, {
      request: (tag, payload) => this.request(tag, payload),
      subscribeChat: (s, id, p) => this.stream.subscribeChat(s, id, p),
      subscribeEvents: (s, id) => this.stream.subscribeEvents(s, id),
      unsubscribe: (s, id) => {
        const removedThreads = this.stream.unsubscribeSocket(s, id);
        for (const threadId of removedThreads) {
          const sid = this.domain.runSync(this.threads.session(threadId));
          if (sid && this.canStopSessionWatch(sid)) {
            void this.stream.stopSessionWatch(sid);
          }
        }
      },
    });
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const attachment = readAttachment(ws);
    if (ws.readyState === 1 || ws.readyState === 2) {
      try { ws.close(code, reason); } catch (cause) { this.warn("ws:close", "webSocketClose failed", cause); }
    }
    for (const sub of attachment.chatSubs) {
      const sid = this.domain.runSync(this.threads.session(sub.threadId));
      if (sid && this.canStopSessionWatch(sid)) {
        void this.stream.stopSessionWatch(sid);
      }
    }
  }

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    this.warn("ws:error", "webSocketError triggered", error);
    if (ws.readyState === 1 || ws.readyState === 2) {
      try { ws.close(1011); } catch (cause) { this.warn("ws:error-close", "webSocketError close failed", cause); }
    }
  }

  private async prepareWake(opts: WakeSessionOptions, watch = true): Promise<void> {
    // A new turn is starting: its eventual !busy view must settle again even
    // if this instance already reconciled the previous idle view.
    this.reconciledSessions.delete(opts.sessionId);
    this.cancelMcpIdleDisconnect();
    if (opts.background) this.backgroundSessions.add(opts.sessionId);
    else this.backgroundSessions.delete(opts.sessionId);
    this.runState.writeRunContext(opts.sessionId, opts.runContextQuery ?? opts.text, opts.visualContext ?? "");
    if (opts.model || opts.thinkingLevel) {
      await this.configureSession(opts.sessionId, { model: opts.model, thinkingLevel: opts.thinkingLevel });
    } else if (opts.useBackgroundModel) {
      const cfg = this.domain.runSync(this.settingsStore.get());
      const bg = parseModelSpec(chatModelSpec(this.env, cfg.backgroundModel || this.env.BACKGROUND_MODEL || cfg.model));
      if (bg) await this.harness.session(opts.sessionId).setModel(bg);
      else await ops.syncSessionModel(this.kikoCtx, opts.sessionId);
    } else if (!opts.skipModelSync) {
      await ops.syncSessionModel(this.kikoCtx, opts.sessionId);
    }
    if (watch) await this.stream.ensureSessionWatch(opts.sessionId);
    this.domain.runSync(this.guards.startTurn(opts.sessionId));
  }

  private canStopSessionWatch(sessionId: string): boolean {
    return (
      !this.runningSessions.has(sessionId) &&
      !this.queuedSessions.has(sessionId) &&
      !this.wakingSessions.has(sessionId) &&
      !this.stream.viewed(sessionId)
    );
  }

  private async ensureLiveSession(sessionId: string, threadId?: string | null): Promise<string> {
    if (sessionId === ROOT_SESSION) {
      return ROOT_SESSION;
    }
    if (sessionId === HEARTBEAT_TRIAGE_SESSION) {
      const existing = this.heartbeatSessionId();
      if (existing) {
        try {
          await this.harness.conversation(existing);
          return existing;
        } catch (err) {
          if (!isMissingPiSessionError(err)) throw err;
        }
      }
      const fresh = await this.harness.sessions.create();
      const freshId = String(fresh.id);
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO tock_meta (key, value) VALUES (?, ?)`,
        HEARTBEAT_SESSION_META_KEY,
        freshId,
      );
      return freshId;
    }

    try {
      await this.harness.conversation(sessionId);
      return sessionId;
    } catch (err) {
      if (!isMissingPiSessionError(err)) throw err;
      const fresh = await this.harness.sessions.create();
      const freshId = String(fresh.id);
      // Heal onto the caller's thread (or the thread already bound to the dead
      // session) so the fresh conversation never spawns a ghost thread.
      const tid = threadId ?? this.domain.runSync(this.threads.threadOfSession(sessionId));
      if (tid && tid !== MAIN_THREAD_ID) {
        if (this.domain.runSync(this.threads.session(tid))) {
          this.domain.runSync(this.threads.rebind(tid, freshId));
        } else {
          this.domain.runSync(this.threads.bind(tid, freshId));
        }
      }
      return freshId;
    }
  }

  private async wakeSession(opts: WakeSessionOptions): Promise<PiReceipt & { readonly sessionId?: string }> {
    const liveSessionId = await this.ensureLiveSession(
      opts.sessionId,
      opts.threadId ?? this.domain.runSync(this.threads.threadOfSession(opts.sessionId)),
    );
    this.wakingSessions.add(liveSessionId);
    try {
      await this.prepareWake({ ...opts, sessionId: liveSessionId }, true);
      const input = await ops.buildUserInput(this.kikoCtx, opts.text);
      const receipt = await this.harness.submit(input, {
        session: liveSessionId,
        ...(opts.operationId ? { operationId: opts.operationId } : {}),
        ...(opts.onAbort ? { onAbort: opts.onAbort } : {}),
        ...(opts.entry ? { entry: opts.entry } : {}),
      });
      this.lastOperationId.set(liveSessionId, String(receipt.operationId));
      await this.stream.ensureSessionWatch(liveSessionId);
      return { ...receipt, sessionId: liveSessionId };
    } finally {
      this.wakingSessions.delete(liveSessionId);
    }
  }

  private extractSubagentProgress(
    view: ConversationView,
  ): { readonly text: string; readonly kind: "tool" | "thinking" | "text" } | null {
    const docs = view.docs as Record<string, unknown> | undefined;
    const live = docs?.["pi.live"] as
      | {
          generation?: {
            message?: {
              content?: ReadonlyArray<{
                type?: string;
                id?: string;
                name?: string;
                arguments?: Record<string, unknown>;
                thinking?: string;
                text?: string;
              }>;
            };
          };
          tools?: ReadonlyArray<{ callId?: string; name?: string; status?: string }>;
        }
      | undefined;
    if (!live) return null;

    const genBlocks = live.generation?.message?.content ?? [];
    const activeTool = live.tools?.findLast((t) => t.status === "running" || t.status === "pending");
    if (activeTool?.name) {
      let args: Record<string, unknown> = {};
      const genCall = genBlocks.find(
        (b) => b.type === "toolCall" && activeTool.callId && b.id === activeTool.callId,
      );
      if (genCall?.arguments && typeof genCall.arguments === "object") {
        args = genCall.arguments;
      } else {
        const rawEntries = (view as unknown as { entries?: ReadonlyArray<{ model?: ReadonlyArray<{ content?: unknown }> }> }).entries;
        const lastEntry = rawEntries?.at(-1);
        const entryBlocks = lastEntry?.model?.flatMap((m) => (Array.isArray(m.content) ? m.content : [])) ?? [];
        const entryCall = entryBlocks.find(
          (b): b is { type?: string; id?: string; arguments?: Record<string, unknown> } =>
            typeof b === "object" &&
            b !== null &&
            (b as { type?: unknown }).type === "toolCall" &&
            Boolean(activeTool.callId) &&
            (b as { id?: unknown }).id === activeTool.callId,
        );
        if (entryCall?.arguments && typeof entryCall.arguments === "object") {
          args = entryCall.arguments;
        }
      }
      const sentence = TOOL_SENTENCES[activeTool.name];
      const text = sentence
        ? fillSentence(sentence.status.inProgress, sentence.object?.(args))
        : activeTool.name;
      return { text, kind: "tool" };
    }

    const trailing = genBlocks.at(-1);
    if (trailing?.type === "thinking") {
      return { text: "Thinking", kind: "thinking" };
    }
    if (trailing?.type === "text" && typeof trailing.text === "string") {
      const line = trailing.text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);
      if (line) {
        return { text: line.slice(0, 120), kind: "text" };
      }
    }
    return null;
  }

  private announceRun(sessionId: string, view: ConversationView): void {
    const docs = view.docs as Record<string, unknown> | undefined;
    const live = docs?.["pi.live"] as { run?: unknown; runFailure?: { reason: string; detail?: string } } | undefined;
    if (!docs || !("pi.live" in docs)) return;
    const subagent = this.subagents.getByConversationId(sessionId);
    if (subagent && (subagent.status === "running" || subagent.status === "queued")) {
      const prog = this.extractSubagentProgress(view);
      if (prog) {
        this.subagents.updateProgress(subagent.taskId, prog.text, prog.kind);
      }
    }
    const busy = live?.run !== undefined;
    let emitFailure = false;
    if (busy) {
      // A live run invalidates any earlier idle reconcile for this session.
      this.reconciledSessions.delete(sessionId);
      if (this.runningSessions.has(sessionId)) return;
      this.cancelMcpIdleDisconnect();
      this.runningSessions.add(sessionId);
      this.domain.runSync(this.guards.startTurn(sessionId));
    } else {
      // First !busy reconcile in this instance (e.g. after hibernation, when
      // runningSessions was reset and a plain transition check would skip
      // settlement) must still run settleTurn below, exactly once — without
      // re-broadcasting a stale failure toast to reconnecting clients.
      const firstReconcile = !this.reconciledSessions.has(sessionId);
      this.reconciledSessions.add(sessionId);
      const wasRunning = this.runningSessions.has(sessionId);
      if (!wasRunning && !firstReconcile) return;
      if (wasRunning) {
        this.runningSessions.delete(sessionId);
        this.stream.flushStreaming(this.domain.runSync(this.threads.threadOfSession(sessionId)) ?? sessionId);
        emitFailure = true;
      }
    }
    const announcedFailure = !busy && emitFailure ? live?.runFailure : undefined;
    const fail = announcedFailure ? classifyProviderFailure(announcedFailure.detail ?? announcedFailure.reason) : undefined;
    this.stream.announce("session.status", {
      sessionId, busy, failure: announcedFailure,
      ...(fail ? { failureKind: fail.kind, failureHint: fail.hint, retryable: fail.retryable } : {}),
    });
    if (!busy) {
      this.ctx.waitUntil(
        this.settleTurn(sessionId, live?.runFailure).catch((err) => console.warn(`settleTurn(${sessionId}) failed:`, err)),
      );
    }
  }

  private async settleTurn(sessionId: string, failure: { reason: string; detail?: string } | undefined): Promise<void> {
    const entries = await this.harness.session(sessionId).messages();
    const summary = summarizeEntries(entries);
    const threadId = this.domain.runSync(this.threads.threadOfSession(sessionId)) ?? sessionId;
    const reply = entries.flatMap((e) => e.model ?? []).findLast((m) => m.role === "assistant");
    if (reply) this.domain.runSync(this.guards.noteSpoke(sessionId));
    const at = failure?.reason === "aborted" ? 0 : typeof reply?.timestamp === "number" ? reply.timestamp : Date.now();
    const meta = this.isTriageSessionId(sessionId) ? null : this.domain.runSync(this.threads.replied(threadId, at, summary));
    if (meta) this.broadcastMeta(threadId, meta);
    const settledRun = this.routines.settleByOperationOrSession(
      this.lastOperationId.get(sessionId),
      sessionId,
      failure ? { status: "failed", error: failure.detail ?? failure.reason } : { status: "done", summary: summary.preview || null },
    );
    if (settledRun) {
      this.stream.announce("domain.changed", { domain: "schedules", action: "refresh", id: settledRun.routineId });
    }
    // Persisted settled-entry marker: a post-hibernation reconcile of the
    // same conversation tail must not re-notify or re-consolidate.
    const lastEntryId = (entries.at(-1) as { readonly id?: unknown } | undefined)?.id;
    const marker = `${lastEntryId !== undefined && lastEntryId !== null ? String(lastEntryId) : ""}|${failure?.reason ?? ""}|${typeof reply?.timestamp === "number" ? reply.timestamp : ""}`;
    const alreadySettled = this.settledTurnMarker(sessionId) === marker;
    this.persistSettledTurnMarker(sessionId, marker);
    if (this.canStopSessionWatch(sessionId)) {
      await this.stream.stopSessionWatch(sessionId);
    }
    if (!this.runningSessions.has(sessionId) && !this.queuedSessions.has(sessionId)) {
      this.scheduleMcpIdleDisconnect();
    }
    if (
      !alreadySettled &&
      summary.messageCount > 0 &&
      failure?.reason !== "aborted" &&
      !this.stream.viewed(sessionId) &&
      this.stream.watchers() === 0 &&
      !this.backgroundSessions.has(sessionId)
    ) {
      this.ctx.waitUntil(
        ops.notifyOwner(
          this.kikoCtx, meta?.title || summary.title || "Kiko",
          failure ? (failure.detail ?? failure.reason) : summary.preview || "Finished",
          failure ? "urgent" : "normal", sessionId,
        ).catch((c) => this.warn(`notify:${sessionId}`, "notifyOwner failed", c)),
      );
    }
    if (!alreadySettled && summary.messageCount > 0 && summary.messageCount % CONSOLIDATE_EVERY_MESSAGES === 0) {
      this.ctx.waitUntil(
        ops.consolidateSessionMemory(this.kikoCtx, sessionId, entries).catch((c) => this.warn(`consolidate:${sessionId}`, "consolidateSessionMemory failed", c)),
      );
    }
  }

  private cancelMcpIdleDisconnect(): void {
    if (this.mcpIdleTimer !== undefined) { clearTimeout(this.mcpIdleTimer); this.mcpIdleTimer = undefined; }
  }

  private hasBusySessions(): boolean {
    return (
      this.runningSessions.size > 0 || this.queuedSessions.size > 0 || this.wakingSessions.size > 0
    );
  }

  private closeIdleMcpConnections(): Promise<void> {
    if (this.hasBusySessions()) return Promise.resolve();
    const snapshot = Object.entries(this.mcpClient.loaded()?.mcpConnections ?? {}).filter(
      ([, conn]) => conn.connectionState !== "authenticating",
    );
    if (snapshot.length === 0) return Promise.resolve();
    return Promise.allSettled(
      snapshot.map(async ([id, conn]) => {
        // Re-check at fire time: a session may have started during the grace
        // period, and a reconnected server is a different connection object
        // that must not be closed from under its fresh user.
        if (this.hasBusySessions()) return;
        if (this.mcpClient.loaded()?.mcpConnections[id] !== conn) return;
        if (conn.connectionState === "authenticating") return;
        await this.mcpClient
          .load()
          .then((client) => client.closeConnection(id))
          .catch((c) => this.warn("mcp:idle-close", `closeConnection(${id}) failed`, c));
      }),
    ).then(() => undefined);
  }

  private scheduleMcpIdleDisconnect(): void {
    const hasClosable = Object.values(this.mcpClient.loaded()?.mcpConnections ?? {}).some(
      (conn) => conn.connectionState !== "authenticating",
    );
    if (this.hasBusySessions() || !hasClosable) return;
    this.cancelMcpIdleDisconnect();
    this.mcpIdleTimer = setTimeout(() => {
      this.mcpIdleTimer = undefined;
      if (!this.hasBusySessions()) {
        void this.closeIdleMcpConnections();
      }
    }, MCP_IDLE_GRACE_MS);
  }

  private broadcastMeta(threadId: string, meta: ThreadMeta): void { this.stream.announce("thread.meta", { threadId, meta }); }

  private async endRun(sessionId: string): Promise<void> {
    await this.harness.abort({ session: sessionId });
    const ask = this.runState.getPendingAsk(sessionId);
    if (ask) this.runState.trackAsk(sessionId, ask.taskId, null);
    if (this.runningSessions.delete(sessionId)) this.stream.announce("session.status", { sessionId, busy: false });
  }

  private async busySessions(): Promise<ReadonlySet<string>> {
    const sessions = await this.harness.sessions.list().catch((c) => { this.warn("session.list", "pi sessions could not be listed", c); return []; });
    const busyWatches: Promise<void>[] = [];
    for (const s of sessions) {
      const sid = String(s.id);
      // Never create a thread row for the triage conversation (its real pi id
      // does not match the `triage:` prefix the thread list filters on), or
      // it shows up as a mystery untitled thread.
      if (
        !this.isTriageSessionId(sid) &&
        !this.subagents.isSubagentConversation(sid) &&
        !this.domain.runSync(this.threads.threadOfSession(sid))
      ) {
        this.domain.runSync(this.threads.thread(sid));
      }
      if (s.busy) {
        this.runningSessions.add(sid);
        busyWatches.push(this.stream.ensureSessionWatch(sid, { reconcileInitial: true }).catch((e) => this.warn(`ensureSessionWatch:${sid}`, `session watch failed for ${sid}`, e)));
      }
    }
    if (busyWatches.length) await Promise.allSettled(busyWatches);
    return new Set(sessions.filter((s) => s.busy).map((s) => String(s.id)));
  }

  private listed(rows: readonly ThreadRow[], busy: ReadonlySet<string>, asks?: ReadonlyMap<string, PendingAskRecord>) {
    const pending = asks ?? this.runState.listPendingAsks();
    const badgesByParent = this.subagents.listBadgesByParent();
    return rows.map(({ session, ...row }) => ({
      ...row, busy: busy.has(session),
      needs: pending.get(session)?.ask.question ?? null,
      needsKind: pending.get(session)?.ask.kind ?? null,
      subagents: badgesByParent.get(row.id) ?? [],
    }));
  }

  private async listSessionSummaries() {
    const busy = await this.busySessions();
    const unsummarized = this.domain.runSync(this.threads.unsummarized());
    if (unsummarized.length > 0) {
      await Promise.all(unsummarized.slice(0, 3).map(({ id, session }) => this.backfillSummary(id, session)));
      if (unsummarized.length > 3) {
        this.ctx.waitUntil(Promise.allSettled(unsummarized.slice(3).map(({ id, session }) => this.backfillSummary(id, session))));
      }
    }
    const asks = this.runState.listPendingAsks();
    const settled = this.domain.runSync(this.threads.autoSettle(Date.now(), (s) => busy.has(s) || asks.has(s) || this.queuedSessions.has(s)));
    if (settled.length) {
      this.stream.announce("threads.settled", { settled: settled.map(({ threadId, meta }) => ({ threadId, settledAt: meta.settledAt })) });
    }
    const cut = this.domain.runSync(this.threads.settledCut());
    const rows = this.domain.runSync(this.threads.list()).filter((r) => !cut || !r.meta.archived || (r.meta.settledAt ?? 0) >= cut.before);
    return { threads: this.listed(rows, busy, asks), olderSettled: cut };
  }

  private async backfillSummary(threadId: string, session: string): Promise<void> {
    try {
      this.domain.runSync(this.threads.summarize(threadId, summarizeEntries(await this.harness.session(session).messages())));
    } catch (cause) {
      this.warn(`session.list:${threadId}`, `pi session ${session} could not be read for ${threadId}`, cause);
      this.domain.runSync(this.threads.markSummaryAttempted(threadId, Date.now()));
    }
  }

  private warn(key: string, message: string, cause: unknown): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(`${message}:`, cause instanceof Error ? cause.message : cause);
  }

  private async executeFollowup(sessionId: string, note: string): Promise<void> {
    this.domain.runSync(this.guards.resetSlice());
    await this.wakeSession({
      sessionId,
      threadId: this.domain.runSync(this.threads.threadOfSession(sessionId)) ?? null,
      text: `[scheduled-followup] ${note}`,
      runContextQuery: note,
      background: true,
      entry: { kind: "kiko.followup", data: { note } },
    });
  }

  // --- Public DO RPC surface ---

  /** Unary socket methods, answered by the RpcProtocol handlers (do/handlers) through the DO's RpcServer. */
  async request(tag: RequestTag, body: Record<string, unknown>): Promise<unknown> { return this.rpc.call(tag, body); }
  async answerAsk(sessionId: string, answer: string) { return this.runState.answerAsk(sessionId, answer); }
  async listSessions() { await this.lifecycle.start(); return this.listSessionSummaries(); }
  async listAvailableModels(provider?: string) { return ops.listAvailableModels(this.kikoCtx, provider); }
  async refreshModels(providers?: readonly string[]) {
    await this.lifecycle.start();
    await this.modelsReadyNow();
    const res = await this.models.refresh({ providers: providers ? [...providers] : undefined, force: true });
    return { refreshed: !res.aborted, errorCount: res.errors.size };
  }
  async listProviders() {
    await this.lifecycle.start();
    await this.modelsReadyNow();
    const creds = new Set((await this.credentials.list()).map((c) => c.providerId));
    return this.models.getProviders().map((p) => ({ id: p.id, name: p.name, configured: creds.has(p.id) }));
  }
  async setProviderCredential(providerId: string, apiKey: string) {
    await this.lifecycle.start();
    await this.credentials.modify(providerId, async () => ({ type: "api_key", key: apiKey }));
    return { saved: true as const, providerId };
  }
  async deleteProviderCredential(providerId: string) { await this.lifecycle.start(); await this.credentials.delete(providerId); return { deleted: true as const, providerId }; }
  async configureSession(sessionId: string, opts: { model?: string; thinkingLevel?: ThinkingLevelOption }) {
    await this.lifecycle.start();
    return ops.configureSession(this.kikoCtx, sessionId, opts);
  }
  async getHealth() {
    await this.lifecycle.start();
    return {
      ok: true as const, settings: this.domain.runSync(this.settingsStore.get()), activeSubagents: this.subagents.runningCount,
      mcpServers: this.domain.runSync(this.mcp.listServers()).length, skills: this.domain.runSync(this.skills.list()).length,
      files: this.files.list().length, pushPublicKey: this.env.VAPID_PUBLIC_KEY ?? null,
    };
  }
  async updateSettings(patch: Partial<Omit<OwnerSettings, "updatedAt">>): Promise<OwnerSettings> {
    await this.lifecycle.start();
    return ops.updateSettings(this.kikoCtx, patch);
  }
  async syncProactiveRoutines() { await this.lifecycle.start(); return this.routines.syncBuiltins(this.domain.runSync(this.settingsStore.get())); }
  async notifyOwnerNow(title: string, body: string, urgency: NotificationUrgency = "normal") { await this.lifecycle.start(); return ops.notifyOwner(this.kikoCtx, title, body, urgency); }
  async listQueuedNotifications() { await this.lifecycle.start(); return this.push.listQueued(); }
  async flushQueuedNotifications() { await this.lifecycle.start(); return ops.flushQueuedNotifications(this.kikoCtx); }
  async setSecret(name: string, value: string, description = "", scopes = "", origin = "") {
    await this.lifecycle.start();
    await this.domain.runPromise(this.vault.set(name, value, description, scopes, origin));
    await this.domain.runPromise(this.mcp.invalidateSecret(name));
    return { saved: true as const };
  }
  async listSecrets() { await this.lifecycle.start(); return this.domain.runSync(this.vault.listMeta()); }
  async uploadFile(name: string, mime: string, bytes: Uint8Array, sessionId?: string): Promise<FileMeta> { await this.lifecycle.start(); return this.files.put(name, mime, bytes, sessionId ?? null); }
  async getFile(id: string) { await this.lifecycle.start(); return this.files.get(id); }
  async getFileMetaOrInline(id: string): Promise<{ readonly kind: "r2"; readonly meta: FileMeta; readonly r2Key: string } | { readonly kind: "inline"; readonly meta: FileMeta; readonly bytes: Uint8Array } | null> {
    await this.lifecycle.start();
    const located = this.files.getMetaWithLocator(id);
    if (!located) return null;
    if (located.meta.storageKind === "r2" && located.r2Key) return { kind: "r2", meta: located.meta, r2Key: located.r2Key };
    const bytes = this.files.getSqliteBytes(id);
    return bytes ? { kind: "inline", meta: located.meta, bytes } : null;
  }
  async registerR2File(input: { id: string; name: string; mime: string; size: number; r2Key: string; sessionId?: string | null }) {
    await this.lifecycle.start();
    return this.files.registerR2(input, {
      waitUntil: (p) => this.ctx.waitUntil(p),
      onExtractError: (err) => this.warn(`r2-extract:${input.id}`, "deferred R2 extraction failed", err),
    });
  }
  async listFiles(sessionId?: string) { await this.lifecycle.start(); return this.files.list(sessionId); }
  async searchFiles(query: string, limit = 10) { await this.lifecycle.start(); return this.files.search(query, limit); }
  async readExtractedFile(id: string) { await this.lifecycle.start(); return this.files.readExtracted(id); }
  renderHtmlVisual(visualId: string, origin?: string) { return this.domain.runSync(this.visuals.renderDocument(visualId, origin)); }
  renderSharedHtmlVisual(visualId: string, nonce: string, origin?: string) { return this.domain.runSync(this.visuals.renderDocument(visualId, origin, nonce)); }
  async renderArtifact(artifactId: string, version?: number) { await this.lifecycle.start(); return renderArtifactForHttp(this.kikoCtx, artifactId, version); }
  async createVisualShareToken(visualId: string, ttlSeconds?: number) {
    await this.lifecycle.start();
    return this.domain.runPromise(this.visuals.createShareToken(visualId, this.owner, this.env.VAULT_MASTER_KEY ?? "", ttlSeconds));
  }
  revokeVisualShareToken(visualId: string): boolean { return this.domain.runSync(this.visuals.setShareToken(visualId, null)) !== null; }
  async exportBackup(): Promise<Uint8Array> { await this.lifecycle.start(); return exportPortableZip(this.ctx.storage); }
  async importBackup(bytes: Uint8Array) { await this.lifecycle.start(); return ops.importBackupAndSync(this.kikoCtx, bytes); }
  async upsertSkill(input: { name?: string; description?: string; bodyMd: string; files?: Record<string, string> }): Promise<SkillRecord> { await this.lifecycle.start(); return this.domain.runSync(this.skills.upsert(input)); }
  async listSkills(): Promise<SkillRecord[]> { await this.lifecycle.start(); return this.domain.runSync(this.skills.list()); }
  async upsertMcpServer(name: string, url: string, headers: Record<string, string> = {}, authMode: "headers" | "oauth" | "sse" = "headers", policy?: McpToolPolicy) { await this.lifecycle.start(); return this.domain.runPromise(this.mcp.upsertServer(name, url, headers, authMode, policy)); }
  async indexMcpTools(serverName: string, tools: ReadonlyArray<{ name: string; description: string; inputSchemaJson: string; readOnly: boolean }>) { await this.lifecycle.start(); return this.domain.runSync(this.mcp.indexMcpTools(serverName, tools)); }
  async searchMcpTools(query: string, opts?: { serverName?: string; limit?: number }) { await this.lifecycle.start(); return this.domain.runSync(this.mcp.searchMcpTools(query, opts)); }
  async listRoutines() { await this.lifecycle.start(); return this.routines.list(); }
  async upsertRoutine(input: RoutineInput) { await this.lifecycle.start(); return this.routines.upsert(input, this.domain.runSync(this.settingsStore.get()).timezone); }
  async triggerRoutineNow(routineId: string) { await this.lifecycle.start(); return runExecuteRoutine(this.kikoCtx, routineId, false); }
  async upsertWebhook(input: WebhookUpsertInput) { await this.lifecycle.start(); return this.webhooks.upsertHook(input); }
  async listWebhooks() { await this.lifecycle.start(); return this.webhooks.listHooks(); }
  async deleteWebhook(id: string) { await this.lifecycle.start(); return this.webhooks.deleteHook(id); }
  async listWebhookErrors(hookId?: string, limit = 25) { await this.lifecycle.start(); return this.webhooks.listErrors(hookId, limit); }
  async enqueueWebhook(input: { hookId: string; deliveryId: string; token: string; headers: Record<string, string>; rawBody: string; payload: unknown; verifiedAtEdge: boolean; filterPlugin?: string; channelId?: string }) {
    await this.lifecycle.start();
    return ingestWebhook(this.kikoCtx, { ...input, rawBody: new TextEncoder().encode(input.rawBody) }, { mode: "enqueue" });
  }
  async handleWebhook(hookId: string, token: string, payload: unknown, filterPlugin?: string, channelId?: string, opts?: { headers?: Record<string, string>; deliveryId?: string; rawBody?: string }) {
    await this.lifecycle.start();
    const headers = opts?.headers ?? {};
    const rawBody = new TextEncoder().encode(opts?.rawBody ?? JSON.stringify(payload ?? {}));
    const deliveryId = opts?.deliveryId ?? (await extractDeliveryId(headers, rawBody));
    return ingestWebhook(this.kikoCtx, { hookId, deliveryId, token, headers, rawBody, payload, verifiedAtEdge: false, filterPlugin, channelId }, { mode: "inline" });
  }
  async handleEmail(from: string, to: string, subject: string, rawBody: string, messageId?: string | null) { await this.lifecycle.start(); return handleInboundEmail(this.kikoCtx, from, to, subject, rawBody, messageId); }
  async resumePipeline(runId: string, approved = true, note?: string): Promise<PipelineRunRecord> { await this.lifecycle.start(); return resumePipeline(this.kikoCtx, runId, approved, note); }
  async scheduleFollowup(when: FollowupWhenInput, note: string, sessionId = ROOT_SESSION) { return scheduleFollowup(this.scheduler, this.domain.runSync(this.settingsStore.get()).timezone, when, note, sessionId); }
  async listFollowups(sessionId?: string) { return listFollowups(this.scheduler, sessionId); }
  async cancelFollowup(scheduleId: string) { return cancelFollowup(this.scheduler, scheduleId); }
  async oauthRegisterClient(input: { clientName: string; redirectUris: string[] }) { await this.lifecycle.start(); return this.domain.runSync(this.oauth.registerClient(input)); }
  async oauthGetClient(clientId: string) { await this.lifecycle.start(); return this.domain.runSync(this.oauth.getClient(clientId)); }
  async oauthIssueCode(input: { clientId: string; owner: string; redirectUri: string; codeChallenge: string; scope: McpScope; label: string }) { await this.lifecycle.start(); return this.domain.runPromise(this.oauth.issueCode(input)); }
  async oauthExchangeCode(input: { code: string; clientId: string; redirectUri: string; codeVerifier: string }) { await this.lifecycle.start(); return this.domain.runPromise(this.oauth.exchangeCode(input)); }
  async oauthVerifyToken(accessToken: string) { await this.lifecycle.start(); return this.domain.runPromise(this.oauth.verifyToken(accessToken)); }
  async oauthListGrants(owner: string) { await this.lifecycle.start(); return this.domain.runSync(this.oauth.listGrants(owner)); }
  async oauthRevokeGrant(owner: string, idPrefix: string) { await this.lifecycle.start(); return this.domain.runSync(this.oauth.revokeGrant(owner, idPrefix)); }
  async connectMcpOAuth(name: string, url: string, callbackHost: string) { await this.lifecycle.start(); return this.domain.runPromise(this.mcp.connectOAuth(name, url, callbackHost)); }
  async runCodemode(code: string, params: Record<string, unknown> = {}): Promise<DjsRunResult> { await this.lifecycle.start(); this.domain.runSync(this.guards.resetSlice()); return this.djs.runCode(code, params); }
  async writeMemory(batch: Parameters<Memory["Service"]["applyBatch"]>[0]) { await this.lifecycle.start(); return this.domain.runSync(this.memory.applyBatch(batch)); }
  async searchMemory(query: string, limit = 6, channelId?: string) { await this.lifecycle.start(); return this.domain.runPromise(this.memory.searchHybrid(query, limit, channelId)); }
  async listChannelsForMcp() {
    await this.lifecycle.start();
    return this.domain.runSync(this.threads.list()).map((c) => ({ id: c.id, title: c.meta.title ?? c.title, preview: c.preview, unread: c.meta.unread, archived: c.meta.archived, folder: c.meta.folder }));
  }
  async readWorkspaceFile(path: string) { await this.lifecycle.start(); return { path, content: this.workspace.read(path) }; }
  async readWorkspaceEntry(path: string) { await this.lifecycle.start(); return this.workspace.readEntry(path); }
  async renderAutoContext(query: string, channelId?: string) { await this.lifecycle.start(); return this.domain.runSync(this.memory.renderAutoContext(query, channelId)); }
  async listMemoryRevisions(limit = 20) { await this.lifecycle.start(); return this.domain.runSync(this.memory.listCoreRevisions(limit)); }
  async restoreMemoryRevision(revisionId: number) { await this.lifecycle.start(); return this.domain.runSync(this.memory.restoreCoreRevision(revisionId)); }
  async sendChannelMessageForMcp(text: string, channelId?: string) {
    await this.lifecycle.start();
    if (channelId !== undefined && channelId !== "") {
      const targetSession = this.domain.runSync(this.threads.session(channelId));
      if (!targetSession) throw new Error(`unknown_channel:${channelId}`);
      return { ...(await this.chatPrompt(text, targetSession, { threadId: channelId })), channelId };
    }
    return this.chatPrompt(text, ROOT_SESSION);
  }
  async chatPrompt(
    text: string,
    sessionId = ROOT_SESSION,
    opts?: { model?: string; thinkingLevel?: ThinkingLevelOption; threadId?: string | null },
  ) {
    await this.lifecycle.start();
    const liveSessionId = await this.ensureLiveSession(
      sessionId,
      opts?.threadId ?? this.domain.runSync(this.threads.threadOfSession(sessionId)),
    );
    await this.prepareWake(
      { sessionId: liveSessionId, threadId: opts?.threadId ?? null, text, model: opts?.model, thinkingLevel: opts?.thinkingLevel },
      this.stream.viewed(liveSessionId),
    );
    const res = await this.harness.prompt(text, { session: liveSessionId });
    if (res.text) this.domain.runSync(this.guards.noteSpoke(liveSessionId));
    return { status: res.status, text: res.text, reason: res.reason };
  }
}
