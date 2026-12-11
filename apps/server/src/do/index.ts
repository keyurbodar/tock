import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { Scheduler } from "agents/schedules";
import { PiHarness, ROOT_SESSION } from "agents/harness/pi";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { createCloudflarePhotonImages } from "@earendil-works/pi-durable/images/cloudflare";
import { createFitImagesExtension } from "@earendil-works/pi-durable/images/fit";
import type { CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import type { RequestTag } from "@kiko/protocol";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Pipelines from "../automation/Pipelines.js";
import * as Push from "../automation/Push.js";
import * as Followups from "../automation/Followups.js";
import { HEARTBEAT_TRIAGE_SESSION, type RoutineInput } from "../automation/routine-records.js";
import * as Routines from "../automation/Routines.js";
import type { FollowupWhenInput } from "../automation/schedule.js";
import type { WebhookDeliveryPayload } from "../platform/DoTasks.js";
import * as Webhooks from "../automation/Webhooks.js";
import { Email } from "../channels/Email.js";
import { Threads } from "../channels/Threads.js";
import type { Env } from "../env.js";
import { Backup } from "../files/Backup.js";
import { Files } from "../files/Files.js";
import { Workspace } from "../files/Workspace.js";
import { Guards } from "../runtime/Guards.js";
import { Catalog } from "../mcp/Catalog.js";
import { Mcp } from "../mcp/Mcp.js";
import { type McpToolPolicy } from "../mcp/policy.js";
import { McpOAuth, type McpScope } from "../mcp/McpOAuth.js";
import { Plugins } from "../mcp/Plugins.js";
import { Notes } from "../memory/Notes.js";
import { Reports } from "../memory/Reports.js";
import { Skills } from "../memory/Skills.js";
import { Memory } from "../memory/Memory.js";
import { Djs, type DjsRunResult } from "../runtime/Djs.js";
import { OPENCODE_PROVIDER } from "../runtime/model-spec.js";
import { Models } from "../runtime/Models.js";
import { Subagents } from "../runtime/Subagents.js";
import { DEFAULT_LOCAL_OWNER } from "../security/access.js";
import { Vault } from "../storage/Vault.js";
import { extractDeliveryId } from "../security/webhook-auth.js";
import { Conversations } from "../channels/Conversations.js";
import { Deliverables } from "../storage/Deliverables.js";
import { Settings } from "../storage/Settings.js";
import { McpClientCapability } from "../platform/DoMcpClient.js";
import { Surfaces } from "../storage/Surfaces.js";
import { Tasks } from "../storage/Tasks.js";
import { Visuals } from "../storage/Visuals.js";
import type {
  FileMeta,
  NotificationUrgency,
  OwnerSettings,
  SkillRecord,
  ThinkingLevelOption,
} from "../types.js";
import { createWebFetchExtension } from "../runtime/tools/webfetch.js";
import { buildKikoExtension, type KikoContext } from "./context.js";
import { makeDoRpc, type DoRpc } from "./rpc-server.js";
import { RunState } from "./RunState.js";
import { requestedModel, SessionOps } from "./SessionOps.js";
import { heartbeatSessionId } from "./session-meta.js";
import { SessionList } from "./SessionList.js";
import { StreamHub } from "./StreamHub.js";
import { makeDoRuntime, type DoRuntime } from "./runtime.js";
import { DoWork } from "./DoWork.js";
import { dispatchWebSocketMessage, OWNER_WS_TAG, readAttachment, writeAttachment } from "./ws-codec.js";

const photonImages = createCloudflarePhotonImages();
/** Codes a peer reports but no endpoint may send: echoing one back into `close()` throws, so the handshake ends as 1000. */
const RESERVED_CLOSE_CODES = new Set([1005, 1006, 1015]);
/** An MCP client posted to a channel this DO does not have. */
class UnknownChannel extends Schema.TaggedError<UnknownChannel>()("UnknownChannel", { message: Schema.String }) {}

/** Every entry point opens a fresh guard slice before it does work. */
const resetSlice = Guards.use((guards) => guards.resetSlice());

export const DEFAULT_OWNER = DEFAULT_LOCAL_OWNER;

export class TockDO extends DurableObject<Env> {
  readonly domain: DoRuntime;
  private readonly rpc: DoRpc;
  private readonly sessionList: SessionList["Service"];
  private readonly settingsStore: Settings["Service"];
  private readonly vault: Vault["Service"];
  private readonly memory: Memory["Service"];
  private readonly guards: Guards["Service"];
  private readonly mcp: Mcp["Service"];
  private readonly catalog: Catalog["Service"];
  private readonly plugins: Plugins["Service"];
  private readonly oauth: McpOAuth["Service"];
  private readonly conversations: Conversations["Service"];
  private readonly subagents: Subagents["Service"];
  private readonly files: Files["Service"];
  private readonly skills: Skills["Service"];
  private readonly workspace: Workspace["Service"];
  private readonly pipelines: Pipelines.Pipelines["Service"];
  private readonly reports: Reports["Service"];
  private readonly surfaces: Surfaces["Service"];
  private readonly visuals: Visuals["Service"];
  private readonly emails: Email["Service"];
  private readonly webhooks: Webhooks.Webhooks["Service"];
  private readonly tasks: Tasks["Service"];
  private readonly deliverables: Deliverables["Service"];
  private readonly djs: Djs["Service"];
  private readonly routines: Routines.Routines["Service"];
  private readonly push: Push.Push["Service"];
  private readonly followups: Followups.Followups["Service"];
  private readonly notes: Notes["Service"];
  private readonly models: MutableModels;
  private readonly credentials: CredentialStore;
  private readonly modelService: Models["Service"];
  private readonly threads: Threads["Service"];
  private readonly stream: StreamHub["Service"];
  private readonly runState: RunState["Service"];
  private readonly ops: SessionOps["Service"];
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
  private readonly warned = new Set<string>();

  readonly mcpClient = new McpClientCapability();

  readonly scheduler = new Scheduler({
    callbacks: {
      runRoutine: async (p: { routineId: string }) => { await this.domain.runPromise(Routines.Routines.use((routines) => routines.execute(p.routineId, false))); },
      retryRoutine: async (p: { routineId: string }) => { await this.domain.runPromise(Routines.Routines.use((routines) => routines.execute(p.routineId, true))); },
      runPipeline: async (p: { pipelineId: string; input?: string }) => { await this.domain.runPromise(Effect.andThen(resetSlice, Pipelines.Pipelines.use((pipelines) => pipelines.run(p.pipelineId, p.input ?? "")))); },
      sweepStuck: async () => { await this.domain.runPromise(Effect.andThen(resetSlice, RunState.use((runs) => runs.sweepStuck))); },
      sweepAnswered: async () => { await this.domain.runPromise(Effect.andThen(resetSlice, RunState.use((runs) => runs.sweepStuck))); },
      runFollowup: async (p: { sessionId: string; note: string }) => { await this.domain.runPromise(SessionOps.use((ops) => ops.followup(p.sessionId, p.note))); },
      consolidateMemory: async (p: { sessionId: string }) => { await this.domain.runPromise(Effect.andThen(resetSlice, SessionOps.use((ops) => ops.consolidateMemory(p.sessionId)))); },
      processWebhook: async (payload: WebhookDeliveryPayload) => { await this.domain.runPromise(Effect.andThen(resetSlice, Webhooks.Webhooks.use((webhooks) => webhooks.processQueued(payload)))); },
    },
  });

  readonly harness = new PiHarness({
    storage: async () => this.domain.runPromise(this.conversations.storage()),
    harness: async ({ storage, context, onWake }) => {
      const registry = createRegistry();
      registry.install(buildKikoExtension(this.kikoCtx));
      registry.install(createFitImagesExtension(photonImages));
      registry.install(createWebFetchExtension());
      await this.domain.runPromise(this.modelService.ready());
      return Harness.open(storage, { models: this.models, registry, onWake, settings: { compaction: { enabled: true } } }, context);
    },
  });

  readonly lifecycle = Lifecycle.install(this).use(this.scheduler).use(this.harness).use(this.mcpClient);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"_tag":"Ping"}', '{"_tag":"Pong"}'));
    this.owner = env.EMAIL_OWNER?.trim() || DEFAULT_LOCAL_OWNER;
    this.domain = makeDoRuntime({
      ctx, env, scheduler: this.scheduler, mcpClient: this.mcpClient, harness: this.harness, lifecycle: this.lifecycle,
      owner: () => this.owner,
      state: {
        runningSessions: this.runningSessions, queuedSessions: this.queuedSessions, wakingSessions: this.wakingSessions,
        backgroundSessions: this.backgroundSessions, reconciledSessions: this.reconciledSessions,
        lastOperationId: this.lastOperationId, syncedModels: this.syncedModels, naming: this.naming,
        warn: (k, m, c) => Effect.sync(() => this.warn(k, m, c)),
      },
    });
    // The runtime is built here, once, and hands its services to the handles below (the DO's extension, its RPC
    // context and tests read them). The main chat's thread row exists from the start.
    const services = this.domain.runSync(
      Effect.gen(function* () {
        const threads = yield* Threads;
        yield* threads.thread(ROOT_SESSION);
        return {
          threads,
          settingsStore: yield* Settings,
          conversations: yield* Conversations,
          vault: yield* Vault,
          modelService: yield* Models,
          memory: yield* Memory,
          guards: yield* Guards,
          stream: yield* StreamHub,
          sessionList: yield* SessionList,
          runState: yield* RunState,
          ops: yield* SessionOps,
          mcp: yield* Mcp,
          oauth: yield* McpOAuth,
          subagents: yield* Subagents,
          files: yield* Files,
          skills: yield* Skills,
          plugins: yield* Plugins,
          catalog: yield* Catalog,
          workspace: yield* Workspace,
          routines: yield* Routines.Routines,
          pipelines: yield* Pipelines.Pipelines,
          reports: yield* Reports,
          surfaces: yield* Surfaces,
          visuals: yield* Visuals,
          emails: yield* Email,
          webhooks: yield* Webhooks.Webhooks,
          tasks: yield* Tasks,
          deliverables: yield* Deliverables,
          notes: yield* Notes,
          push: yield* Push.Push,
          followups: yield* Followups.Followups,
          djs: yield* Djs,
        };
      }),
    );
    this.settingsStore = services.settingsStore;
    this.threads = services.threads;
    this.conversations = services.conversations;
    this.vault = services.vault;
    this.modelService = services.modelService;
    this.memory = services.memory;
    this.guards = services.guards;
    this.stream = services.stream;
    this.sessionList = services.sessionList;
    this.runState = services.runState;
    this.ops = services.ops;
    this.mcp = services.mcp;
    this.oauth = services.oauth;
    this.subagents = services.subagents;
    this.files = services.files;
    this.skills = services.skills;
    this.plugins = services.plugins;
    this.catalog = services.catalog;
    this.workspace = services.workspace;
    this.routines = services.routines;
    this.pipelines = services.pipelines;
    this.reports = services.reports;
    this.surfaces = services.surfaces;
    this.visuals = services.visuals;
    this.emails = services.emails;
    this.webhooks = services.webhooks;
    this.tasks = services.tasks;
    this.deliverables = services.deliverables;
    this.notes = services.notes;
    this.push = services.push;
    this.followups = services.followups;
    this.djs = services.djs;
    this.models = this.modelService.registry;
    this.credentials = this.modelService.credentials;
    this.kikoCtx = {
      ctx: this.ctx, env: this.env, domain: this.domain, harness: this.harness,
      settingsStore: this.settingsStore, vault: this.vault, memory: this.memory, guards: this.guards,
      mcp: this.mcp, catalog: this.catalog, plugins: this.plugins, subagents: this.subagents, files: this.files, skills: this.skills,
      workspace: this.workspace, routines: this.routines, pipelines: this.pipelines, reports: this.reports,
      surfaces: this.surfaces, visuals: this.visuals, emails: this.emails, webhooks: this.webhooks,
      tasks: this.tasks, deliverables: this.deliverables, push: this.push, followups: this.followups, notes: this.notes,
      djs: this.djs, models: this.models, credentials: this.credentials, threads: this.threads,
      stream: this.stream, runState: this.runState, runningSessions: this.runningSessions,
      backgroundSessions: this.backgroundSessions, syncedModels: this.syncedModels, naming: this.naming,
      getOwner: () => this.owner,
      conversations: this.conversations,
      startLifecycle: () => this.lifecycle.start(),
      ops: this.ops,
      warn: (k, m, c) => this.warn(k, m, c),
    };
    this.rpc = makeDoRpc(this.domain, this.kikoCtx);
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

  /**
   * What a wake reconciles after the first response: busy sessions and their watches, sessions with routine runs still
   * marked running (so a run that finished while the DO slept gets its first idle reconcile and settles instead of
   * wedging the routine), subscribed chats, and the built-in routines.
   */
  private async recoverAfterWake(): Promise<void> {
    await this.domain.runPromise(
      Effect.gen({ self: this }, function* () {
        yield* this.sessionList.busySessions;
        const sessionIds = new Set<string>();
        for (const run of yield* this.routines.listRuns(undefined, 200)) {
          if (run.status !== "running" || !run.sessionId) continue;
          const sid = run.sessionId === HEARTBEAT_TRIAGE_SESSION ? heartbeatSessionId(this.ctx.storage.sql) : run.sessionId;
          if (sid) sessionIds.add(sid);
        }
        yield* Effect.forEach(
          sessionIds,
          (sid) =>
            this.stream.ensureSessionWatch(sid, { reconcileInitial: true }).pipe(
              Effect.catch((cause) => Effect.sync(() => this.warn(`routine-reconcile:${sid}`, `failed to reconcile routine session ${sid}`, cause))),
            ),
          { concurrency: "unbounded", discard: true },
        );
        yield* this.stream.restoreSubscribedWatches;
        yield* this.routines.syncBuiltins(yield* this.settingsStore.get());
      }).pipe(Effect.catchCause((cause) => Effect.sync(() => this.warn("wake-recovery", "recovery after wake failed", Cause.squash(cause))))),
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
    return this.domain.runPromise(
      Effect.gen({ self: this }, function* () {
        yield* resetSlice;
        if (yield* this.mcp.isOAuthCallback(request)) {
          const response = yield* this.mcp.handleOAuthCallback(request);
          yield* this.stream.announce("domain.changed", { domain: "mcp", action: "refresh" });
          return response;
        }
        if (new URL(request.url).pathname === "/mcp/oauth/callback") {
          return Response.json({ ok: false, error: "invalid_oauth_state" }, { status: 400, headers: { "cache-control": "no-store" } });
        }
        if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
          const owner = request.headers.get("x-kiko-owner") ?? this.owner;
          this.owner = owner;
          const pair = new WebSocketPair();
          const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
          this.ctx.acceptWebSocket(server, [OWNER_WS_TAG]);
          writeAttachment(server, { owner, chatSubs: [], appSubIds: [] });
          // Warms the provider key for the first turn, without holding the upgrade for it.
          yield* (yield* DoWork).start(this.vault.resolve(`llm:${OPENCODE_PROVIDER}`));
          return new Response(null, { status: 101, webSocket: client });
        }
        return Response.json({ ok: true, service: "kiko" });
      }),
    );
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.lifecycle.start();
    const attachment = readAttachment(ws);
    if (attachment.owner) this.owner = attachment.owner;
    await this.domain.runPromise(
      Effect.andThen(
        resetSlice,
        dispatchWebSocketMessage(ws, message, {
          request: (tag, payload) => Effect.promise(() => this.rpc.call(tag, payload)),
          subscribeChat: (s, id, p) => this.stream.subscribeChat(s, id, p),
          subscribeEvents: (s, id) => this.stream.subscribeEvents(s, id),
          unsubscribe: (s, id) => Effect.flatMap(this.stream.unsubscribeSocket(s, id), (threads) => this.stopIdleWatches(threads)),
        }),
      ),
    );
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const attachment = readAttachment(ws);
    if (ws.readyState === 1 || ws.readyState === 2) {
      try { ws.close(RESERVED_CLOSE_CODES.has(code) ? 1000 : code, reason); } catch (cause) { this.warn("ws:close", "webSocketClose failed", cause); }
    }
    await this.domain.runPromise(this.stopIdleWatches(attachment.chatSubs.map((sub) => sub.threadId)));
  }

  /** Stops the watches of the threads a socket no longer reads, where nothing else needs them. */
  private stopIdleWatches(threadIds: readonly string[]) {
    return Effect.forEach(
      threadIds,
      (threadId) => Effect.flatMap(this.threads.session(threadId), (sid) => (sid ? this.stream.stopIdleWatch(sid) : Effect.void)),
      { discard: true },
    );
  }

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    this.warn("ws:error", "webSocketError triggered", error);
    if (ws.readyState === 1 || ws.readyState === 2) {
      try { ws.close(1011); } catch (cause) { this.warn("ws:error-close", "webSocketError close failed", cause); }
    }
  }

  private warn(key: string, message: string, cause: unknown): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(`${message}:`, cause instanceof Error ? cause.message : cause);
  }

  // --- Public DO RPC surface ---

  /** Unary socket methods, answered by the RpcProtocol handlers (do/handlers) through the DO's RpcServer. */
  async request(tag: RequestTag, body: Record<string, unknown>): Promise<unknown> { return this.rpc.call(tag, body); }
  async answerAsk(sessionId: string, answer: string) { return this.domain.runPromise(this.runState.answerAsk(sessionId, answer)); }
  async listSessions() { await this.lifecycle.start(); return this.domain.runPromise(this.sessionList.list); }
  async listAvailableModels(provider?: string) { return this.domain.runPromise(this.ops.listModels(provider)); }
  async refreshModels(providers?: readonly string[]) { return this.domain.runPromise(this.ops.refreshModels(providers)); }
  async listProviders() {
    await this.lifecycle.start();
    await this.domain.runPromise(this.modelService.ready());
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
    return this.domain.runPromise(Effect.flatMap(requestedModel(opts.model), (model) => this.ops.configure(sessionId, { ...opts, model })));
  }
  async getHealth() {
    await this.lifecycle.start();
    return this.domain.runSync(
      Effect.gen({ self: this }, function* () {
        return {
          ok: true as const, settings: yield* this.settingsStore.get(), activeSubagents: yield* this.subagents.runningCount(),
          mcpServers: (yield* this.mcp.listServers()).length, skills: (yield* this.skills.list()).length,
          files: (yield* this.files.list()).length, pushPublicKey: this.env.VAPID_PUBLIC_KEY ?? null,
        };
      }),
    );
  }
  async updateSettings(patch: Partial<Omit<OwnerSettings, "updatedAt">>): Promise<OwnerSettings> {
    return this.domain.runPromise(this.ops.updateSettings(patch));
  }
  async syncProactiveRoutines() { await this.lifecycle.start(); return this.domain.runPromise(Effect.flatMap(this.settingsStore.get(), (settings) => this.routines.syncBuiltins(settings))); }
  async notifyOwnerNow(title: string, body: string, urgency: NotificationUrgency = "normal") { await this.lifecycle.start(); return this.domain.runPromise(this.ops.notifyOwner(title, body, urgency)); }
  async listQueuedNotifications() { await this.lifecycle.start(); return this.domain.runSync(this.push.listQueued()); }
  async flushQueuedNotifications() { await this.lifecycle.start(); return this.domain.runPromise(this.push.flush()); }
  async setSecret(name: string, value: string, description = "", scopes = "", origin = "") {
    await this.lifecycle.start();
    await this.domain.runPromise(Effect.andThen(this.vault.set(name, value, description, scopes, origin), this.mcp.invalidateSecret(name)));
    return { saved: true as const };
  }
  async listSecrets() { await this.lifecycle.start(); return this.domain.runSync(this.vault.listMeta()); }
  async uploadFile(name: string, mime: string, bytes: Uint8Array, sessionId?: string): Promise<FileMeta> { await this.lifecycle.start(); return this.domain.runPromise(this.files.put(name, mime, bytes, sessionId ?? null)); }
  async getFile(id: string) { await this.lifecycle.start(); return this.domain.runPromise(this.files.get(id)); }
  async getFileMetaOrInline(id: string): Promise<{ readonly kind: "r2"; readonly meta: FileMeta; readonly r2Key: string } | { readonly kind: "inline"; readonly meta: FileMeta; readonly bytes: Uint8Array } | null> {
    await this.lifecycle.start();
    return this.domain.runSync(
      Effect.gen({ self: this }, function* () {
        const located = yield* this.files.getMetaWithLocator(id);
        if (!located) return null;
        if (located.meta.storageKind === "r2" && located.r2Key) return { kind: "r2" as const, meta: located.meta, r2Key: located.r2Key };
        const bytes = yield* this.files.getSqliteBytes(id);
        return bytes ? { kind: "inline" as const, meta: located.meta, bytes } : null;
      }),
    );
  }
  async registerR2File(input: { id: string; name: string; mime: string; size: number; r2Key: string; sessionId?: string | null }) {
    await this.lifecycle.start();
    return this.domain.runPromise(this.files.registerR2(input));
  }
  async listFiles(sessionId?: string) { await this.lifecycle.start(); return this.domain.runSync(this.files.list(sessionId)); }
  async searchFiles(query: string, limit = 10) { await this.lifecycle.start(); return this.domain.runSync(this.files.search(query, limit)); }
  async readExtractedFile(id: string) { await this.lifecycle.start(); return this.domain.runPromise(this.files.readExtracted(id)); }
  renderHtmlVisual(visualId: string, origin?: string) { return this.domain.runSync(this.visuals.renderDocument(visualId, origin)); }
  renderSharedHtmlVisual(visualId: string, nonce: string, origin?: string) { return this.domain.runSync(this.visuals.renderDocument(visualId, origin, nonce)); }
  async createVisualShareToken(visualId: string, ttlSeconds?: number) {
    await this.lifecycle.start();
    return this.domain.runPromise(this.visuals.createShareToken(visualId, this.owner, this.env.VAULT_MASTER_KEY ?? "", ttlSeconds));
  }
  revokeVisualShareToken(visualId: string): boolean { return this.domain.runSync(this.visuals.setShareToken(visualId, null)) !== null; }
  async exportBackup(): Promise<Uint8Array> { await this.lifecycle.start(); return this.domain.runPromise(Backup.use((backup) => backup.exportZip())); }
  async importBackup(bytes: Uint8Array) { return this.domain.runPromise(this.ops.importBackup(bytes)); }
  async upsertSkill(input: { name?: string; description?: string; bodyMd: string; files?: Record<string, string> }): Promise<SkillRecord> { await this.lifecycle.start(); return this.domain.runSync(this.skills.upsert(input)); }
  async listSkills(): Promise<SkillRecord[]> { await this.lifecycle.start(); return this.domain.runSync(this.skills.list()); }
  async upsertMcpServer(name: string, url: string, headers: Record<string, string> = {}, authMode: "headers" | "oauth" | "sse" = "headers", policy?: McpToolPolicy) { await this.lifecycle.start(); return this.domain.runPromise(this.mcp.upsertServer(name, url, headers, authMode, policy)); }
  async indexMcpTools(serverName: string, tools: ReadonlyArray<{ name: string; description: string; inputSchemaJson: string; readOnly: boolean }>) { await this.lifecycle.start(); return this.domain.runSync(this.mcp.indexMcpTools(serverName, tools)); }
  async searchMcpTools(query: string, opts?: { serverName?: string; limit?: number }) { await this.lifecycle.start(); return this.domain.runSync(this.mcp.searchMcpTools(query, opts)); }
  async listRoutines() { await this.lifecycle.start(); return this.domain.runSync(this.routines.list()); }
  async upsertRoutine(input: RoutineInput) { await this.lifecycle.start(); return this.domain.runPromise(Effect.flatMap(this.settingsStore.get(), (settings) => this.routines.upsert(input, settings.timezone))); }
  async triggerRoutineNow(routineId: string) { await this.lifecycle.start(); return this.domain.runPromise(this.routines.execute(routineId, false)); }
  async upsertWebhook(input: Webhooks.WebhookUpsertInput) { await this.lifecycle.start(); return this.domain.runPromise(this.webhooks.upsertHook(input)); }
  async listWebhooks() { await this.lifecycle.start(); return this.domain.runPromise(this.webhooks.listHooks()); }
  async deleteWebhook(id: string) { await this.lifecycle.start(); return this.domain.runPromise(this.webhooks.deleteHook(id)); }
  async listWebhookErrors(hookId?: string, limit = 25) { await this.lifecycle.start(); return this.domain.runPromise(this.webhooks.listErrors(hookId, limit)); }
  async enqueueWebhook(input: { hookId: string; deliveryId: string; token: string; headers: Record<string, string>; rawBody: string; payload: unknown; verifiedAtEdge: boolean; filterPlugin?: string; channelId?: string }) {
    await this.lifecycle.start();
    return this.domain.runPromise(this.webhooks.enqueue({ ...input, rawBody: new TextEncoder().encode(input.rawBody) }));
  }
  async handleWebhook(hookId: string, token: string, payload: unknown, filterPlugin?: string, channelId?: string, opts?: { headers?: Record<string, string>; deliveryId?: string; rawBody?: string }) {
    await this.lifecycle.start();
    const headers = opts?.headers ?? {};
    const rawBody = new TextEncoder().encode(opts?.rawBody ?? JSON.stringify(payload ?? {}));
    const deliveryId = opts?.deliveryId ?? (await extractDeliveryId(headers, rawBody));
    return this.domain.runPromise(this.webhooks.handle({ hookId, deliveryId, token, headers, rawBody, payload, verifiedAtEdge: false, filterPlugin, channelId }));
  }
  async handleEmail(from: string, to: string, subject: string, rawBody: string, messageId?: string | null) { await this.lifecycle.start(); return this.domain.runPromise(this.emails.handleInbound(from, to, subject, rawBody, messageId)); }
  async resumePipeline(runId: string, approved = true, note?: string): Promise<Pipelines.PipelineRunRecord> { await this.lifecycle.start(); return this.domain.runPromise(this.pipelines.resume(runId, approved, note)); }
  async scheduleFollowup(when: FollowupWhenInput, note: string, sessionId = ROOT_SESSION) { return this.domain.runPromise(this.followups.schedule(when, note, sessionId)); }
  async listFollowups(sessionId?: string) { return this.domain.runPromise(this.followups.list(sessionId)); }
  async cancelFollowup(scheduleId: string) { return this.domain.runPromise(this.followups.cancel(scheduleId)); }
  async oauthRegisterClient(input: { clientName: string; redirectUris: string[] }) { await this.lifecycle.start(); return this.domain.runSync(this.oauth.registerClient(input)); }
  async oauthGetClient(clientId: string) { await this.lifecycle.start(); return this.domain.runSync(this.oauth.getClient(clientId)); }
  async oauthIssueCode(input: { clientId: string; owner: string; redirectUri: string; codeChallenge: string; scope: McpScope; label: string }) { await this.lifecycle.start(); return this.domain.runPromise(this.oauth.issueCode(input)); }
  async oauthExchangeCode(input: { code: string; clientId: string; redirectUri: string; codeVerifier: string }) { await this.lifecycle.start(); return this.domain.runPromise(this.oauth.exchangeCode(input)); }
  async oauthVerifyToken(accessToken: string) { await this.lifecycle.start(); return this.domain.runPromise(this.oauth.verifyToken(accessToken)); }
  async oauthListGrants(owner: string) { await this.lifecycle.start(); return this.domain.runSync(this.oauth.listGrants(owner)); }
  async oauthRevokeGrant(owner: string, idPrefix: string) { await this.lifecycle.start(); return this.domain.runSync(this.oauth.revokeGrant(owner, idPrefix)); }
  async connectMcpOAuth(name: string, url: string, callbackHost: string) { await this.lifecycle.start(); return this.domain.runPromise(this.mcp.connectOAuth(name, url, callbackHost)); }
  async runCodemode(code: string, params: Record<string, unknown> = {}): Promise<DjsRunResult> { await this.lifecycle.start(); return this.domain.runPromise(Effect.andThen(resetSlice, this.djs.runCode(code, params))); }
  async writeMemory(batch: Parameters<Memory["Service"]["applyBatch"]>[0]) { await this.lifecycle.start(); return this.domain.runSync(this.memory.applyBatch(batch)); }
  async searchMemory(query: string, limit = 6, channelId?: string) { await this.lifecycle.start(); return this.domain.runPromise(this.memory.searchHybrid(query, limit, channelId)); }
  async listChannelsForMcp() {
    await this.lifecycle.start();
    return this.domain.runSync(this.threads.list()).map((c) => ({ id: c.id, title: c.meta.title ?? c.title, preview: c.preview, unread: c.meta.unread, archived: c.meta.archived, folder: c.meta.folder }));
  }
  async readWorkspaceFile(path: string) { await this.lifecycle.start(); return { path, content: this.domain.runSync(this.workspace.read(path)) }; }
  async readWorkspaceEntry(path: string) { await this.lifecycle.start(); return this.domain.runSync(this.workspace.readEntry(path)); }
  async renderAutoContext(query: string, channelId?: string) { await this.lifecycle.start(); return this.domain.runSync(this.memory.renderAutoContext(query, channelId)); }
  async listMemoryRevisions(limit = 20) { await this.lifecycle.start(); return this.domain.runSync(this.memory.listCoreRevisions(limit)); }
  async restoreMemoryRevision(revisionId: number) { await this.lifecycle.start(); return this.domain.runSync(this.memory.restoreCoreRevision(revisionId)); }
  async sendChannelMessageForMcp(text: string, channelId?: string) {
    await this.lifecycle.start();
    return this.domain.runPromise(
      Effect.gen({ self: this }, function* () {
        if (channelId === undefined || channelId === "") return yield* this.ops.prompt(text, ROOT_SESSION);
        const targetSession = yield* this.threads.session(channelId);
        if (!targetSession) return yield* new UnknownChannel({ message: `unknown_channel:${channelId}` });
        return { ...(yield* this.ops.prompt(text, targetSession, { threadId: channelId })), channelId };
      }),
    );
  }
  async chatPrompt(
    text: string,
    sessionId = ROOT_SESSION,
    opts?: { model?: string; thinkingLevel?: ThinkingLevelOption; threadId?: string | null },
  ) {
    return this.domain.runPromise(Effect.flatMap(requestedModel(opts?.model), (model) => this.ops.prompt(text, sessionId, { ...opts, model })));
  }
}
