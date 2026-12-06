import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  SystemEntry,
  type ConversationView,
  type ConversationWatch,
  type InboxItem,
} from "@earendil-works/pi-durable";
import { ROOT_SESSION, type PiHarness } from "agents/harness/pi";
import type {
  AppEvent,
  AssistantMessage,
  ChatEvent,
  ChatSnapshot,
  ChatUpdate,
  EntryRecord,
  LiveState,
} from "@tock/protocol";
import { isThreadId, type ThreadIds } from "../channels/threads.js";
import type { ChatLog, ChatPatch } from "../runtime/chatlog.js";
import type { ExecutionGuards } from "../runtime/guards.js";
import type { StepLog } from "../runtime/steps.js";
import type { QueuedSend } from "../types.js";
import {
  encodeChunk,
  encodeChunkPreSerialized,
  readAttachment,
  safeSend,
  writeAttachment,
  type ChatSubscribePayload,
  type RpcRequestId,
} from "../ws/rpc.js";

/** Coalesce streaming text deltas so bursts emit at most one frame per window with the newest text. */
export const STREAMING_WINDOW_MS = 50;

export const publicEntries = (entries: readonly { readonly id: unknown }[]): readonly EntryRecord[] =>
  entries
    .filter((entry) => !SystemEntry.is(entry as Parameters<typeof SystemEntry.is>[0]))
    .map((entry) => ({ ...entry, id: String(entry.id) }) as EntryRecord);

export const loggedLive = (live: LiveState | null): LiveState | null => {
  if (live === null) return null;
  const run = live.run === undefined ? undefined : { ...live.run, taskId: String(live.run.taskId) };
  const withRun = run === undefined ? live : { ...live, run };
  if (withRun.generation?.message === undefined) return withRun;
  const { message: _message, ...generation } = withRun.generation;
  return { ...withRun, generation };
};

export const inputText = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .map((part) => (part && typeof part === "object" && part.type === "text" ? String(part.text) : ""))
          .join("")
      : "";

export const liveMarker = (logged: LiveState | null): string => {
  const toolSig = (logged?.tools ?? []).map((slot) => `${slot.callId}:${slot.status}`).join(",");
  const retrySig = logged?.generation?.retry?.error ?? null;
  return JSON.stringify([logged?.run !== undefined, logged?.runFailure?.reason ?? null, toolSig, retrySig]);
};

export interface SessionStreamDeps {
  readonly ctx: DurableObjectState;
  readonly harness: PiHarness;
  readonly threads: ThreadIds;
  readonly chatLog: ChatLog;
  readonly steps: StepLog;
  readonly guards: ExecutionGuards;
  readonly runningSessions: Set<string>;
  readonly queuedSessions: Set<string>;
  readonly onRunView: (sessionId: string, value: ConversationView) => void;
  readonly onPlaced?: (sessionId: string, operationId: string) => void;
  readonly publicPayload: (payload: unknown) => unknown;
  readonly warn: (key: string, message: string, cause: unknown) => void;
}

export class SessionStreamHub {
  private readonly activeWatches = new Map<string, ConversationWatch>();
  private readonly watchStarting = new Map<string, Promise<void>>();
  private readonly revisions = new Map<string, number>();
  private readonly liveSent = new Map<string, string>();
  private readonly streamingSent = new Map<string, string>();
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
  private seededFromSockets = false;
  private appSeq = 0;

  constructor(private readonly deps: SessionStreamDeps) {}

  private seedFromSockets(): void {
    if (this.seededFromSockets) return;
    this.seededFromSockets = true;
    for (const ws of this.deps.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      for (const sub of attachment.chatSubs) {
        const curRev = this.revisions.get(sub.threadId) ?? 0;
        if (sub.seenRev > curRev) this.revisions.set(sub.threadId, sub.seenRev);
        if (sub.seenSeq > 0) {
          let stream = this.deps.chatLog.stream(sub.threadId);
          let guard = 0;
          while (stream.seq < sub.seenSeq && guard < 1024) {
            this.deps.chatLog.ephemeral(sub.threadId, {});
            stream = this.deps.chatLog.stream(sub.threadId);
            guard += 1;
          }
        }
      }
    }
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

  watchers(): number {
    return this.deps.ctx.getWebSockets().length;
  }

  viewed(sessionId: string): boolean {
    const threadId = this.deps.threads.thread(sessionId);
    for (const ws of this.deps.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      if (attachment.chatSubs.some((sub) => sub.threadId === threadId)) return true;
    }
    return false;
  }

  async ensureSessionWatch(sessionId: string): Promise<void> {
    if (this.activeWatches.has(sessionId)) return;
    const inflight = this.watchStarting.get(sessionId);
    if (inflight) return inflight;
    const task = (async () => {
      const watch = await this.deps.harness.session(sessionId).watch();
      this.activeWatches.set(sessionId, watch);
      watch.start(async (call) => {
        if (call.kind === "value") {
          try {
            await this.onView(sessionId, call.value);
            this.deps.onRunView(sessionId, call.value);
          } catch (cause) {
            this.deps.warn(`watch:${sessionId}`, `onView failed for session ${sessionId}`, cause);
            this.change(
              this.deps.threads.thread(sessionId),
              { error: cause instanceof Error ? cause.message : String(cause) },
              undefined,
              true,
            );
          }
        } else {
          this.activeWatches.delete(sessionId);
          this.change(this.deps.threads.thread(sessionId), { error: String(call.error) }, undefined, true);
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

  async stopSessionWatch(sessionId: string): Promise<void> {
    const watch = this.activeWatches.get(sessionId);
    if (!watch) return;
    this.activeWatches.delete(sessionId);
    await watch.stop().catch((cause) => this.deps.warn(`watch-stop:${sessionId}`, "watch.stop failed", cause));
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
    const threadId = this.deps.threads.thread(sessionId);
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
      if (hasAssistant) this.deps.guards.noteSpoke(sessionId);
    }
    const streamingMsg = live?.generation?.message ?? null;
    if (streamingMsg && inputText(streamingMsg.content).trim().length > 0) {
      this.deps.guards.noteSpoke(sessionId);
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

  queueStreaming(threadId: string, message: AssistantMessage | null): void {
    const pending = this.streamingPending.get(threadId);
    if (pending) {
      pending.message = message;
      return;
    }
    if (message === null && this.streamingSent.get(threadId) === "null") return;
    if (message !== null && this.streamingSent.get(threadId) === JSON.stringify(message)) return;
    this.seedFromSockets();
    if (message === null) {
      this.streamingSent.set(threadId, "null");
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
    this.streamingSent.set(threadId, JSON.stringify(pending.message));
    this.seedFromSockets();
    const rev = (this.revisions.get(threadId) ?? 0) + 1;
    this.revisions.set(threadId, rev);
    this.broadcastChatEvent(threadId, {
      type: "streaming",
      seq: this.deps.chatLog.stream(threadId).seq,
      rev,
      message: pending.message,
    });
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
    const threadId = this.deps.threads.thread(sessionId);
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
    const appEvent: AppEvent = {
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

  broadcastChatEvent(threadId: string, event: ChatEvent, durable = false): void {
    let encodedValues: string | undefined;
    for (const ws of this.deps.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      let dirty = false;
      const nextSubs = attachment.chatSubs.map((sub) => {
        if (sub.threadId !== threadId) return sub;
        const subKey = `${String(sub.requestId)}:${threadId}`;
        if (event.type === "update") {
          const prevSeq = Math.max(sub.seenSeq, this.getSeen(this.socketSeenSeq, ws, subKey));
          if (event.seq <= prevSeq) return sub;
          encodedValues ??= JSON.stringify([event]);
          safeSend(ws, encodeChunkPreSerialized(sub.requestId, encodedValues));
          this.setSeen(this.socketSeenSeq, ws, subKey, event.seq);
          if (durable) {
            dirty = true;
            return { ...sub, seenSeq: event.seq };
          }
          return sub;
        }
        if (event.type === "streaming") {
          const prevRev = Math.max(sub.seenRev, this.getSeen(this.socketSeenRev, ws, subKey));
          if (event.rev <= prevRev) return sub;
          encodedValues ??= JSON.stringify([event]);
          safeSend(ws, encodeChunkPreSerialized(sub.requestId, encodedValues));
          this.setSeen(this.socketSeenRev, ws, subKey, event.rev);
          return sub;
        }
        return sub;
      });
      if (dirty) writeAttachment(ws, { ...attachment, chatSubs: nextSubs });
    }
  }

  subscribeEvents(ws: WebSocket, requestId: RpcRequestId): void {
    const attachment = readAttachment(ws);
    if (attachment.appSubIds.includes(requestId)) return;
    writeAttachment(ws, { ...attachment, appSubIds: [...attachment.appSubIds, requestId] });
  }

  unsubscribeSocket(ws: WebSocket, requestId: RpcRequestId): void {
    const attachment = readAttachment(ws);
    const chatSubs = attachment.chatSubs.filter((sub) => sub.requestId !== requestId);
    const appSubIds = attachment.appSubIds.filter((id) => id !== requestId);
    if (chatSubs.length !== attachment.chatSubs.length || appSubIds.length !== attachment.appSubIds.length) {
      writeAttachment(ws, { ...attachment, chatSubs, appSubIds });
    }
  }

  async subscribeChat(ws: WebSocket, requestId: RpcRequestId, payload: ChatSubscribePayload): Promise<void> {
    this.seedFromSockets();
    const asked = payload.sessionId ?? ROOT_SESSION;
    const threadId = isThreadId(asked) ? asked : (this.deps.threads.threadOfSession(asked) ?? asked);
    const session = this.deps.threads.session(threadId);
    const resumed =
      payload.streamId !== undefined &&
      payload.seq !== undefined &&
      this.deps.chatLog.replayable(threadId, payload.streamId, payload.seq);
    const snapshot = resumed ? undefined : await this.snapshotFor(threadId);
    const from = resumed ? payload.seq! : snapshot!.seq;
    const updates = this.deps.chatLog.after(threadId, from);
    const head: ChatEvent[] = snapshot === undefined ? [] : [snapshot];
    const lastSeq = updates.at(-1)?.seq ?? from;
    const seenRev = snapshot?.rev ?? 0;

    const subKey = `${String(requestId)}:${threadId}`;
    this.setSeen(this.socketSeenSeq, ws, subKey, lastSeq);
    this.setSeen(this.socketSeenRev, ws, subKey, seenRev);

    const attachment = readAttachment(ws);
    const chatSubs = [
      ...attachment.chatSubs.filter((sub) => sub.requestId !== requestId),
      { requestId, threadId, seenSeq: lastSeq, seenRev },
    ];
    writeAttachment(ws, { ...attachment, chatSubs });

    const initial: ChatEvent[] = [...head, ...updates, { type: "synced", seq: lastSeq }];
    safeSend(ws, encodeChunk(requestId, initial));

    if (session !== undefined && (this.deps.runningSessions.has(session) || snapshot?.live?.run !== undefined)) {
      await this.ensureSessionWatch(session);
    }
  }

  async snapshotFor(threadId: string): Promise<ChatSnapshot> {
    this.seedFromSockets();
    const session = this.deps.threads.session(threadId);
    const stream = this.deps.chatLog.stream(threadId);
    const [live, rawEntries, queued] =
      session === undefined
        ? [null, [] as readonly { readonly id: unknown }[], [] as QueuedSend[]]
        : await Promise.all([
            this.conversationDoc(session, "pi.live").then((doc) => (doc as LiveState | undefined) ?? null),
            this.deps.harness.session(session).messages(),
            this.queuedSends(session),
          ]);
    const entries = publicEntries(rawEntries);
    const streaming = live?.generation?.message ?? null;
    const logged = loggedLive(live);
    this.deps.chatLog.markSent(threadId, entries.at(-1)?.id);
    this.lastProcessedRaw.delete(threadId);
    this.liveSent.set(threadId, liveMarker(logged));
    this.streamingSent.set(threadId, JSON.stringify(streaming));
    return {
      type: "snapshot",
      streamId: stream.streamId,
      seq: stream.seq,
      entries,
      live: logged,
      streaming,
      rev: this.revisions.get(threadId) ?? 0,
      steps: session === undefined ? [] : Object.values(this.deps.steps.list(session)),
      queued,
      placed: [],
    };
  }
}
