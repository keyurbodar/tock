import { NoteStore } from "./core/notes.js";
import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { Scheduler } from "agents/schedules";
import { PiHarness, ROOT_SESSION } from "agents/harness/pi";
import { isThreadId, ThreadIds } from "./core/threads.js";
import { summarizeEntries } from "./core/summary.js";
import { MCPClientManager } from "agents/mcp/client";
import { createRegistry, Harness, type ConversationWatch, type InboxItem, type TaskId } from "@earendil-works/pi-durable";
import {
  getSupportedThinkingLevels,
  type CredentialStore,
  type Models,
  type ModelThinkingLevel,
} from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { ensureSchema } from "./db/schema.js";
import { JournalStorage } from "./db/journal.js";
import { SettingsStore } from "./core/settings.js";
import { Vault } from "./core/vault.js";
import { UnifiedMemory } from "./core/memory.js";
import { ExecutionGuards } from "./core/guards.js";
import { McpHub, mcpServerView } from "./core/mcp.js";
import { SubagentPool } from "./core/subagents.js";
import { MORNING_BRIEF_ROUTINE_ID, RoutineStore, sha256Hex, type RoutineInput } from "./core/routines.js";
import { isWithinQuietHours, PushNotifier } from "./core/push.js";
import { FileStore } from "./core/files.js";
import { SkillStore } from "./core/skills.js";
import { constantTimeEqual } from "./core/auth.js";
import { parseClientFrame } from "./core/schemas.js";
import { allowedSpec, buildModels, chatModelSpec, OPENCODE_PROVIDER, parseModelSpec, resolveModel, usesDemo } from "./core/models.js";
import { nameChannel } from "./core/namer.js";
import { ThinkingSpans } from "./core/thinking.js";
import { latestUserRef, Reactions } from "./core/reactions.js";
import { Comments } from "./core/comments.js";
import { fileParts, MAIN_THREAD_ID, splitMentions, type Mention, type ReactionActor, type ThreadMeta } from "@tock/protocol";
import { createTockExtension, OwnerAnswer, type OwnerAsk } from "./core/tools.js";
import { DjsRuntime, type DjsRunResult } from "./dev/djs.js";
import type {
  NotificationUrgency, NotifyResult, QueuedNotificationRecord,
  ClientFrame,
  QueuedSend,
  Env,
  FileMeta,
  OwnerSettings,
  ServerFrame,
  SkillRecord,
  ThinkingLevelOption,
  WsAttachment,
} from "./types.js";

const MAX_STORED_EVENTS = 200;

const inputText = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part) => (part && typeof part === "object" && part.type === "text" ? String(part.text) : "")).join("")
      : "";

export class TockDO extends DurableObject<Env> {
  private readonly settingsStore: SettingsStore;
  private readonly vault: Vault;
  private readonly memory: UnifiedMemory;
  private readonly guards: ExecutionGuards;
  private readonly mcp: McpHub;
  private readonly subagents: SubagentPool;
  private readonly files: FileStore;
  private readonly skills: SkillStore;
  private readonly djs: DjsRuntime;
  private readonly routines: RoutineStore;
  private readonly push: PushNotifier;
  private readonly notes: NoteStore;
  private readonly models: Models;
  private readonly credentials: CredentialStore;
  private readonly activeWatches = new Map<string, ConversationWatch>();
  private readonly runningSessions = new Set<string>();
  private readonly queuedSessions = new Set<string>();
  private readonly lastUserQuery = new Map<string, string>();
  private readonly backgroundSessions = new Set<string>();
  private readonly naming = new Set<string>();
  private readonly pendingAsks = new Map<string, { taskId: TaskId; ask: OwnerAsk }>();
  private readonly threads: ThreadIds;
  private readonly thinking: ThinkingSpans;
  private readonly reactions: Reactions;
  private readonly comments: Comments;

  readonly mcpManager = new MCPClientManager("tock", "0.1.0");

  readonly scheduler = new Scheduler({
    callbacks: {
      runRoutine: async (payload: { routineId: string }) => {
        await this.executeRoutine(payload.routineId);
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
        djs: this.djs,
        getLastUserQuery: (convId) => this.lastUserQuery.get(convId) ?? "",
        isBackgroundSession: (convId) => this.backgroundSessions.has(convId),
        notifyOwner: (title, body, urgency, sessionId) => this.notifyOwner(title, body, urgency, sessionId),
        scheduleFollowup: (delay, note, sid) => this.scheduleFollowup(delay, note, sid),
        onAsk: (sessionId, taskId, ask) => this.trackAsk(sessionId, taskId, ask),
        react: (sessionId, emoji, ref) => this.react(sessionId, emoji, "toast", true, ref),
        describeMention: (mention) => this.describeMention(mention),
      });
      registry.install(ext);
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
    this.thinking = new ThinkingSpans(ctx.storage.sql);
    this.reactions = new Reactions(ctx.storage.sql);
    this.comments = new Comments(ctx.storage.sql);
    this.threads.thread(ROOT_SESSION);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.settingsStore = new SettingsStore(ctx.storage.sql);
    this.vault = new Vault(ctx.storage.sql, env.VAULT_MASTER_KEY ?? "");
    this.memory = new UnifiedMemory(ctx.storage);
    this.guards = new ExecutionGuards();
    this.mcp = new McpHub(ctx.storage, this.vault, this.guards, this.mcpManager);
    this.subagents = new SubagentPool(ctx.storage.sql, this.settingsStore);
    this.files = new FileStore(ctx.storage.sql, env.FILES);
    this.skills = new SkillStore(ctx.storage.sql, this.guards);
    this.routines = new RoutineStore(ctx.storage.sql, this.scheduler);
    this.notes = new NoteStore(ctx.storage.sql);
    this.push = new PushNotifier(ctx.storage.sql, this.vault, this.guards, {
      publicKey: env.VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY,
      subject: env.VAPID_SUBJECT,
    });
    const built = buildModels(this.vault, env);
    this.models = built.models;
    this.credentials = built.credentials;
    this.djs = new DjsRuntime(ctx.storage.sql, {
      vault: this.vault,
      memory: this.memory,
      guards: this.guards,
      files: this.files,
      notifyOwner: (title, body, urgency) => this.notifyOwner(title, body, urgency),
      scheduleFollowup: (delay, note) => this.scheduleFollowup(delay, note),
      callMcpTool: (server, tool, args) => this.mcp.callTool(server, tool, args),
      isMcpToolReadOnly: (server, tool) => this.mcp.isToolReadOnly(server, tool),
    });
  }

  async onStart(): Promise<void> {
    await this.seedCredentials();
    await this.routines.syncBuiltins(this.settingsStore.get());
    await this.reattachSocketWatches();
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
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      const owner = request.headers.get("x-tock-owner") ?? "owner";
      const url = new URL(request.url);
      const sessionId = url.searchParams.get("session") ?? ROOT_SESSION;
      const rawCursor = url.searchParams.get("cursor");
      const cursorParam = rawCursor === null || rawCursor === "" ? Number.NaN : Number(rawCursor);
      const latestSeq = this.latestEventSeq();
      const cursor = Number.isInteger(cursorParam) && cursorParam >= 0 ? cursorParam : latestSeq;
      const attachment: WsAttachment = { cursor, sessionId, owner };
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(attachment);
      await this.ensureSessionWatch(sessionId);
      if (cursor < latestSeq) {
        this.replayEvents(server, sessionId, cursor);
      }
      if (rawCursor !== null && rawCursor !== "") {
        this.sendWs(server, {
          type: "event",
          seq: latestSeq,
          event: "session.snapshot",
          payload: { sessionId: this.threads.thread(sessionId), messages: await this.harness.session(sessionId).messages() },
        });
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    return Response.json({ ok: true, service: "tock" });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.lifecycle.start();
    await this.reattachSocketWatches();
    this.guards.resetSlice();
    const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      this.sendWs(ws, { type: "error", code: "invalid_json", message: "Malformed JSON frame" });
      return;
    }
    const validated = parseClientFrame(parsedJson);
    if (!validated.ok) {
      const id =
        parsedJson &&
        typeof parsedJson === "object" &&
        "id" in parsedJson &&
        typeof parsedJson.id === "string"
          ? parsedJson.id
          : undefined;
      this.sendWs(ws, { id, type: "error", code: "invalid_frame", message: validated.error });
      return;
    }
    const frame = validated.frame;
    try {
      const data = await this.dispatchFrame(ws, frame);
      if (frame.type === "ping") {
        this.sendWs(ws, { id: frame.id, type: "pong", ts: Date.now() });
      } else {
        this.sendWs(ws, { id: frame.id, type: "ok", data });
      }
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (att) {
        att.cursor = this.latestEventSeq();
        ws.serializeAttachment(att);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.sendWs(ws, { id: frame.id, type: "error", code: "command_failed", message: msg });
    }
  }

  async webSocketClose(): Promise<void> {
    if (this.ctx.getWebSockets().length === 0) {
      for (const watch of this.activeWatches.values()) {
        watch.stop();
      }
      this.activeWatches.clear();
    }
  }

  private async reattachSocketWatches(): Promise<void> {
    const sessionIds = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WsAttachment | null;
      sessionIds.add(att?.sessionId ?? ROOT_SESSION);
    }
    for (const sid of sessionIds) {
      try {
        await this.ensureSessionWatch(sid);
      } catch {
        continue;
      }
    }
  }

  private async ensureSessionWatch(sessionId: string): Promise<void> {
    if (this.activeWatches.has(sessionId)) return;
    const watch = await this.harness.session(sessionId).watch();
    this.activeWatches.set(sessionId, watch);
    watch.start(async (call) => {
      if (call.kind === "value") {
        this.broadcastSession(
          sessionId,
          "session.delta",
          { sessionId, ops: call.ops, value: call.value },
          false,
        );
        this.announceRun(sessionId, call.value);
        if (this.queuedSessions.has(sessionId)) await this.announceQueue(sessionId);
        this.trackThinking(sessionId, call.value);
      } else {
        this.broadcastSession(sessionId, "session.error", { sessionId, error: String(call.error) });
      }
    });
  }

  /**
   * Sends pi still holds queued in the chat's durable inbox, oldest first, keyed by the client's operationId. Read
   * straight from pi's inbox document, so the queue costs no writes of its own and survives a restart with pi.
   */
  private async queuedSends(sessionId: string): Promise<QueuedSend[]> {
    const conversationId = (await this.harness.conversation(sessionId)).id;
    const storage = await this.harness.storage();
    const record = await storage.findDocument({ kind: "pi.inbox", scope: { kind: "conversation", conversationId } }, "current", BACKGROUND_CONTEXT);
    const doc = record && (await storage.document(record.id, "current", BACKGROUND_CONTEXT));
    const items = ((doc?.value as { items?: InboxItem[] } | undefined)?.items ?? []).filter((item) => item.mode !== "write");
    const sends = await Promise.all(
      items.map(async (item) => ({ requestId: (await storage.submission(item.id, BACKGROUND_CONTEXT))?.requestId, text: inputText(item.content) })),
    );
    return sends.flatMap(({ requestId, text }) => (requestId === undefined ? [] : [{ operationId: requestId, text }]));
  }

  /** Tells the chat's sockets which sends are still queued, by operationId, so clients settle bubbles by id. */
  private async announceQueue(sessionId: string): Promise<QueuedSend[]> {
    const queued = await this.queuedSends(sessionId);
    const had = this.queuedSessions.has(sessionId);
    if (queued.length > 0) this.queuedSessions.add(sessionId);
    else this.queuedSessions.delete(sessionId);
    if (had || queued.length > 0) this.broadcastSession(sessionId, "chat.queue", { sessionId, queued }, false);
    return queued;
  }

  private trackThinking(sessionId: string, value: unknown): void {
    const docs = (value as { docs?: Record<string, unknown> } | undefined)?.docs;
    if (!docs || !("pi.live" in docs)) return;
    const live = docs["pi.live"] as { generation?: { message?: { timestamp?: number; content?: { type: string }[] } } } | undefined;
    for (const span of this.thinking.observe(sessionId, live?.generation?.message))
      this.broadcastSession(sessionId, "session.thinking", { sessionId, key: span.key, ms: span.ms }, false);
  }

  /** Every socket hears when a chat starts or stops working, not only the one watching it, so other tabs and the notification centre stay true. */
  private announceRun(sessionId: string, value: unknown): void {
    const docs = (value as { docs?: Record<string, unknown> } | undefined)?.docs;
    const live = docs?.["pi.live"] as { run?: unknown; runFailure?: { reason: string; detail?: string } } | undefined;
    if (!docs || !("pi.live" in docs)) return;
    const busy = live?.run !== undefined;
    if (this.runningSessions.has(sessionId) === busy) return;
    if (busy) this.runningSessions.add(sessionId);
    else this.runningSessions.delete(sessionId);
    this.broadcast("session.status", { sessionId, busy, failure: busy ? undefined : live?.runFailure }, false);
    if (!busy) void this.settleTurn(sessionId, live?.runFailure).catch(() => undefined);
  }

  /** Is any open socket showing this chat right now? */
  private viewed(sessionId: string): boolean {
    return this.ctx.getWebSockets().some((ws) => (ws.deserializeAttachment() as WsAttachment | null)?.sessionId === sessionId);
  }

  /**
   * A turn ended: the reply's timestamp moves the chat's reply mark, so it reads unread until a client that shows it
   * reports the read cursor past it. With no client open at all, the owner hears about it through push.
   */
  private async settleTurn(sessionId: string, failure: { reason: string; detail?: string } | undefined): Promise<void> {
    if (failure?.reason === "aborted") return;
    const entries = await this.harness.session(sessionId).messages();
    const reply = entries.flatMap((entry) => entry.model ?? []).findLast((message) => message.role === "assistant");
    const at = typeof reply?.timestamp === "number" ? reply.timestamp : Date.now();
    const threadId = this.threads.thread(sessionId);
    const meta = this.threads.replied(threadId, at);
    if (meta) this.broadcastMeta(threadId, meta);
    if (this.viewed(sessionId) || this.ctx.getWebSockets().length > 0 || this.backgroundSessions.has(sessionId)) return;
    const summary = summarizeEntries(entries);
    await this.notifyOwner(meta?.title || summary.title || "Tock", failure ? (failure.detail ?? failure.reason) : summary.preview || "Finished", failure ? "urgent" : "normal", sessionId);
  }

  /** Every tab hears a chat's metadata change (rename, glyph, read cursor), so they stay in step. Never persisted. */
  private broadcastMeta(threadId: string, meta: ThreadMeta): void {
    this.broadcast("thread.meta", { threadId, meta }, false);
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
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (att?.sessionId !== frame.sessionId) continue;
      att.sessionId = String(session.id);
      ws.serializeAttachment(att);
    }
    return { frame: { ...frame, sessionId: String(session.id) } as ClientFrame };
  }

  private draftFrame(ws: WebSocket, frame: ClientFrame, threadId: string): unknown {
    switch (frame.type) {
      case "chat.subscribe": {
        const att = ws.deserializeAttachment() as WsAttachment | null;
        if (att) {
          att.sessionId = threadId;
          ws.serializeAttachment(att);
        }
        return { sessionId: threadId, subscribed: true, replayed: 0, cursor: this.latestEventSeq(), messages: [] };
      }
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

  private async dispatchFrame(ws: WebSocket, incoming: ClientFrame): Promise<unknown> {
    const { frame, draft } = await this.resolveThread(incoming);
    if (draft !== undefined) return this.draftFrame(ws, frame, draft);
    switch (frame.type) {
      case "ping":
        return { ts: Date.now() };
      case "chat.subscribe": {
        const sessionId = frame.sessionId ?? ROOT_SESSION;
        const att = ws.deserializeAttachment() as WsAttachment | null;
        const replayFrom = frame.cursor ?? att?.cursor;
        if (att) {
          att.sessionId = sessionId;
          ws.serializeAttachment(att);
        }
        await this.ensureSessionWatch(sessionId);
        const replayed =
          replayFrom !== undefined ? this.replayEvents(ws, sessionId, replayFrom) : 0;
        return {
          sessionId: this.threads.thread(sessionId),
          subscribed: true,
          replayed,
          cursor: this.latestEventSeq(),
          messages: await this.harness.session(sessionId).messages(),
          ask: this.pendingAsks.get(sessionId)?.ask,
          queued: await this.queuedSends(sessionId),
          thinking: this.thinking.list(sessionId),
          reactions: this.reactions.list(sessionId),
          comments: this.comments.list(sessionId),
        };
      }
      case "reaction.set":
        return await this.react(frame.sessionId ?? ROOT_SESSION, frame.emoji, "me", frame.on, frame.ref);
      case "comment.add": {
        const sessionId = frame.sessionId ?? ROOT_SESSION;
        const text = frame.text.trim();
        if (!text) throw new Error("empty comment");
        const comment = this.comments.add(sessionId, frame.ref, text, "me");
        this.broadcastSession(sessionId, "comment", { sessionId, comment, on: true }, false);
        return comment;
      }
      case "comment.delete": {
        const sessionId = frame.sessionId ?? ROOT_SESSION;
        const comment = this.comments.delete(sessionId, frame.commentId);
        if (comment) this.broadcastSession(sessionId, "comment", { sessionId, comment, on: false }, false);
        return { deleted: comment !== null };
      }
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
        if (frame.model || frame.thinkingLevel) {
          await this.configureSession(sessionId, {
            model: frame.model,
            thinkingLevel: frame.thinkingLevel,
          });
        } else {
          await this.syncSessionModel(sessionId);
        }
        await this.ensureSessionWatch(sessionId);
        const receipt = await this.harness.submit(frame.text, {
          session: sessionId,
          operationId: frame.operationId,
          onAbort: "keep",
        });
        await this.scheduler.set(300, "consolidateMemory", { sessionId }, { idempotent: true });
        this.broadcastSession(sessionId, "chat.accepted", receipt, false);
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
        return { aborted, queued: await this.announceQueue(sessionId) };
      }
      case "session.list":
        return await this.listSessionSummaries();
      case "owner.get": {
        const email = (ws.deserializeAttachment() as WsAttachment | null)?.owner ?? "owner";
        const local = email.split("@")[0] || email;
        return { email, name: local.charAt(0).toUpperCase() + local.slice(1) };
      }
      case "session.create": {
        const session = await this.harness.sessions.create();
        await this.syncSessionModel(session.id);
        return { id: this.threads.thread(String(session.id)) };
      }
      case "thread.update": {
        const { id: _id, type: _type, threadId, ...patch } = frame;
        const meta = this.threads.update(threadId, patch);
        this.broadcastMeta(threadId, meta);
        return { threadId, meta };
      }
      case "thread.read": {
        const meta = this.threads.read(frame.threadId, frame.at);
        if (meta) this.broadcastMeta(frame.threadId, meta);
        return { threadId: frame.threadId, meta: meta ?? this.threads.meta(frame.threadId) ?? null };
      }
      case "thread.delete":
        return { deleted: this.threads.remove(frame.threadId) };
      case "session.messages":
        return await this.harness.messages({ session: frame.sessionId ?? ROOT_SESSION });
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
        return { name: frame.name, saved: true };
      case "vault.update":
        await this.vault.update(frame.name, {
          rename: frame.rename,
          value: frame.value,
          description: frame.description,
          origin: frame.origin,
        });
        return { name: frame.rename ?? frame.name, saved: true };
      case "vault.delete":
        return { deleted: this.vault.delete(frame.name) };
      case "mcp.list":
        return this.mcp.listServers().map(mcpServerView);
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
      case "routine.list":
        return this.routines.list();
      case "routine.upsert":
        return await this.routines.upsert(frame.routine);
      case "routine.delete":
        return { deleted: await this.routines.delete(frame.routineId) };
      case "proactive.sync":
        return await this.syncProactiveRoutines();
      case "notifications.list":
        return this.push.listQueued();
      case "notifications.flush":
        return await this.flushQueuedNotifications();
      case "plugin.list":
        return this.djs.listPlugins();
      case "plugin.upsert":
        return this.djs.upsertPlugin(frame.plugin);
      case "plugin.delete":
        return { deleted: this.djs.deletePlugin(frame.pluginId) };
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
        if (changed.length) this.broadcast("notes.sync", { put: changed }, false);
        return { changed: changed.length };
      }
      case "notes.read":
        this.notes.read(frame);
        this.broadcast("notes.sync", { read: { chat: frame.chat ?? null, all: frame.all === true } }, false);
        return { ok: true };
      case "notes.drop":
        this.notes.drop(frame.ids);
        this.broadcast("notes.sync", { drop: frame.ids }, false);
        return { ok: true };
      case "push.unsubscribe":
        return { deleted: this.push.unsubscribe(frame.endpoint) };
      case "memory.get":
        return {
          core: this.memory.getCore(),
          openItems: this.memory.listOpenItems("open"),
          recent: this.memory.recent(10),
        };
      case "memory.search":
        return this.memory.search(frame.query, frame.limit ?? 8);
    }
  }

  private async listSessionSummaries() {
    const sessions = await this.harness.sessions.list();
    const listed = await Promise.all(
      sessions.map(async (session) => {
        const id = this.threads.thread(String(session.id));
        const meta = this.threads.meta(id);
        if (!meta) return undefined;
        const entries = await this.harness.session(session.id).messages();
        return {
          ...session,
          id,
          parent: session.parent === undefined ? undefined : this.threads.thread(String(session.parent)),
          meta,
          ...summarizeEntries(entries),
          reaction: this.reactions.preview(String(session.id), entries),
          needs: this.pendingAsks.get(String(session.id))?.ask.question ?? null,
        };
      }),
    );
    return listed.filter((session) => session !== undefined);
  }

  private async syncSessionModel(sessionId: string): Promise<void> {
    const parsed = parseModelSpec(chatModelSpec(this.env, this.settingsStore.get().model));
    if (!parsed) return;
    await this.harness.session(sessionId).setModel(parsed);
  }

  listAvailableModels(provider?: string): Array<{
    provider: string;
    id: string;
    name: string;
    reasoning: boolean;
    thinkingLevels: ModelThinkingLevel[];
    contextWindow: number;
    cost: { input: number; output: number };
  }> {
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

  async refreshModels(providers?: string[]): Promise<{ refreshed: boolean; errorCount: number }> {
    await this.lifecycle.start();
    const res = await this.models.refresh({ providers, force: true });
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
      await this.routines.syncBuiltins(updated);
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
      this.broadcast("notification.digest", { count: items.length, items, ts: Date.now() });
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

  async upsertPlugin(plugin: Parameters<DjsRuntime["upsertPlugin"]>[0]) {
    await this.lifecycle.start();
    return this.djs.upsertPlugin(plugin);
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
    return this.routines.upsert(input);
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

  async searchMemory(query: string, limit = 6) {
    await this.lifecycle.start();
    return this.memory.search(query, limit);
  }

  async renderAutoContext(query: string): Promise<string> {
    await this.lifecycle.start();
    return this.memory.renderAutoContext(query);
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
    const res = await this.harness.prompt(text, { session: sessionId });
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
  ): Promise<{ accepted: boolean; filtered?: boolean; reason?: string }> {
    await this.lifecycle.start();
    const expected = await this.vault.resolve(`webhook_${hookId}`);
    if (!expected || !constantTimeEqual(expected, token)) {
      return { accepted: false, reason: "invalid_webhook_token" };
    }
    let summary: string | undefined;
    if (filterPlugin && this.settingsStore.get().devMode) {
      const verdict = await this.djs.runWebhookFilter(filterPlugin, payload);
      if (!verdict.pass) {
        return { accepted: true, filtered: true };
      }
      summary = verdict.summary;
    }
    const text = summary
      ? `[webhook:${hookId}] ${summary}`
      : `[webhook:${hookId}] ${JSON.stringify(payload).slice(0, 4000)}`;
    this.backgroundSessions.add(ROOT_SESSION);
    this.lastUserQuery.set(ROOT_SESSION, text);
    await this.syncSessionModel(ROOT_SESSION);
    await this.harness.submit(text, {
      session: ROOT_SESSION,
      entry: { kind: "tock.webhook", data: { hookId } },
    });
    return { accepted: true, filtered: false };
  }

  async handleEmail(
    from: string,
    to: string,
    subject: string,
    body: string,
  ): Promise<{ accepted: boolean }> {
    await this.lifecycle.start();
    this.backgroundSessions.add(ROOT_SESSION);
    const text = `[inbound-email]\nFrom: ${from}\nTo: ${to}\nSubject: ${subject}\n\n${body.slice(0, 8000)}`;
    this.lastUserQuery.set(ROOT_SESSION, `${subject} ${body.slice(0, 200)}`);
    await this.syncSessionModel(ROOT_SESSION);
    await this.harness.submit(text, {
      session: ROOT_SESSION,
      entry: { kind: "tock.email", data: { from, to, subject } },
    });
    return { accepted: true };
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
    await this.harness.submit(`[scheduled-followup] ${note}`, {
      session: sessionId,
      entry: { kind: "tock.followup", data: { note } },
    });
  }

  private async executeRoutine(
    routineId: string,
  ): Promise<{ ran: boolean; skippedUnchanged: boolean; wokeModel: boolean }> {
    this.guards.resetSlice();
    const routine = this.routines.get(routineId);
    if (!routine || !routine.enabled) {
      return { ran: false, skippedUnchanged: false, wokeModel: false };
    }

    let checkPayload = "";
    if (routine.checkScript) {
      const checkRes = await this.djs.runCode(routine.checkScript, {}, { readOnly: true });
      if (!checkRes.ok) {
        return { ran: true, skippedUnchanged: false, wokeModel: false };
      }
      checkPayload = checkRes.valueJson ?? "";
      const hash = await sha256Hex(checkPayload);
      const { changed, isFirstRun } = this.routines.markRun(routine.id, hash);
      if (routine.quietIfUnchanged && (!changed || isFirstRun)) {
        return { ran: true, skippedUnchanged: true, wokeModel: false };
      }
    } else {
      const hash = await sha256Hex(
        `${routine.id}:${routine.prompt}:${Math.floor(Date.now() / 60_000)}`,
      );
      const { changed } = this.routines.markRun(routine.id, hash);
      if (routine.quietIfUnchanged && !changed) {
        return { ran: true, skippedUnchanged: true, wokeModel: false };
      }
    }

    const bgModel = parseModelSpec(
      chatModelSpec(this.env, this.settingsStore.get().backgroundModel || this.settingsStore.get().model),
    );
    if (bgModel) {
      await this.harness.session(ROOT_SESSION).setModel(bgModel);
    }
    let digestBlock = "";
    if (routine.id === MORNING_BRIEF_ROUTINE_ID) {
      const queued = this.push.drainQueued();
      if (queued.length > 0) {
        this.broadcast("notification.digest", { count: queued.length, items: queued, ts: Date.now() });
        digestBlock = `\nOvernight queued notifications (${queued.length}):\n${queued
          .map((n) => `- [${n.urgency}] ${n.title}: ${n.body}`)
          .join("\n")}`;
      }
    }
    const promptBody = checkPayload
      ? `[routine:${routine.name}] Change detected.\nCheck output: ${checkPayload.slice(0, 3000)}\nInstruction: ${routine.prompt}${digestBlock}`
      : `[routine:${routine.name}] ${routine.prompt}${digestBlock}`;
    this.backgroundSessions.add(ROOT_SESSION);
    this.lastUserQuery.set(ROOT_SESSION, routine.prompt);
    await this.harness.submit(promptBody, {
      session: ROOT_SESSION,
      entry: { kind: "tock.routine", data: { routineId: routine.id, name: routine.name } },
    });
    return { ran: true, skippedUnchanged: false, wokeModel: true };
  }

  private async consolidateSessionMemory(sessionId: string): Promise<void> {
    const entries = await this.harness.messages({ session: sessionId });
    if (entries.length === 0) return;
    const cfg = this.settingsStore.get();
    const spec = chatModelSpec(this.env, cfg.backgroundModel || cfg.model);
    const model = usesDemo(spec) ? undefined : resolveModel(this.models, spec, this.env);
    if (model) {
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
        );
        return;
      } catch {
        return;
      }
    }
    this.memory.applyBatch({
      addItems: [
        {
          kind: "summary",
          content: `Session ${sessionId} updated (${entries.length} entries).`,
          sourceSessionId: sessionId,
        },
      ],
    });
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
      this.broadcast("notification.queued", queued);
      return { delivered: false, queued: true, urgency };
    }
    const ts = Date.now();
    // Kept on the server too, so a note raised while no browser is open is waiting in the centre when one opens.
    this.notes.put([{ id: `push:${ts}`, chat: sessionId ?? null, tone: urgency === "urgent" ? "needs" : "done", title, body, at: ts }]);
    this.broadcast("notification.push", { title, body, urgency, ts, ...(sessionId ? { sessionId } : {}) });
    if (this.ctx.getWebSockets().length === 0) {
      await this.push.deliverOffline(title, body, urgency, sessionId);
    }
    return { delivered: true, queued: false, urgency };
  }

  private latestEventSeq(): number {
    const row = this.ctx.storage.sql
      .exec<{ seq: number | null }>(`SELECT MAX(seq) AS seq FROM tock_events`)
      .one();
    return Number(row.seq ?? 0);
  }

  private recordEvent(sessionId: string | null, event: string, payload: unknown): number {
    const payloadJson = JSON.stringify(payload);
    this.ctx.storage.sql.exec(
      `INSERT INTO tock_events (session_id, event, payload_json, created_at) VALUES (?, ?, ?, ?)`,
      sessionId,
      event,
      payloadJson,
      Date.now(),
    );
    const seq = this.latestEventSeq();
    if (seq > MAX_STORED_EVENTS && seq % 50 === 0) {
      this.ctx.storage.sql.exec(`DELETE FROM tock_events WHERE seq <= ?`, seq - MAX_STORED_EVENTS);
    }
    return seq;
  }

  private replayEvents(ws: WebSocket, sessionId: string, afterSeq: number): number {
    const rows = this.ctx.storage.sql
      .exec<{ seq: number; event: string; payload_json: string }>(
        `SELECT seq, event, payload_json FROM tock_events
         WHERE seq > ? AND (session_id IS NULL OR session_id = ?)
         ORDER BY seq ASC LIMIT ${MAX_STORED_EVENTS * 2}`,
        afterSeq,
        sessionId,
      )
      .toArray();
    for (const r of rows) {
      this.sendWs(ws, {
        type: "event",
        seq: Number(r.seq),
        event: String(r.event),
        payload: this.publicPayload(JSON.parse(String(r.payload_json))),
      });
    }
    return rows.length;
  }

  /**
   * Sets one actor's reaction (one per actor per message: a new emoji replaces, the same one removes) and tells every
   * socket, unpersisted: the chat's own subscribers move its badges, the rest update the sidebar row and the
   * notification centre. ref defaults to the newest user message (the agent's react tool).
   */
  async react(sessionId: string, emoji: string, by: ReactionActor, on: boolean, target?: string): Promise<{ ref: string | null; changed: boolean; on: boolean }> {
    const entries = await this.harness.session(sessionId).messages();
    const ref = target ?? latestUserRef(entries);
    if (!ref) return { ref: null, changed: false, on: false };
    const result = this.reactions.set(sessionId, ref, emoji, by, on);
    if (result.changed) this.broadcast("reaction", { sessionId, ...result.reaction, on: result.on, previous: result.previous, latest: this.reactions.preview(sessionId, entries) }, false);
    return { ref, changed: result.changed, on: result.on };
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
        const skill = this.skills.list().find((entry) => entry.name === mention.value);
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
    if (ask) this.pendingAsks.set(sessionId, { taskId, ask });
    else this.pendingAsks.delete(sessionId);
    this.broadcastSession(sessionId, ask ? "ask.pending" : "ask.settled", { sessionId, ask }, false);
    this.broadcast("session.needs", { sessionId, needs: ask?.question ?? null }, false);
  }

  async answerAsk(sessionId: string, answer: string): Promise<{ answered: boolean }> {
    const pending = this.pendingAsks.get(sessionId);
    if (!pending) throw new Error("no_pending_ask");
    const pi = await this.harness.pi();
    const result = await pi.signal(pending.taskId, OwnerAnswer, "answer", { answer }, BACKGROUND_CONTEXT);
    return { answered: result === "delivered" || result === "duplicate" };
  }

  private sendWs(ws: WebSocket, frame: ServerFrame): void {
    try {
      ws.send(JSON.stringify(frame));
    } catch {
      return;
    }
  }

  private broadcast(event: string, payload: unknown, persist = true): void {
    const seq = persist ? this.recordEvent(null, event, payload) : this.latestEventSeq();
    const encoded = JSON.stringify({ type: "event", seq, event, payload: this.publicPayload(payload) } satisfies ServerFrame);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(encoded);
      } catch {
        continue;
      }
    }
  }

  private broadcastSession(
    sessionId: string,
    event: string,
    payload: unknown,
    persist = true,
  ): void {
    const seq = persist ? this.recordEvent(sessionId, event, payload) : this.latestEventSeq();
    const encoded = JSON.stringify({ type: "event", seq, event, payload: this.publicPayload(payload) } satisfies ServerFrame);
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (att && att.sessionId !== sessionId) continue;
      try {
        ws.send(encoded);
      } catch {
        continue;
      }
    }
  }
}
