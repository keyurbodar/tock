import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { Scheduler } from "agents/schedules";
import { PiHarness, ROOT_SESSION, type PiReceipt } from "agents/harness/pi";
import { MCPClientManager } from "agents/mcp/client";
import { createRegistry, Harness, type ConversationView } from "@earendil-works/pi-durable";
import type { CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import type { RequestTag, ThreadMeta } from "@tock/protocol";
import { DEFAULT_LOCAL_OWNER } from "./auth/auth.js";
import { EmailStore } from "./channels/email.js";
import { summarizeEntries } from "./channels/summary.js";
import { ThreadIds, type ThreadRow } from "./channels/threads.js";
import type { ConversationSqliteStorage } from "./db/conversation-storage.js";
import { ensureSchema } from "./db/schema.js";
import type { DjsRunResult, DjsRuntime } from "./dev/djs.js";
import { handleInboundEmail } from "./do/email-service.js";
import { callOpenUITool as runOpenUITool } from "./do/openui.js";
import { advancePipelineRun, executePipeline, resumePipeline } from "./do/pipeline-runner.js";
import { executeRoutine as runExecuteRoutine } from "./do/routine-runner.js";
import * as ops from "./do/session-ops.js";
import { ingestWebhook, processWebhookDelivery, type WebhookDeliveryPayload } from "./do/webhook-ingress.js";
import { buildOpenUIDeps, buildRoutineDeps, buildRpcDeps, buildTockExtension, createDjsForHost, openPiStorage, type TockHost } from "./do/wiring.js";
import { DeliverableStore } from "./duet/deliverables.js";
import { TaskStore } from "./duet/tasks.js";
import type { Env } from "./env.js";
import { McpHub, type McpToolPolicy } from "./mcp/mcp.js";
import { McpOAuthStore, type McpScope } from "./mcp/oauth-store.js";
import { createProviderEmbedder, UnifiedMemory } from "./memory/memory.js";
import { NoteStore } from "./memory/notes.js";
import { ReportLedger } from "./memory/reports.js";
import { SkillStore } from "./memory/skills.js";
import { exportPortableZip } from "./persistence/export.js";
import { FileStore } from "./persistence/files.js";
import { SettingsStore } from "./persistence/settings.js";
import { SurfaceStore } from "./persistence/surfaces.js";
import { HtmlVisualStore } from "./persistence/visuals.js";
import { WorkspaceStore } from "./persistence/workspace.js";
import { ChatLog } from "./runtime/chatlog.js";
import { ExecutionGuards } from "./runtime/guards.js";
import { buildModels, chatModelSpec, installDemoModels, OPENCODE_PROVIDER, parseModelSpec } from "./runtime/models.js";
import { classifyProviderFailure } from "./runtime/resilience.js";
import { StepLog } from "./runtime/steps.js";
import { SubagentPool } from "./runtime/subagents.js";
import { PipelineStore, type PipelineRunRecord } from "./scheduling/pipelines.js";
import { PushNotifier } from "./scheduling/push.js";
import { RoutineStore, type FollowupWhenInput, type RoutineInput } from "./scheduling/routines.js";
import { Vault } from "./secrets/vault.js";
import { dispatchRpcRequest, publicPayload, type WakeSessionOptions } from "./transport/rpc.js";
import { RunStateStore, type PendingAskRecord } from "./transport/run-state.js";
import { SessionStreamHub } from "./transport/stream.js";
import type { FileMeta, NotificationUrgency, OwnerSettings, SkillRecord, ThinkingLevelOption } from "./types.js";
import { WebhookStore, type WebhookUpsertInput } from "./webhooks/store.js";
import { extractDeliveryId } from "./webhooks/verify.js";
import { dispatchWebSocketMessage, OWNER_WS_TAG, readAttachment, writeAttachment } from "./ws/rpc.js";

const MCP_IDLE_GRACE_MS = 60_000;
const CONSOLIDATE_EVERY_MESSAGES = 10;

export const DEFAULT_OWNER = DEFAULT_LOCAL_OWNER;

export class TockDO extends DurableObject<Env> {
  private readonly settingsStore: SettingsStore;
  private readonly vault: Vault;
  private readonly memory: UnifiedMemory;
  private readonly guards: ExecutionGuards;
  private readonly mcp: McpHub;
  private readonly oauth: McpOAuthStore;
  private readonly subagents: SubagentPool;
  private readonly files: FileStore;
  private readonly skills: SkillStore;
  private readonly workspace: WorkspaceStore;
  private readonly pipelines: PipelineStore;
  private readonly reports: ReportLedger;
  private readonly surfaces: SurfaceStore;
  private readonly visuals: HtmlVisualStore;
  private readonly emails: EmailStore;
  private readonly webhooks: WebhookStore;
  private readonly tasks: TaskStore;
  private readonly deliverables: DeliverableStore;
  private readonly djs: DjsRuntime;
  private readonly routines: RoutineStore;
  private readonly push: PushNotifier;
  private readonly notes: NoteStore;
  private readonly models: MutableModels;
  private demoModels: Promise<void> | undefined;
  private readonly credentials: CredentialStore;
  private readonly chatLog: ChatLog;
  private readonly threads: ThreadIds;
  private readonly steps: StepLog;
  private readonly stream: SessionStreamHub;
  private readonly runState: RunStateStore;
  private readonly syncedModels = new Map<string, string>();
  private readonly lastOperationId = new Map<string, string>();
  private owner: string;
  private readonly runningSessions = new Set<string>();
  private readonly queuedSessions = new Set<string>();
  private readonly backgroundSessions = new Set<string>();
  private readonly naming = new Set<string>();
  private mcpIdleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly warned = new Set<string>();
  private piStorage: ConversationSqliteStorage | null = null;
  private readonly modelsReadyNow = (): Promise<void> =>
    (this.demoModels ??= installDemoModels(this.models, this.env));

  readonly mcpManager = new MCPClientManager("tock", "0.1.0");

  readonly scheduler = new Scheduler({
    callbacks: {
      runRoutine: async (p: { routineId: string }) => { await this.executeRoutine(p.routineId, false); },
      retryRoutine: async (p: { routineId: string }) => { await this.executeRoutine(p.routineId, true); },
      runPipeline: async (p: { pipelineId: string; input?: string }) => { await this.executePipeline(p.pipelineId, p.input ?? ""); },
      advancePipeline: async (p: { runId: string }) => { await this.advancePipelineRun(p.runId); },
      sweepStuck: async () => { await this.sweepStuck(); },
      sweepAnswered: async () => { await this.sweepStuck(); },
      runFollowup: async (p: { sessionId: string; note: string }) => { await this.executeFollowup(p.sessionId, p.note); },
      consolidateMemory: async (p: { sessionId: string }) => { await ops.consolidateSessionMemory(this.opsDeps(), p.sessionId); },
      processWebhook: async (payload: WebhookDeliveryPayload) => {
        try {
          await processWebhookDelivery(this.webhookDeps(), payload);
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
      this.piStorage = openPiStorage(doStorage, this.threads);
      return this.piStorage;
    },
    harness: async ({ storage, context, onWake }) => {
      const registry = createRegistry();
      registry.install(buildTockExtension(this.host()));
      await this.modelsReadyNow();
      return Harness.open(storage, { models: this.models, registry, onWake, settings: { compaction: { enabled: true } } }, context);
    },
  });

  readonly lifecycle = Lifecycle.install(this).use(this.scheduler).use(this.harness).use(this.mcpManager);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"_tag":"Ping"}', '{"_tag":"Pong"}'));
    this.owner = env.EMAIL_OWNER?.trim() || DEFAULT_LOCAL_OWNER;
    ensureSchema(ctx.storage.sql, env.DEFAULT_TIMEZONE ?? "UTC");
    this.threads = new ThreadIds(ctx.storage.sql);
    this.steps = new StepLog(ctx.storage.sql);
    this.threads.thread(ROOT_SESSION);
    this.settingsStore = new SettingsStore(ctx.storage.sql);
    this.vault = new Vault(ctx.storage.sql, env.VAULT_MASTER_KEY ?? "");
    const built = buildModels(this.vault);
    this.models = built.models;
    this.credentials = built.credentials;
    this.memory = new UnifiedMemory(ctx.storage, createProviderEmbedder(this.credentials, env));
    this.guards = new ExecutionGuards();
    this.chatLog = new ChatLog(ctx.storage.sql);
    this.stream = new SessionStreamHub({
      ctx, harness: this.harness, threads: this.threads, chatLog: this.chatLog, steps: this.steps,
      guards: this.guards, runningSessions: this.runningSessions, queuedSessions: this.queuedSessions,
      onRunView: (sid, view) => this.announceRun(sid, view),
      onPlaced: (sid, opId) => this.lastOperationId.set(sid, opId),
      publicPayload: (p) => publicPayload(this.threads, p),
      warn: (k, m, c) => this.warn(k, m, c),
    });
    this.runState = new RunStateStore({
      sql: ctx.storage.sql, scheduler: this.scheduler, harness: this.harness,
      announce: (ev, p) => this.stream.announce(ev, p),
      notifyOwner: (t, b, u, sid) => ops.notifyOwner(this.opsDeps(), t, b, u, sid),
      endRun: (sid) => this.endRun(sid),
      queuedSends: (sid) => this.stream.queuedSends(sid),
      announceQueue: (sid) => this.stream.announceQueue(sid),
      warn: (k, m, c) => this.warn(k, m, c),
    });
    this.mcp = new McpHub(ctx.storage, this.vault, this.guards, this.mcpManager, (ev) => this.stream.announce("mcp.failure", ev));
    this.oauth = new McpOAuthStore(ctx.storage.sql);
    this.subagents = new SubagentPool(ctx.storage.sql, this.settingsStore, (ev) => this.stream.announce("subagent.status", ev));
    this.files = new FileStore(ctx.storage.sql, env.FILES);
    this.skills = new SkillStore(ctx.storage.sql, this.guards);
    this.workspace = new WorkspaceStore(ctx.storage.sql);
    this.routines = new RoutineStore(ctx.storage.sql, this.scheduler);
    this.pipelines = new PipelineStore(ctx.storage.sql, this.scheduler);
    this.reports = new ReportLedger(ctx.storage.sql);
    this.surfaces = new SurfaceStore(ctx.storage.sql);
    this.visuals = new HtmlVisualStore(ctx.storage.sql);
    this.emails = new EmailStore(ctx.storage.sql);
    this.webhooks = new WebhookStore(ctx.storage.sql);
    this.tasks = new TaskStore(ctx.storage.sql);
    this.deliverables = new DeliverableStore(ctx.storage.sql);
    this.notes = new NoteStore(ctx.storage.sql);
    this.push = new PushNotifier(ctx.storage.sql, this.guards, {
      publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT,
    });
    this.djs = createDjsForHost(ctx.storage.sql, {
      vault: this.vault, memory: this.memory, guards: this.guards, files: this.files,
      workspace: this.workspace, reports: this.reports, deliverables: this.deliverables,
      stream: this.stream, opsDeps: () => this.opsDeps(),
      scheduleFollowup: (w, n, s) => this.scheduleFollowup(w, n, s), mcp: this.mcp, settingsStore: this.settingsStore,
    });
  }

  async onStart(): Promise<void> {
    await this.seedCredentials();
    this.ctx.waitUntil(Promise.allSettled([this.mcp.dropOrphanServers(), this.routines.syncBuiltins(this.settingsStore.get())]));
  }

  private async seedCredentials(): Promise<void> {
    const key = this.env.OPENCODE_API_KEY?.trim();
    if (!key) return;
    if (this.vault.listMeta().some((m) => m.name === `llm:${OPENCODE_PROVIDER}`)) return;
    if (await this.credentials.read(OPENCODE_PROVIDER)) return;
    await this.credentials.modify(OPENCODE_PROVIDER, async () => ({ type: "api_key", key }));
  }

  override async fetch(request: Request): Promise<Response> {
    await this.lifecycle.start();
    return this.onRequest(request);
  }

  async onRequest(request: Request): Promise<Response> {
    this.guards.resetSlice();
    if (this.mcp.isOAuthCallback(request)) return this.mcp.handleOAuthCallback(request);
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const owner = request.headers.get("x-tock-owner") ?? this.owner;
      this.owner = owner;
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server, [OWNER_WS_TAG]);
      writeAttachment(server, { owner, chatSubs: [], appSubIds: [] });
      this.ctx.waitUntil(Promise.allSettled([this.vault.resolve(`llm:${OPENCODE_PROVIDER}`).catch(() => undefined), this.mcp.prewarmEnabled()]));
      return new Response(null, { status: 101, webSocket: client });
    }
    return Response.json({ ok: true, service: "tock" });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.lifecycle.start();
    this.guards.resetSlice();
    const attachment = readAttachment(ws);
    if (attachment.owner) this.owner = attachment.owner;
    await dispatchWebSocketMessage(ws, message, {
      request: (tag, payload) => this.request(tag, payload),
      subscribeChat: (s, id, p) => this.stream.subscribeChat(s, id, p),
      subscribeEvents: (s, id) => this.stream.subscribeEvents(s, id),
      unsubscribe: (s, id) => this.stream.unsubscribeSocket(s, id),
    });
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    if (ws.readyState === 1 || ws.readyState === 2) {
      try { ws.close(code, reason); } catch (cause) { this.warn("ws:close", "webSocketClose failed", cause); }
    }
  }

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    this.warn("ws:error", "webSocketError triggered", error);
    if (ws.readyState === 1 || ws.readyState === 2) {
      try { ws.close(1011); } catch (cause) { this.warn("ws:error-close", "webSocketError close failed", cause); }
    }
  }

  private async prepareWake(opts: WakeSessionOptions, watch = true): Promise<void> {
    this.cancelMcpIdleDisconnect();
    if (opts.background) this.backgroundSessions.add(opts.sessionId);
    else this.backgroundSessions.delete(opts.sessionId);
    this.runState.writeRunContext(opts.sessionId, opts.runContextQuery ?? opts.text, opts.visualContext ?? "");
    if (opts.model || opts.thinkingLevel) {
      await this.configureSession(opts.sessionId, { model: opts.model, thinkingLevel: opts.thinkingLevel });
    } else if (opts.useBackgroundModel) {
      const cfg = this.settingsStore.get();
      const bg = parseModelSpec(chatModelSpec(this.env, cfg.backgroundModel || this.env.BACKGROUND_MODEL || cfg.model));
      if (bg) await this.harness.session(opts.sessionId).setModel(bg);
      else await ops.syncSessionModel(this.opsDeps(), opts.sessionId);
    } else if (!opts.skipModelSync) {
      await ops.syncSessionModel(this.opsDeps(), opts.sessionId);
    }
    if (watch) await this.stream.ensureSessionWatch(opts.sessionId);
    this.guards.startTurn(opts.sessionId);
  }

  private async wakeSession(opts: WakeSessionOptions): Promise<PiReceipt> {
    await this.prepareWake(opts, true);
    const receipt = await this.harness.submit(opts.text, {
      session: opts.sessionId,
      ...(opts.operationId ? { operationId: opts.operationId } : {}),
      ...(opts.onAbort ? { onAbort: opts.onAbort } : {}),
      ...(opts.entry ? { entry: opts.entry } : {}),
    });
    this.lastOperationId.set(opts.sessionId, String(receipt.operationId));
    return receipt;
  }

  private announceRun(sessionId: string, view: ConversationView): void {
    const docs = view.docs as Record<string, unknown> | undefined;
    const live = docs?.["pi.live"] as { run?: unknown; runFailure?: { reason: string; detail?: string } } | undefined;
    if (!docs || !("pi.live" in docs)) return;
    const busy = live?.run !== undefined;
    if (this.runningSessions.has(sessionId) === busy) return;
    if (busy) {
      this.cancelMcpIdleDisconnect();
      this.runningSessions.add(sessionId);
      this.guards.startTurn(sessionId);
    } else {
      this.runningSessions.delete(sessionId);
      this.stream.flushStreaming(this.threads.thread(sessionId));
    }
    const fail = !busy && live?.runFailure ? classifyProviderFailure(live.runFailure.detail ?? live.runFailure.reason) : undefined;
    this.stream.announce("session.status", {
      sessionId, busy, failure: busy ? undefined : live?.runFailure,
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
    const threadId = this.threads.thread(sessionId);
    const reply = entries.flatMap((e) => e.model ?? []).findLast((m) => m.role === "assistant");
    if (reply) this.guards.noteSpoke(sessionId);
    const at = failure?.reason === "aborted" ? 0 : typeof reply?.timestamp === "number" ? reply.timestamp : Date.now();
    const meta = this.threads.replied(threadId, at, summary);
    if (meta) this.broadcastMeta(threadId, meta);
    this.routines.settleByOperationOrSession(
      this.lastOperationId.get(sessionId),
      sessionId,
      failure ? { status: "failed", error: failure.detail ?? failure.reason } : { status: "done", summary: summary.preview || null },
    );
    if (!this.runningSessions.has(sessionId) && !this.queuedSessions.has(sessionId)) {
      await this.stream.stopSessionWatch(sessionId);
      this.scheduleMcpIdleDisconnect();
    }
    if (failure?.reason !== "aborted" && !this.stream.viewed(sessionId) && this.stream.watchers() === 0 && !this.backgroundSessions.has(sessionId)) {
      this.ctx.waitUntil(
        ops.notifyOwner(
          this.opsDeps(), meta?.title || summary.title || "Tock",
          failure ? (failure.detail ?? failure.reason) : summary.preview || "Finished",
          failure ? "urgent" : "normal", sessionId,
        ).catch((c) => this.warn(`notify:${sessionId}`, "notifyOwner failed", c)),
      );
    }
    if (summary.messageCount > 0 && summary.messageCount % CONSOLIDATE_EVERY_MESSAGES === 0) {
      this.ctx.waitUntil(
        ops.consolidateSessionMemory(this.opsDeps(), sessionId, entries).catch((c) => this.warn(`consolidate:${sessionId}`, "consolidateSessionMemory failed", c)),
      );
    }
  }

  private cancelMcpIdleDisconnect(): void {
    if (this.mcpIdleTimer !== undefined) { clearTimeout(this.mcpIdleTimer); this.mcpIdleTimer = undefined; }
  }

  private scheduleMcpIdleDisconnect(): void {
    if (this.runningSessions.size > 0 || Object.keys(this.mcpManager.mcpConnections).length === 0) return;
    this.cancelMcpIdleDisconnect();
    this.mcpIdleTimer = setTimeout(() => {
      this.mcpIdleTimer = undefined;
      if (this.runningSessions.size === 0) {
        void this.mcpManager.closeAllConnections().catch((c) => this.warn("mcp:idle-close", "closeAllConnections failed", c));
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

  private sweepStuck(): Promise<void> { return this.runState.sweepStuck(); }
  private nameThread(sid: string, text: string, pref?: string) { return ops.nameThread(this.opsDeps(), sid, text, pref); }
  private async searchHistory(q: string, ch?: string, limit = 10) { await this.lifecycle.start(); return ops.searchHistory(this.opsDeps(), q, ch, limit); }

  private async busySessions(): Promise<ReadonlySet<string>> {
    const sessions = await this.harness.sessions.list().catch((c) => { this.warn("session.list", "pi sessions could not be listed", c); return []; });
    for (const s of sessions) {
      const sid = String(s.id);
      this.threads.thread(sid);
      if (s.busy) void this.stream.ensureSessionWatch(sid).catch((e) => this.warn(`ensureSessionWatch:${sid}`, `session watch failed for ${sid}`, e));
    }
    return new Set(sessions.filter((s) => s.busy).map((s) => String(s.id)));
  }

  private listed(rows: readonly ThreadRow[], busy: ReadonlySet<string>, asks?: ReadonlyMap<string, PendingAskRecord>) {
    const pending = asks ?? this.runState.listPendingAsks();
    return rows.map(({ session, ...row }) => ({
      ...row, busy: busy.has(session),
      needs: pending.get(session)?.ask.question ?? null,
      needsKind: pending.get(session)?.ask.kind ?? null,
    }));
  }

  private async listSessionSummaries() {
    const busy = await this.busySessions();
    const unsummarized = this.threads.unsummarized();
    if (unsummarized.length > 0) {
      await Promise.all(unsummarized.slice(0, 3).map(({ id, session }) => this.backfillSummary(id, session)));
      if (unsummarized.length > 3) {
        this.ctx.waitUntil(Promise.allSettled(unsummarized.slice(3).map(({ id, session }) => this.backfillSummary(id, session))));
      }
    }
    const asks = this.runState.listPendingAsks();
    const settled = this.threads.autoSettle(Date.now(), (s) => busy.has(s) || asks.has(s) || this.queuedSessions.has(s));
    if (settled.length) {
      this.stream.announce("threads.settled", { settled: settled.map(({ threadId, meta }) => ({ threadId, settledAt: meta.settledAt })) });
    }
    const cut = this.threads.settledCut();
    const rows = this.threads.list().filter((r) => !cut || !r.meta.archived || (r.meta.settledAt ?? 0) >= cut.before);
    return { threads: this.listed(rows, busy, asks), olderSettled: cut };
  }

  private async backfillSummary(threadId: string, session: string): Promise<void> {
    try {
      this.threads.summarize(threadId, summarizeEntries(await this.harness.session(session).messages()));
    } catch (cause) {
      this.warn(`session.list:${threadId}`, `pi session ${session} could not be read for ${threadId}`, cause);
      this.threads.markSummaryAttempted(threadId, Date.now());
    }
  }

  private warn(key: string, message: string, cause: unknown): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(`${message}:`, cause instanceof Error ? cause.message : cause);
  }

  private async executeFollowup(sessionId: string, note: string): Promise<void> {
    this.guards.resetSlice();
    await this.wakeSession({ sessionId, text: `[scheduled-followup] ${note}`, runContextQuery: note, background: true, entry: { kind: "tock.followup", data: { note } } });
  }

  private opsDeps(): ops.SessionOpsDeps {
    return {
      ctx: this.ctx, env: this.env, harness: this.harness, threads: this.threads, settingsStore: this.settingsStore,
      vault: this.vault, memory: this.memory, mcp: this.mcp, files: this.files, skills: this.skills,
      routines: this.routines, push: this.push, notes: this.notes, models: this.models, credentials: this.credentials,
      stream: this.stream, scheduler: this.scheduler, syncedModels: this.syncedModels, naming: this.naming,
      modelsReadyNow: this.modelsReadyNow, getPiStorage: () => this.piStorage,
      broadcastMeta: (tid, meta) => this.broadcastMeta(tid, meta),
      wakeSession: (o) => this.wakeSession(o), warn: (k, m, c) => this.warn(k, m, c),
    };
  }

  private webhookDeps() {
    return { webhooks: this.webhooks, vault: this.vault, djs: this.djs, threads: this.threads, scheduler: this.scheduler, wakeSession: (o: WakeSessionOptions) => this.wakeSession(o) };
  }

  private emailDeps() {
    return { env: this.env, threads: this.threads, emails: this.emails, files: this.files, syncSessionModel: (sid: string) => ops.syncSessionModel(this.opsDeps(), sid), wakeSession: (o: WakeSessionOptions) => this.wakeSession(o) };
  }

  private pipelineDeps() {
    return { pipelines: this.pipelines, threads: this.threads, notifyOwner: (t: string, b: string, u?: NotificationUrgency, sid?: string) => ops.notifyOwner(this.opsDeps(), t, b, u, sid), chatPrompt: (t: string, sid: string) => this.chatPrompt(t, sid) };
  }

  private host(): TockHost {
    return {
      ctx: this.ctx, env: this.env, memory: this.memory, vault: this.vault, guards: this.guards, mcp: this.mcp,
      subagents: this.subagents, settingsStore: this.settingsStore, routines: this.routines, files: this.files,
      skills: this.skills, workspace: this.workspace, surfaces: this.surfaces, visuals: this.visuals, tasks: this.tasks,
      deliverables: this.deliverables, reports: this.reports, pipelines: this.pipelines, emails: this.emails,
      webhooks: this.webhooks, push: this.push, notes: this.notes, djs: this.djs, threads: this.threads,
      stream: this.stream, runState: this.runState, runningSessions: this.runningSessions,
      backgroundSessions: this.backgroundSessions, getOwner: () => this.owner,
      startLifecycle: () => this.lifecycle.start(), opsDeps: () => this.opsDeps(), emailDeps: () => this.emailDeps(),
      broadcastMeta: (t, m) => this.broadcastMeta(t, m), configureSession: (s, o) => this.configureSession(s, o),
      wakeSession: (o) => this.wakeSession(o), endRun: (s) => this.endRun(s),
      listSessions: () => this.listSessions(), listSessionSummaries: () => this.listSessionSummaries(),
      busySessions: () => this.busySessions(), listed: (r, b, a) => this.listed(r, b, a),
      updateSettings: (p) => this.updateSettings(p), listAvailableModels: (p) => this.listAvailableModels(p),
      refreshModels: (p) => this.refreshModels(p), executePipeline: (id, t) => this.executePipeline(id, t),
      resumePipeline: (id, ok, n) => this.resumePipeline(id, ok, n),
      createVisualShareToken: (id, ttl) => this.createVisualShareToken(id, ttl),
      revokeVisualShareToken: (id) => this.revokeVisualShareToken(id),
      syncProactiveRoutines: () => this.syncProactiveRoutines(), flushQueuedNotifications: () => this.flushQueuedNotifications(),
      scheduleFollowup: (w, n, s) => this.scheduleFollowup(w, n, s), listFollowups: (s) => this.listFollowups(s),
      cancelFollowup: (id) => this.cancelFollowup(id), listWebhooks: () => this.listWebhooks(),
      upsertWebhook: (i) => this.upsertWebhook(i), deleteWebhook: (id) => this.deleteWebhook(id),
      listWebhookErrors: (id, l) => this.listWebhookErrors(id, l), warn: (k, m, c) => this.warn(k, m, c),
    };
  }

  private executeRoutine(routineId: string, isRetry = false) { return runExecuteRoutine(buildRoutineDeps(this.host(), this.scheduler), routineId, isRetry); }
  private executePipeline(pipelineId: string, inputText: string): Promise<PipelineRunRecord> { return executePipeline(this.pipelineDeps(), pipelineId, inputText); }
  private advancePipelineRun(runId: string): Promise<PipelineRunRecord> { return advancePipelineRun(this.pipelineDeps(), runId); }

  // --- Public DO RPC surface ---

  async request(tag: RequestTag, body: Record<string, unknown>): Promise<unknown> { return dispatchRpcRequest(buildRpcDeps(this.host(), this.harness), tag, body); }
  async answerAsk(sessionId: string, answer: string) { return this.runState.answerAsk(sessionId, answer); }
  async listSessions() { await this.lifecycle.start(); return this.listSessionSummaries(); }
  async listAvailableModels(provider?: string) { return ops.listAvailableModels(this.opsDeps(), provider); }
  async refreshModels(providers?: readonly string[]) {
    await this.lifecycle.start();
    const res = await this.models.refresh({ providers: providers ? [...providers] : undefined, force: true });
    return { refreshed: !res.aborted, errorCount: res.errors.size };
  }
  async listProviders() {
    await this.lifecycle.start();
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
    return ops.configureSession(this.opsDeps(), sessionId, opts);
  }
  async getHealth() {
    await this.lifecycle.start();
    return {
      ok: true as const, settings: this.settingsStore.get(), activeSubagents: this.subagents.runningCount,
      mcpServers: this.mcp.listServers().length, skills: this.skills.list().length,
      files: this.files.list().length, pushPublicKey: this.env.VAPID_PUBLIC_KEY ?? null,
    };
  }
  async updateSettings(patch: Partial<Omit<OwnerSettings, "updatedAt">>): Promise<OwnerSettings> {
    await this.lifecycle.start();
    return ops.updateSettings(this.opsDeps(), patch);
  }
  async syncProactiveRoutines() { await this.lifecycle.start(); return this.routines.syncBuiltins(this.settingsStore.get()); }
  async notifyOwnerNow(title: string, body: string, urgency: NotificationUrgency = "normal") { await this.lifecycle.start(); return ops.notifyOwner(this.opsDeps(), title, body, urgency); }
  async listQueuedNotifications() { await this.lifecycle.start(); return this.push.listQueued(); }
  async flushQueuedNotifications() { await this.lifecycle.start(); return ops.flushQueuedNotifications(this.opsDeps()); }
  async setSecret(name: string, value: string, description = "", scopes = "", origin = "") {
    await this.lifecycle.start();
    await this.vault.set(name, value, description, scopes, origin);
    await this.mcp.invalidateSecret(name);
    return { saved: true as const };
  }
  async listSecrets() { await this.lifecycle.start(); return this.vault.listMeta(); }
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
  async registerR2File(input: { id: string; name: string; mime: string; size: number; r2Key: string; sessionId?: string | null }) { await this.lifecycle.start(); return ops.registerR2File(this.opsDeps(), input); }
  async listFiles(sessionId?: string) { await this.lifecycle.start(); return this.files.list(sessionId); }
  async searchFiles(query: string, limit = 10) { await this.lifecycle.start(); return this.files.search(query, limit); }
  async readExtractedFile(id: string) { await this.lifecycle.start(); return this.files.readExtracted(id); }
  renderHtmlVisual(visualId: string, origin?: string) { return this.visuals.renderDocument(visualId, origin); }
  renderSharedHtmlVisual(visualId: string, nonce: string, origin?: string) { return this.visuals.renderDocument(visualId, origin, nonce); }
  async createVisualShareToken(visualId: string, ttlSeconds?: number) {
    await this.lifecycle.start();
    return ops.createVisualShareToken(this.visuals, this.owner, this.env.VAULT_MASTER_KEY ?? "", visualId, ttlSeconds);
  }
  revokeVisualShareToken(visualId: string): boolean { return this.visuals.setShareToken(visualId, null) !== null; }
  async callOpenUITool(toolName: string, args: Record<string, unknown> = {}, readOnly = false) { await this.lifecycle.start(); return runOpenUITool(buildOpenUIDeps(this.host()), toolName, args, readOnly); }
  async exportBackup(): Promise<Uint8Array> { await this.lifecycle.start(); return exportPortableZip(this.ctx.storage); }
  async importBackup(bytes: Uint8Array) { await this.lifecycle.start(); return ops.importBackupAndSync(this.opsDeps(), bytes); }
  async upsertSkill(input: { name?: string; description?: string; bodyMd: string; files?: Record<string, string> }): Promise<SkillRecord> { await this.lifecycle.start(); return this.skills.upsert(input); }
  async listSkills(): Promise<SkillRecord[]> { await this.lifecycle.start(); return this.skills.list(); }
  async upsertMcpServer(name: string, url: string, headers: Record<string, string> = {}, authMode: "headers" | "oauth" | "sse" = "headers", policy?: McpToolPolicy) { await this.lifecycle.start(); return this.mcp.upsertServer(name, url, headers, authMode, policy); }
  async indexMcpTools(serverName: string, tools: ReadonlyArray<{ name: string; description: string; inputSchemaJson: string; readOnly: boolean }>) { await this.lifecycle.start(); return ops.indexMcpTools(this.mcp, serverName, tools); }
  async searchMcpTools(query: string, opts?: { serverName?: string; limit?: number }) { await this.lifecycle.start(); return ops.searchMcpTools(this.mcp, query, opts); }
  async listRoutines() { await this.lifecycle.start(); return this.routines.list(); }
  async upsertRoutine(input: RoutineInput) { await this.lifecycle.start(); return this.routines.upsert(input, this.settingsStore.get().timezone); }
  async triggerRoutineNow(routineId: string) { await this.lifecycle.start(); return this.executeRoutine(routineId); }
  async upsertWebhook(input: WebhookUpsertInput) { await this.lifecycle.start(); return this.webhooks.upsertHook(input); }
  async listWebhooks() { await this.lifecycle.start(); return this.webhooks.listHooks(); }
  async deleteWebhook(id: string) { await this.lifecycle.start(); return this.webhooks.deleteHook(id); }
  async listWebhookErrors(hookId?: string, limit = 25) { await this.lifecycle.start(); return this.webhooks.listErrors(hookId, limit); }
  async enqueueWebhook(input: { hookId: string; deliveryId: string; token: string; headers: Record<string, string>; rawBody: string; payload: unknown; verifiedAtEdge: boolean; filterPlugin?: string; channelId?: string }) {
    await this.lifecycle.start();
    return ingestWebhook(this.webhookDeps(), { ...input, rawBody: new TextEncoder().encode(input.rawBody) }, { mode: "enqueue" });
  }
  async handleWebhook(hookId: string, token: string, payload: unknown, filterPlugin?: string, channelId?: string, opts?: { headers?: Record<string, string>; deliveryId?: string; rawBody?: string }) {
    await this.lifecycle.start();
    const headers = opts?.headers ?? {};
    const rawBody = new TextEncoder().encode(opts?.rawBody ?? JSON.stringify(payload ?? {}));
    const deliveryId = opts?.deliveryId ?? (await extractDeliveryId(headers, rawBody));
    return ingestWebhook(this.webhookDeps(), { hookId, deliveryId, token, headers, rawBody, payload, verifiedAtEdge: false, filterPlugin, channelId }, { mode: "inline" });
  }
  async handleEmail(from: string, to: string, subject: string, rawBody: string, messageId?: string | null) { await this.lifecycle.start(); return handleInboundEmail(this.emailDeps(), from, to, subject, rawBody, messageId); }
  async resumePipeline(runId: string, approved = true, note?: string) { await this.lifecycle.start(); return resumePipeline(this.pipelineDeps(), runId, approved, note); }
  async scheduleFollowup(when: FollowupWhenInput, note: string, sessionId = ROOT_SESSION) { return ops.scheduleFollowup(this.opsDeps(), when, note, sessionId); }
  async listFollowups(sessionId?: string) { return ops.listFollowups(this.opsDeps(), sessionId); }
  async cancelFollowup(scheduleId: string) { return ops.cancelFollowup(this.opsDeps(), scheduleId); }
  async oauthRegisterClient(input: { clientName: string; redirectUris: string[] }) { await this.lifecycle.start(); return this.oauth.registerClient(input); }
  async oauthGetClient(clientId: string) { await this.lifecycle.start(); return this.oauth.getClient(clientId); }
  async oauthIssueCode(input: { clientId: string; owner: string; redirectUri: string; codeChallenge: string; scope: McpScope; label: string }) { await this.lifecycle.start(); return this.oauth.issueCode(input); }
  async oauthExchangeCode(input: { code: string; clientId: string; redirectUri: string; codeVerifier: string }) { await this.lifecycle.start(); return this.oauth.exchangeCode(input); }
  async oauthVerifyToken(accessToken: string) { await this.lifecycle.start(); return this.oauth.verifyToken(accessToken); }
  async oauthListGrants(owner: string) { await this.lifecycle.start(); return this.oauth.listGrants(owner); }
  async oauthRevokeGrant(owner: string, idPrefix: string) { await this.lifecycle.start(); return this.oauth.revokeGrant(owner, idPrefix); }
  async connectMcpOAuth(name: string, url: string, callbackHost: string) { await this.lifecycle.start(); return this.mcp.connectOAuth(name, url, callbackHost); }
  async runCodemode(code: string, params: Record<string, unknown> = {}): Promise<DjsRunResult> { await this.lifecycle.start(); this.guards.resetSlice(); return this.djs.runCode(code, params); }
  async writeMemory(batch: Parameters<UnifiedMemory["applyBatch"]>[0]) { await this.lifecycle.start(); return this.memory.applyBatch(batch); }
  async searchMemory(query: string, limit = 6, channelId?: string) { await this.lifecycle.start(); return this.memory.searchHybrid(query, limit, channelId); }
  async listChannelsForMcp() {
    await this.lifecycle.start();
    return this.threads.list().map((c) => ({ id: c.id, title: c.meta.title ?? c.title, preview: c.preview, unread: c.meta.unread, archived: c.meta.archived, folder: c.meta.folder }));
  }
  async readWorkspaceFile(path: string) { await this.lifecycle.start(); return { path, content: this.workspace.read(path) }; }
  async renderAutoContext(query: string, channelId?: string) { await this.lifecycle.start(); return this.memory.renderAutoContext(query, channelId); }
  async listMemoryRevisions(limit = 20) { await this.lifecycle.start(); return this.memory.listCoreRevisions(limit); }
  async restoreMemoryRevision(revisionId: number) { await this.lifecycle.start(); return this.memory.restoreCoreRevision(revisionId); }
  async sendChannelMessageForMcp(text: string, channelId?: string) {
    await this.lifecycle.start();
    if (channelId !== undefined && channelId !== "") {
      const targetSession = this.threads.session(channelId);
      if (!targetSession) throw new Error(`unknown_channel:${channelId}`);
      return { ...(await this.chatPrompt(text, targetSession)), channelId };
    }
    return this.chatPrompt(text, ROOT_SESSION);
  }
  async chatPrompt(text: string, sessionId = ROOT_SESSION, opts?: { model?: string; thinkingLevel?: ThinkingLevelOption }) {
    await this.lifecycle.start();
    await this.prepareWake({ sessionId, text, model: opts?.model, thinkingLevel: opts?.thinkingLevel }, this.stream.viewed(sessionId));
    const res = await this.harness.prompt(text, { session: sessionId });
    if (res.text) this.guards.noteSpoke(sessionId);
    return { status: res.status, text: res.text, reason: res.reason };
  }
}
