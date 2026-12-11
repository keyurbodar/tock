import type { DomainRuntime } from "../platform/DomainRuntime.js";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationView, ConversationWatch, InboxItem } from "@earendil-works/pi-durable";
import { ROOT_SESSION, type PiHarness } from "agents/harness/pi";
import { entryWindow, omitToolBodies } from "@kiko/protocol";
import type {
  AssistantMessage,
  ChatEvent,
  ChatSnapshot,
  ChatUpdate,
  EntryRecord,
  LiveState,
} from "@kiko/protocol";
import { isThreadId, type Threads } from "../channels/Threads.js";
import type { ChatLog, ChatPatch } from "../runtime/chatlog.js";
import type { Guards } from "../runtime/Guards.js";
import type { StepLog } from "../runtime/steps.js";
import type { QueuedSend } from "../types.js";
import {
  blockLengthsOf,
  computeStreamingDiff,
  inputText,
  liveMarker,
  loggedLive,
  publicEntries,
  type StreamingEmitted,
} from "./stream-diff.js";
import {
  encodeChunk,
  encodeChunkPreSerialized,
  readAttachment,
  safeSend,
  writeAttachment,
  type ChatSubscribePayload,
  type RpcRequestId,
} from "./ws-codec.js";

export { computeStreamingDiff, inputText, publicEntries };

/** Coalesce streaming text deltas so bursts emit at most one frame per window with the newest text. */
const STREAMING_WINDOW_MS = 50;

export interface SessionStreamDeps {
  readonly domain: DomainRuntime;
  readonly ctx: DurableObjectState;
  readonly harness: PiHarness;
  readonly threads: Threads["Service"];
  readonly chatLog: ChatLog;
  readonly steps: StepLog;
  readonly guards: Guards["Service"];
  readonly runningSessions: Set<string>;
  readonly queuedSessions: Set<string>;
  readonly onRunView: (sessionId: string, value: ConversationView) => void;
  readonly onPlaced?: (sessionId: string, operationId: string) => void;
  readonly publicPayload: (payload: unknown) => unknown;
  readonly warn: (key: string, message: string, cause: unknown) => void;
}

export class SessionStreamHub {
  private readonly activeWatches = new Map<string, ConversationWatch>();
  private readonly closedWatches = new WeakSet<ConversationWatch>();
  private readonly watchStarting = new Map<string, Promise<void>>();
  private readonly revisions = new Map<string, number>();
  private readonly liveSent = new Map<string, string>();
  private readonly streamingEmitted = new Map<string, StreamingEmitted>();
  private readonly liveTimestamps = new Map<string, number>();
  private readonly submissionIds = new Map<string, string | null>();
  private readonly streamingPending = new Map<
    string,
    { message: AssistantMessage | null; timer: ReturnType<typeof setTimeout> | undefined }
  >();
  private readonly queuedSent = new Map<string, string>();
  private readonly ephemeralSentEntry = new Map<string, string>();
  private readonly lastViewEntries = new Map<string, { raw: readonly unknown[]; pub: readonly EntryRecord[] }>();
  private readonly lastProcessedRaw = new Map<string, readonly unknown[]>();
  private readonly socketSeenRev = new WeakMap<WebSocket, Map<string, number>>();
  private readonly socketSeenSeq = new WeakMap<WebSocket, Map<string, number>>();
  private readonly pendingSubscribes = new WeakMap<WebSocket, Set<RpcRequestId>>();
  private seededFromSockets = false;
  private appSeq = 0;

  constructor(private readonly deps: SessionStreamDeps) {}

  private markPendingSubscribe(ws: WebSocket, requestId: RpcRequestId): void {
    const set = this.pendingSubscribes.get(ws) ?? new Set<RpcRequestId>();
    this.pendingSubscribes.set(ws, set);
    set.add(requestId);
  }
  private clearPendingSubscribe(ws: WebSocket, requestId: RpcRequestId): void { this.pendingSubscribes.get(ws)?.delete(requestId); }
  private isPendingSubscribe(ws: WebSocket, requestId: RpcRequestId): boolean { return this.pendingSubscribes.get(ws)?.has(requestId) ?? false; }

  private seedFromSockets(): void {
    if (this.seededFromSockets) return;
    this.seededFromSockets = true;
    for (const ws of this.deps.ctx.getWebSockets()) {
      for (const sub of readAttachment(ws).chatSubs) {
        const curRev = this.revisions.get(sub.threadId) ?? 0;
        if (sub.seenRev > curRev) this.revisions.set(sub.threadId, sub.seenRev);
        if (sub.seenSeq > 0) this.deps.chatLog.advanceSeq(sub.threadId, sub.seenSeq);
      }
    }
  }

  /**
   * Re-attaches watches for every thread subscribed on hibernated WebSockets and reconciles
   * their current SQLite/pi state so clients never stay stuck after DO hibernation or eviction.
   */
  async restoreSubscribedWatches(): Promise<void> {
    this.seedFromSockets();
    const subscribed = new Map<string, boolean>();
    for (const ws of this.deps.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      for (const sub of attachment.chatSubs) {
        subscribed.set(sub.threadId, (subscribed.get(sub.threadId) ?? false) || sub.seenSeq > 0);
      }
    }
    await Promise.allSettled(
      [...subscribed.entries()].map(async ([threadId, hadSeenSeq]) => {
        const sessionId = this.deps.domain.runSync(this.deps.threads.session(threadId));
        if (!sessionId) return;
        try {
          await this.ensureSessionWatch(sessionId, { reconcileInitial: true });
          if (hadSeenSeq && !this.deps.runningSessions.has(sessionId)) {
            this.announce("session.status", { sessionId, busy: false });
          }
        } catch (cause) {
          this.deps.warn(`restoreWatch:${sessionId}`, `failed to restore watch for ${sessionId}`, cause);
        }
      }),
    );
  }

  private getSeen(store: WeakMap<WebSocket, Map<string, number>>, ws: WebSocket, key: string): number {
    return store.get(ws)?.get(key) ?? 0;
  }

  private setSeen(store: WeakMap<WebSocket, Map<string, number>>, ws: WebSocket, key: string, value: number): void {
    let map = store.get(ws);
    if (!map) {
      map = new Map<string, number>();
      store.set(ws, map);
    }
    map.set(key, value);
  }

  clearLiveSent(threadId: string): void {
    this.liveSent.delete(threadId);
  }

  /**
   * Drops every per-thread stream cache for a session. Call when the watch
   * stops with nobody viewing (idle/unsubscribed) and on thread deletion, so
   * a later re-watch recomputes from durable ChatLog/pi state instead of
   * trusting stale in-memory baselines. Cache keys are thread ids, but some
   * paths key by the raw session id when no thread row exists, so both keys
   * are cleared. `submissionIds` is keyed by submission id (a pure cache),
   * so it is cleared wholesale.
   */
  releaseThreadState(sessionId: string): void {
    const threadId = isThreadId(sessionId)
      ? sessionId
      : (this.deps.domain.runSync(this.deps.threads.threadOfSession(sessionId)) ?? sessionId);
    for (const key of new Set([sessionId, threadId])) {
      this.revisions.delete(key);
      this.liveSent.delete(key);
      this.streamingEmitted.delete(key);
      this.liveTimestamps.delete(key);
      this.queuedSent.delete(key);
      this.ephemeralSentEntry.delete(key);
      this.lastProcessedRaw.delete(key);
      this.lastViewEntries.delete(key);
      const pending = this.streamingPending.get(key);
      if (pending?.timer !== undefined) clearTimeout(pending.timer);
      this.streamingPending.delete(key);
    }
    this.submissionIds.clear();
  }

  watchers(): number {
    return this.deps.ctx.getWebSockets().length;
  }

  viewed(sessionId: string): boolean {
    const threadId = this.deps.domain.runSync(this.deps.threads.threadOfSession(sessionId)) ?? sessionId;
    for (const ws of this.deps.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      if (attachment.chatSubs.some((sub) => sub.threadId === threadId)) return true;
    }
    return false;
  }

  private async reconcileView(sessionId: string, value: ConversationView): Promise<void> {
    try {
      await this.onView(sessionId, value);
      this.deps.onRunView(sessionId, value);
    } catch (cause) {
      this.deps.warn(`watch:${sessionId}`, `onView failed for session ${sessionId}`, cause);
      this.change(
        this.deps.domain.runSync(this.deps.threads.threadOfSession(sessionId)) ?? sessionId,
        { error: cause instanceof Error ? cause.message : String(cause) },
        undefined,
        true,
      );
    }
  }

  private isWatchOpen(watch: ConversationWatch | undefined): watch is ConversationWatch {
    return watch !== undefined && !this.closedWatches.has(watch);
  }

  async ensureSessionWatch(sessionId: string, opts?: { readonly reconcileInitial?: boolean }): Promise<void> {
    const existing = this.activeWatches.get(sessionId);
    if (existing) {
      if (this.isWatchOpen(existing)) {
        if (opts?.reconcileInitial) await this.reconcileView(sessionId, existing.value);
        return;
      }
      this.activeWatches.delete(sessionId);
    }
    const inflight = this.watchStarting.get(sessionId);
    if (inflight) {
      await inflight;
      if (opts?.reconcileInitial) {
        const current = this.activeWatches.get(sessionId);
        if (this.isWatchOpen(current)) await this.reconcileView(sessionId, current.value);
      }
      return;
    }
    const task = (async () => {
      const watch = await this.deps.harness.session(sessionId).watch();
      this.activeWatches.set(sessionId, watch);
      void watch.closed.then((end) => {
        this.closedWatches.add(watch);
        if (this.activeWatches.get(sessionId) === watch) {
          this.activeWatches.delete(sessionId);
        }
        if (end.kind !== "stopped" && (this.deps.runningSessions.has(sessionId) || this.viewed(sessionId))) {
          void this.ensureSessionWatch(sessionId, { reconcileInitial: true }).catch((cause) =>
            this.deps.warn(`watch-rearm:${sessionId}`, `failed to re-arm closed watch for ${sessionId}`, cause),
          );
        }
      });
      watch.start(async (call) => {
        if (call.kind === "value") {
          await this.reconcileView(sessionId, call.value);
        } else {
          this.closedWatches.add(watch);
          if (this.activeWatches.get(sessionId) === watch) {
            this.activeWatches.delete(sessionId);
          }
          void watch.stop().catch(() => undefined);
          this.change(this.deps.domain.runSync(this.deps.threads.threadOfSession(sessionId)) ?? sessionId, { error: String(call.error) }, undefined, true);
          if (this.deps.runningSessions.has(sessionId) || this.viewed(sessionId)) {
            void this.ensureSessionWatch(sessionId, { reconcileInitial: true }).catch((cause) =>
              this.deps.warn(`watch-rearm:${sessionId}`, `failed to re-arm watch for ${sessionId}`, cause),
            );
          }
        }
      });
    })();
    this.watchStarting.set(sessionId, task);
    try {
      await task;
    } finally {
      this.watchStarting.delete(sessionId);
    }
    if (opts?.reconcileInitial) {
      const attached = this.activeWatches.get(sessionId);
      if (this.isWatchOpen(attached)) await this.reconcileView(sessionId, attached.value);
    }
  }

  async stopSessionWatch(sessionId: string): Promise<void> {
    const watch = this.activeWatches.get(sessionId);
    if (watch) {
      this.activeWatches.delete(sessionId);
      await watch.stop().catch((cause) => this.deps.warn(`watch-stop:${sessionId}`, "watch.stop failed", cause));
    }
    // Callers only stop watches when idle/unsubscribed; drop the per-thread
    // caches so nothing stale survives into the next watch.
    this.releaseThreadState(sessionId);
  }

  change(threadId: string, patch: ChatPatch, sentEntry?: string, durable = false): ChatUpdate | null {
    if (Object.values(patch).every((value) => value === undefined)) return null;
    this.seedFromSockets();
    const update = durable
      ? this.deps.chatLog.append(threadId, patch, sentEntry)
      : this.deps.chatLog.ephemeral(threadId, patch);
    this.broadcastChatEvent(threadId, update, durable);
    return update;
  }

  async onView(sessionId: string, view: ConversationView): Promise<void> {
    // Read path: never create a phantom thread row for a session that has no
    // mapping (e.g. the triage conversation); key caches by the raw id then.
    const threadId = this.deps.domain.runSync(this.deps.threads.threadOfSession(sessionId)) ?? sessionId;
    const stream = this.deps.chatLog.stream(threadId);
    const live = (view.docs["pi.live"] as LiveState | undefined) ?? null;
    const logged = loggedLive(live);
    const settled = live?.run === undefined;

    const cached = this.lastViewEntries.get(threadId);
    const sameRaw = cached !== undefined && cached.raw === view.entries;
    const entries = sameRaw ? cached.pub : publicEntries(view.entries);
    if (!sameRaw) {
      this.lastViewEntries.set(threadId, { raw: view.entries, pub: entries });
    }

    let fresh: readonly EntryRecord[];
    if (sameRaw && !settled && this.lastProcessedRaw.get(threadId) === view.entries) {
      fresh = [];
    } else if (settled) {
      const durableSeen =
        stream.sentEntry === null ? -1 : entries.findIndex((entry) => entry.id === stream.sentEntry);
      fresh = entries.slice(durableSeen + 1);
    } else {
      const ephId = this.ephemeralSentEntry.get(threadId) ?? stream.sentEntry;
      const ephSeen = ephId === null ? -1 : entries.findIndex((entry) => entry.id === ephId);
      fresh = entries.slice(ephSeen + 1);
    }

    const marker = liveMarker(logged);
    const liveChanged = this.liveSent.get(threadId) !== marker;
    if (liveChanged) this.liveSent.set(threadId, marker);

    const steps =
      "pi.live" in view.docs
        ? this.deps.steps.observe(sessionId, view.docs["pi.live"] as Parameters<StepLog["observe"]>[1])
        : [];

    const placed: { operationId: string; entryId: string }[] = [];
    if (fresh.length > 0) {
      const freshIds = new Set(fresh.map((entry) => entry.id));
      const runInputs = (live?.run as { inputs?: readonly number[] } | undefined)?.inputs ?? [];
      if (runInputs.length > 0) {
        const storage = await this.deps.harness.storage();
        for (const subId of runInputs) {
          const sub = await storage.submission(subId as never, BACKGROUND_CONTEXT);
          if (sub?.requestId && "entry" in sub && sub.entry !== undefined && freshIds.has(String(sub.entry))) {
            placed.push({ operationId: sub.requestId, entryId: String(sub.entry) });
            this.deps.onPlaced?.(sessionId, sub.requestId);
          }
        }
      }
    }

    const queued = "pi.inbox" in view.docs ? await this.queuedSends(sessionId, view.docs["pi.inbox"]) : undefined;
    const queuedJson = queued === undefined ? undefined : JSON.stringify(queued);
    const queuedChanged = queuedJson !== undefined && this.queuedSent.get(threadId) !== queuedJson;
    if (queuedChanged) this.queuedSent.set(threadId, queuedJson!);

    const lastFreshId = fresh.at(-1)?.id;
    const durableCommit = settled && fresh.length > 0;
    if (durableCommit) {
      this.ephemeralSentEntry.delete(threadId);
      this.lastProcessedRaw.delete(threadId);
    } else {
      if (lastFreshId !== undefined) this.ephemeralSentEntry.set(threadId, lastFreshId);
      if (!settled) this.lastProcessedRaw.set(threadId, view.entries);
    }

    if (fresh.length) {
      const hasAssistant = fresh.some((entry) =>
        (entry.model ?? []).some((m) => m.role === "assistant" && inputText(m.content).trim().length > 0),
      );
      if (hasAssistant) this.deps.domain.runSync(this.deps.guards.noteSpoke(sessionId));
    }
    const streamingMsg = this.stampLiveMessage(threadId, live?.generation?.message ?? null);
    if (streamingMsg && inputText(streamingMsg.content).trim().length > 0) {
      this.deps.domain.runSync(this.deps.guards.noteSpoke(sessionId));
    }

    if (this.streamingPending.has(threadId) && (fresh.length > 0 || (liveChanged && (logged === null || logged.run === undefined)))) {
      this.flushStreaming(threadId);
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
      durableCommit ? lastFreshId : undefined,
      durableCommit,
    );
    this.queueStreaming(threadId, streamingMsg);
  }

  private stampLiveMessage(threadId: string, message: AssistantMessage | null): AssistantMessage | null {
    if (message === null) {
      this.liveTimestamps.delete(threadId);
      return null;
    }
    if (message.timestamp !== undefined) {
      this.liveTimestamps.set(threadId, message.timestamp);
      return message;
    }
    const existing = this.liveTimestamps.get(threadId);
    const timestamp = existing ?? Date.now();
    if (existing === undefined) this.liveTimestamps.set(threadId, timestamp);
    return { ...message, timestamp };
  }

  queueStreaming(threadId: string, rawMessage: AssistantMessage | null): void {
    const message = this.stampLiveMessage(threadId, rawMessage);
    if (message === null) {
      const pending = this.streamingPending.get(threadId);
      if (pending) {
        if (pending.timer !== undefined) clearTimeout(pending.timer);
        this.streamingPending.delete(threadId);
      }
      if (this.streamingEmitted.get(threadId)?.message === null) return;
      this.seedFromSockets();
      this.streamingEmitted.set(threadId, { message: null, blockLengths: [] });
      const rev = (this.revisions.get(threadId) ?? 0) + 1;
      this.revisions.set(threadId, rev);
      this.broadcastChatEvent(threadId, {
        type: "streaming",
        seq: this.deps.chatLog.stream(threadId).seq,
        rev,
        message: null,
      });
      return;
    }
    const pending = this.streamingPending.get(threadId);
    if (pending) {
      pending.message = message;
      return;
    }
    if (computeStreamingDiff(this.streamingEmitted.get(threadId), message).kind === "same") return;
    this.seedFromSockets();
    const held = { message, timer: undefined as ReturnType<typeof setTimeout> | undefined };
    this.streamingPending.set(threadId, held);
    held.timer = setTimeout(() => this.emitStreaming(threadId), STREAMING_WINDOW_MS);
  }

  flushStreaming(threadId: string): void {
    const pending = this.streamingPending.get(threadId);
    if (!pending) return;
    if (pending.timer !== undefined) clearTimeout(pending.timer);
    this.emitStreaming(threadId);
  }

  private emitStreaming(threadId: string): void {
    const pending = this.streamingPending.get(threadId);
    if (!pending) return;
    this.streamingPending.delete(threadId);
    if (pending.message === null) {
      if (this.streamingEmitted.get(threadId)?.message === null) return;
      this.streamingEmitted.set(threadId, { message: null, blockLengths: [] });
      this.seedFromSockets();
      const rev = (this.revisions.get(threadId) ?? 0) + 1;
      this.revisions.set(threadId, rev);
      this.broadcastChatEvent(threadId, {
        type: "streaming",
        seq: this.deps.chatLog.stream(threadId).seq,
        rev,
        message: null,
      });
      return;
    }
    const diff = computeStreamingDiff(this.streamingEmitted.get(threadId), pending.message);
    if (diff.kind === "same") return;
    this.streamingEmitted.set(threadId, {
      message: pending.message,
      blockLengths: blockLengthsOf(pending.message),
    });
    this.seedFromSockets();
    const rev = (this.revisions.get(threadId) ?? 0) + 1;
    this.revisions.set(threadId, rev);
    this.broadcastChatEvent(
      threadId,
      diff.kind === "append"
        ? {
            type: "streaming",
            seq: this.deps.chatLog.stream(threadId).seq,
            rev,
            append: diff.append,
          }
        : {
            type: "streaming",
            seq: this.deps.chatLog.stream(threadId).seq,
            rev,
            message: pending.message,
          },
    );
  }

  async conversationDoc(sessionId: string, kind: string): Promise<unknown> {
    const conversationId = (await this.deps.harness.conversation(sessionId)).id;
    const storage = await this.deps.harness.storage();
    const record = await storage.findDocument(
      { kind, scope: { kind: "conversation", conversationId } },
      "current",
      BACKGROUND_CONTEXT,
    );
    return record ? (await storage.document(record.id, "current", BACKGROUND_CONTEXT))?.value : undefined;
  }

  async queuedSends(sessionId: string, inbox?: unknown): Promise<QueuedSend[]> {
    const items =
      ((inbox ?? (await this.conversationDoc(sessionId, "pi.inbox"))) as { items?: InboxItem[] } | undefined)?.items?.filter(
        (item) => item.mode !== "write",
      ) ?? [];
    if (items.length === 0) return [];
    const storage = await this.deps.harness.storage();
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

  async announceQueue(sessionId: string): Promise<QueuedSend[]> {
    const threadId = this.deps.domain.runSync(this.deps.threads.threadOfSession(sessionId)) ?? sessionId;
    const queued = await this.queuedSends(sessionId);
    const had = this.deps.queuedSessions.has(sessionId);
    if (queued.length > 0) this.deps.queuedSessions.add(sessionId);
    else this.deps.queuedSessions.delete(sessionId);
    const queuedJson = JSON.stringify(queued);
    if ((had || queued.length > 0) && this.queuedSent.get(threadId) !== queuedJson) {
      this.queuedSent.set(threadId, queuedJson);
      this.change(threadId, { queued });
    }
    return queued;
  }

  announce(event: string, payload: unknown): void {
    this.appSeq += 1;
    const normalized = this.deps.publicPayload(payload);
    const appEvent = {
      seq: this.appSeq,
      event,
      payload: normalized === undefined ? null : normalized,
    };
    let encodedValues: string | undefined;
    for (const ws of this.deps.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      if (attachment.appSubIds.length === 0) continue;
      encodedValues ??= JSON.stringify([appEvent]);
      for (const requestId of attachment.appSubIds) {
        safeSend(ws, encodeChunkPreSerialized(requestId, encodedValues));
      }
    }
  }

  broadcastChatEvent(threadId: string, event: ChatEvent, _durable = false): void {
    this.seedFromSockets();
    let encodedValues: string | undefined;
    for (const ws of this.deps.ctx.getWebSockets()) {
      try {
        const attachment = readAttachment(ws);
        let dirty = false;
        const nextSubs = attachment.chatSubs.map((sub) => {
          if (sub.threadId !== threadId) return sub;
          const subKey = `${String(sub.requestId)}:${threadId}`;
          if (event.type === "update") {
            const prevSeq = Math.max(sub.seenSeq, this.getSeen(this.socketSeenSeq, ws, subKey));
            if (event.seq <= prevSeq) return sub;
            encodedValues ??= JSON.stringify([event]);
            // Only advance the seen cursor (in memory or persisted) once the
            // frame actually went out; a failed send must be retried later.
            if (!safeSend(ws, encodeChunkPreSerialized(sub.requestId, encodedValues))) return sub;
            this.setSeen(this.socketSeenSeq, ws, subKey, event.seq);
            dirty = true;
            const latestRev = Math.max(sub.seenRev, this.getSeen(this.socketSeenRev, ws, subKey));
            return { ...sub, seenSeq: event.seq, seenRev: latestRev };
          }
          if (event.type === "streaming") {
            const prevRev = Math.max(sub.seenRev, this.getSeen(this.socketSeenRev, ws, subKey));
            if (event.rev <= prevRev) return sub;
            encodedValues ??= JSON.stringify([event]);
            if (!safeSend(ws, encodeChunkPreSerialized(sub.requestId, encodedValues))) return sub;
            this.setSeen(this.socketSeenRev, ws, subKey, event.rev);
            return sub;
          }
          return sub;
        });
        if (dirty) writeAttachment(ws, { ...attachment, chatSubs: nextSubs });
      } catch (cause) {
        this.deps.warn("broadcast:ws", "per-socket broadcast failed", cause);
      }
    }
  }

  subscribeEvents(ws: WebSocket, requestId: RpcRequestId): void {
    const attachment = readAttachment(ws);
    if (attachment.appSubIds.includes(requestId)) return;
    writeAttachment(ws, { ...attachment, appSubIds: [...attachment.appSubIds, requestId] });
  }

  unsubscribeSocket(ws: WebSocket, requestId: RpcRequestId): string[] {
    this.clearPendingSubscribe(ws, requestId);
    const attachment = readAttachment(ws);
    const removed = attachment.chatSubs.filter((sub) => sub.requestId === requestId).map((sub) => sub.threadId);
    const chatSubs = attachment.chatSubs.filter((sub) => sub.requestId !== requestId);
    const appSubIds = attachment.appSubIds.filter((id) => id !== requestId);
    if (chatSubs.length !== attachment.chatSubs.length || appSubIds.length !== attachment.appSubIds.length) {
      writeAttachment(ws, { ...attachment, chatSubs, appSubIds });
    }
    return removed;
  }

  async subscribeChat(ws: WebSocket, requestId: RpcRequestId, payload: ChatSubscribePayload): Promise<void> {
    this.seedFromSockets();
    this.markPendingSubscribe(ws, requestId);
    try {
      const asked = payload.sessionId ?? ROOT_SESSION;
      const threadId = isThreadId(asked) ? asked : (this.deps.domain.runSync(this.deps.threads.threadOfSession(asked)) ?? asked);
      const session = this.deps.domain.runSync(this.deps.threads.session(threadId));
      const watchWasLive = session === undefined || this.isWatchOpen(this.activeWatches.get(session));

      // Attach the watch BEFORE reading the snapshot so zero commits can slip through between snapshot and live tail.
      // After an eviction the watch first reconciles: whatever pi committed while nothing watched is logged as
      // updates, so the persisted log covers the chat again and a client's cursor can resume from it (contract C4).
      if (session !== undefined && !watchWasLive) {
        await this.ensureSessionWatch(session, { reconcileInitial: true });
        if (!this.isPendingSubscribe(ws, requestId) || ws.readyState !== 1) return;
      }

      const resumed =
        payload.streamId !== undefined &&
        payload.seq !== undefined &&
        this.deps.chatLog.replayable(threadId, payload.streamId, payload.seq);

      const snapshot = resumed ? undefined : await this.snapshotFor(threadId, watchWasLive);
      if (!this.isPendingSubscribe(ws, requestId) || ws.readyState !== 1) return;

      const from = resumed ? payload.seq! : snapshot!.seq;
      const updates = this.deps.chatLog
        .after(threadId, from)
        .map((update) => (update.entries ? { ...update, entries: update.entries.map(omitToolBodies) } : update));
      const head: ChatEvent[] = snapshot === undefined ? [] : [snapshot];
      const lastSeq = updates.at(-1)?.seq ?? from;
      const activeStreaming = resumed ? (this.streamingEmitted.get(threadId)?.message ?? null) : null;
      const currentRev = this.revisions.get(threadId) ?? 0;
      const seenRev = snapshot !== undefined ? snapshot.rev : activeStreaming !== null ? currentRev : 0;

      const resumedStreaming: ChatEvent[] =
        activeStreaming !== null
          ? [{ type: "streaming", seq: lastSeq, rev: currentRev, message: activeStreaming }]
          : [];
      const initial: ChatEvent[] = [...head, ...updates, ...resumedStreaming, { type: "synced", seq: lastSeq }];
      // Only advance seen cursors and persist the attachment once the initial
      // snapshot frame actually went out; a failed send must not make the
      // socket look caught-up on events it never received.
      if (!safeSend(ws, encodeChunk(requestId, initial))) return;

      const subKey = `${String(requestId)}:${threadId}`;
      this.setSeen(this.socketSeenSeq, ws, subKey, lastSeq);
      this.setSeen(this.socketSeenRev, ws, subKey, seenRev);

      const attachment = readAttachment(ws);
      const chatSubs = [
        ...attachment.chatSubs.filter((sub) => sub.requestId !== requestId && sub.threadId !== threadId),
        { requestId, threadId, seenSeq: lastSeq, seenRev },
      ];
      writeAttachment(ws, { ...attachment, chatSubs });

      if (session !== undefined) await this.ensureSessionWatch(session);
    } finally {
      this.clearPendingSubscribe(ws, requestId);
    }
  }

  async snapshotFor(threadId: string, preserveSharedBaselines = false): Promise<ChatSnapshot> {
    this.seedFromSockets();
    const session = this.deps.domain.runSync(this.deps.threads.session(threadId));
    let live: LiveState | null = null;
    let rawEntries: readonly { readonly id: unknown }[] = [];
    let queued: QueuedSend[] = [];
    let stream = this.deps.chatLog.stream(threadId);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const seqBefore = this.deps.chatLog.stream(threadId).seq;
      [live, rawEntries, queued] =
        session === undefined
          ? [null, [] as readonly { readonly id: unknown }[], [] as QueuedSend[]]
          : await Promise.all([
              this.conversationDoc(session, "pi.live").then((doc) => (doc as LiveState | undefined) ?? null).catch(() => null),
              this.deps.harness.session(session).messages().catch(() => [] as readonly { readonly id: unknown }[]),
              this.queuedSends(session).catch(() => [] as QueuedSend[]),
            ]);
      this.flushStreaming(threadId);
      stream = this.deps.chatLog.stream(threadId);
      if (stream.seq === seqBefore) break;
    }

    const entries = publicEntries(rawEntries);
    const window = entryWindow(entries);
    const stamped = this.stampLiveMessage(threadId, live?.generation?.message ?? null);
    const logged = loggedLive(live);
    if (logged === null || logged.run === undefined) {
      this.deps.chatLog.markSent(threadId, entries.at(-1)?.id);
    }

    const hasBaseline = preserveSharedBaselines && this.liveSent.has(threadId);
    const streaming = hasBaseline ? (this.streamingEmitted.get(threadId)?.message ?? stamped) : stamped;
    if (!hasBaseline) {
      this.lastProcessedRaw.delete(threadId);
      this.liveSent.set(threadId, liveMarker(logged));
      this.streamingEmitted.set(threadId, {
        message: streaming,
        blockLengths: streaming ? blockLengthsOf(streaming) : [],
      });
    }
    return {
      type: "snapshot",
      streamId: stream.streamId,
      seq: stream.seq,
      entries: window.entries,
      window: { hasOlder: window.hasOlder, oldestCursor: window.oldestCursor },
      live: logged,
      streaming,
      rev: this.revisions.get(threadId) ?? 0,
      steps: session === undefined ? [] : Object.values(this.deps.steps.list(session)),
      queued,
      placed: [],
    };
  }
}
