import type { ChatEvent } from "@kiko/protocol";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import {
  broadcastChatEvent,
  markSubscribed,
  subscribeAppEvents,
  unsubscribe,
  type SocketCursors,
} from "../src/do/socket-subscriptions.js";
import type { SocketAttachment } from "../src/do/ws-codec.js";

/** A hibernatable socket that records what it was sent and what its attachment became. */
function socket(attachment: SocketAttachment, opts: { readonly failSend?: boolean; readonly throwOnRead?: boolean } = {}) {
  const sent: unknown[] = [];
  let held: SocketAttachment = attachment;
  const ws = {
    readyState: 1,
    send: (raw: string) => {
      if (opts.failSend) throw new Error("socket gone");
      sent.push(JSON.parse(raw));
    },
    close: () => undefined,
    deserializeAttachment: () => {
      if (opts.throwOnRead) throw new Error("corrupt attachment");
      return held;
    },
    serializeAttachment: (next: SocketAttachment) => {
      held = next;
    },
  } as unknown as WebSocket;
  return { ws, sent, attachment: () => held };
}

const cursors = (): SocketCursors => ({ seenRev: new WeakMap(), seenSeq: new WeakMap() });
const sub = (requestId: string, threadId: string, seenSeq = 0, seenRev = 0) => ({ requestId, threadId, seenSeq, seenRev });
const update = (seq: number): ChatEvent => ({ type: "update", seq }) as ChatEvent;
const streaming = (rev: number, seq = 0): ChatEvent => ({ type: "streaming", seq, rev, message: null }) as ChatEvent;
const run = (effect: Effect.Effect<void>) => Effect.runPromise(effect);
const noFailure = () => Effect.die(new Error("no socket should fail"));

describe("chat broadcast to socket subscriptions", () => {
  it("sends an update past each subscription's cursor once, and persists the new cursor", async () => {
    const a = socket({ owner: "o", chatSubs: [sub("r1", "t1", 2, 5), sub("r2", "t2")], appSubIds: [] });
    const held = cursors();
    await run(broadcastChatEvent([a.ws], held, "t1", update(2), noFailure));
    expect(a.sent).toEqual([]);
    await run(broadcastChatEvent([a.ws], held, "t1", update(3), noFailure));
    expect(a.sent).toEqual([{ _tag: "Chunk", requestId: "r1", values: [{ type: "update", seq: 3 }] }]);
    expect(a.attachment().chatSubs).toEqual([sub("r1", "t1", 3, 5), sub("r2", "t2")]);
    await run(broadcastChatEvent([a.ws], held, "t1", update(3), noFailure));
    expect(a.sent).toHaveLength(1);
  });

  it("sends a streaming frame past the subscription's revision and remembers it in memory only", async () => {
    const a = socket({ owner: "o", chatSubs: [sub("r1", "t1", 4, 2)], appSubIds: [] });
    const held = cursors();
    await run(broadcastChatEvent([a.ws], held, "t1", streaming(2), noFailure));
    expect(a.sent).toEqual([]);
    await run(broadcastChatEvent([a.ws], held, "t1", streaming(3), noFailure));
    expect(a.sent).toHaveLength(1);
    expect(a.attachment().chatSubs).toEqual([sub("r1", "t1", 4, 2)]);
    await run(broadcastChatEvent([a.ws], held, "t1", streaming(3), noFailure));
    expect(a.sent).toHaveLength(1);
    // The next persisted update carries the revision the socket has seen.
    await run(broadcastChatEvent([a.ws], held, "t1", update(5), noFailure));
    expect(a.attachment().chatSubs).toEqual([sub("r1", "t1", 5, 3)]);
  });

  it("starts a new subscription after what its first frame covered", async () => {
    const a = socket({ owner: "o", chatSubs: [sub("r1", "t1")], appSubIds: [] });
    const held = cursors();
    markSubscribed(held, a.ws, "r1:t1", 7, 4);
    await run(broadcastChatEvent([a.ws], held, "t1", update(7), noFailure));
    await run(broadcastChatEvent([a.ws], held, "t1", streaming(4), noFailure));
    expect(a.sent).toEqual([]);
    await run(broadcastChatEvent([a.ws], held, "t1", update(8), noFailure));
    expect(a.attachment().chatSubs).toEqual([sub("r1", "t1", 8, 4)]);
  });

  it("keeps the cursor when a send fails, and a socket it cannot read or write never fails the broadcast", async () => {
    const dead = socket({ owner: "o", chatSubs: [sub("r1", "t1", 1)], appSubIds: [] }, { failSend: true });
    const broken = socket({ owner: "o", chatSubs: [], appSubIds: [] }, { throwOnRead: true });
    const failures: unknown[] = [];
    await run(broadcastChatEvent([dead.ws, broken.ws], cursors(), "t1", update(2), (cause) => Effect.sync(() => void failures.push(cause))));
    expect(dead.attachment().chatSubs).toEqual([sub("r1", "t1", 1)]);
    expect(failures).toHaveLength(0);
    const throwing = { ...broken.ws, readyState: 1, deserializeAttachment: () => ({ chatSubs: [sub("r1", "t1")], appSubIds: [] }), send: () => undefined, serializeAttachment: () => { throw new Error("full"); } } as unknown as WebSocket;
    await run(broadcastChatEvent([throwing], cursors(), "t1", update(1), (cause) => Effect.sync(() => void failures.push(cause))));
    expect(failures).toEqual([]);
  });

  it("adds an app-event subscription once and removes any subscription by request id", () => {
    const a = socket({ owner: "o", chatSubs: [sub("r1", "t1"), sub("r2", "t2"), sub("r1", "t3")], appSubIds: ["e1"] });
    subscribeAppEvents(a.ws, "e2");
    subscribeAppEvents(a.ws, "e2");
    expect(a.attachment().appSubIds).toEqual(["e1", "e2"]);
    expect(unsubscribe(a.ws, "r1")).toEqual(["t1", "t3"]);
    expect(a.attachment().chatSubs).toEqual([sub("r2", "t2")]);
    expect(unsubscribe(a.ws, "e1")).toEqual([]);
    expect(a.attachment().appSubIds).toEqual(["e2"]);
  });
});
