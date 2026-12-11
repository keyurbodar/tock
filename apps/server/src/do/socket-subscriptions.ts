import type { ChatEvent } from "@kiko/protocol";
import * as Effect from "effect/Effect";
import { encodeChunk, encodeChunkPreSerialized, readAttachment, safeSend, writeAttachment, type RpcRequestId } from "./ws-codec.js";

/**
 * How far each socket's chat subscriptions have read, in memory: the attachment persists a sequence only when an update
 * went out, so these carry the newest sequence and streaming revision between two persisted cursors.
 */
export interface SocketCursors {
  readonly seenRev: WeakMap<WebSocket, Map<string, number>>;
  readonly seenSeq: WeakMap<WebSocket, Map<string, number>>;
}

const seen = (store: WeakMap<WebSocket, Map<string, number>>, ws: WebSocket, key: string): number => store.get(ws)?.get(key) ?? 0;

const markSeen = (store: WeakMap<WebSocket, Map<string, number>>, ws: WebSocket, key: string, value: number): void => {
  store.set(ws, (store.get(ws) ?? new Map<string, number>()).set(key, value));
};

/** Sends one chat event to one socket's subscriptions of the thread; returns what it threw, if anything. */
function sendToSocket(ws: WebSocket, cursors: SocketCursors, threadId: string, event: ChatEvent, encoded: { values?: string }): unknown {
  try {
    const attachment = readAttachment(ws);
    let dirty = false;
    const nextSubs = attachment.chatSubs.map((sub) => {
      if (sub.threadId !== threadId) return sub;
      const subKey = `${String(sub.requestId)}:${threadId}`;
      if (event.type === "update") {
        const prevSeq = Math.max(sub.seenSeq, seen(cursors.seenSeq, ws, subKey));
        if (event.seq <= prevSeq) return sub;
        encoded.values ??= JSON.stringify([event]);
        // Only advance the seen cursor (in memory or persisted) once the
        // frame actually went out; a failed send must be retried later.
        if (!safeSend(ws, encodeChunkPreSerialized(sub.requestId, encoded.values))) return sub;
        markSeen(cursors.seenSeq, ws, subKey, event.seq);
        dirty = true;
        const latestRev = Math.max(sub.seenRev, seen(cursors.seenRev, ws, subKey));
        return { ...sub, seenSeq: event.seq, seenRev: latestRev };
      }
      if (event.type === "streaming") {
        const prevRev = Math.max(sub.seenRev, seen(cursors.seenRev, ws, subKey));
        if (event.rev <= prevRev) return sub;
        encoded.values ??= JSON.stringify([event]);
        if (!safeSend(ws, encodeChunkPreSerialized(sub.requestId, encoded.values))) return sub;
        markSeen(cursors.seenRev, ws, subKey, event.rev);
        return sub;
      }
      return sub;
    });
    if (dirty) writeAttachment(ws, { ...attachment, chatSubs: nextSubs });
    return undefined;
  } catch (cause) {
    return cause;
  }
}

/** Sends a chat event to every socket subscribed to its thread, past each subscription's cursor. */
export const broadcastChatEvent = Effect.fnUntraced(function* (
  sockets: readonly WebSocket[],
  cursors: SocketCursors,
  threadId: string,
  event: ChatEvent,
  onFailure: (cause: unknown) => Effect.Effect<void>,
) {
  const encoded: { values?: string } = {};
  for (const ws of sockets) {
    const failure = sendToSocket(ws, cursors, threadId, event, encoded);
    if (failure !== undefined) yield* onFailure(failure);
  }
});

/** Records what a new subscription has already read, so the next broadcast starts after it. */
export const markSubscribed = (cursors: SocketCursors, ws: WebSocket, subKey: string, seq: number, rev: number): void => {
  markSeen(cursors.seenSeq, ws, subKey, seq);
  markSeen(cursors.seenRev, ws, subKey, rev);
};

/** Adds an app-event subscription to a socket's attachment. */
export const subscribeAppEvents = (ws: WebSocket, requestId: RpcRequestId, seq: number): void => {
  const attachment = readAttachment(ws);
  if (attachment.appSubIds.includes(requestId)) return;
  writeAttachment(ws, { ...attachment, appSubIds: [...attachment.appSubIds, requestId] });
  safeSend(ws, encodeChunk(requestId, [{ seq, event: "events.subscribed", payload: null }]));
};

/** Drops one subscription (chat or app events) from a socket's attachment; returns the threads it was reading. */
export const unsubscribe = (ws: WebSocket, requestId: RpcRequestId): string[] => {
  const attachment = readAttachment(ws);
  const removed = attachment.chatSubs.filter((sub) => sub.requestId === requestId).map((sub) => sub.threadId);
  const chatSubs = attachment.chatSubs.filter((sub) => sub.requestId !== requestId);
  const appSubIds = attachment.appSubIds.filter((id) => id !== requestId);
  if (chatSubs.length !== attachment.chatSubs.length || appSubIds.length !== attachment.appSubIds.length) {
    writeAttachment(ws, { ...attachment, chatSubs, appSubIds });
  }
  return removed;
};
