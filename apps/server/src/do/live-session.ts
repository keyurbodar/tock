import { MAIN_THREAD_ID } from "@kiko/protocol";
import { ROOT_SESSION } from "agents/harness/pi";
import * as Effect from "effect/Effect";
import { HEARTBEAT_TRIAGE_SESSION } from "../automation/routine-records.js";
import { Threads } from "../channels/Threads.js";
import { DoStorage } from "../platform/DoStorage.js";
import { DoInstance, isMissingPiSessionError, pi } from "./DoInstance.js";
import { HEARTBEAT_SESSION_META_KEY, heartbeatSessionId, setMetaValue } from "./session-meta.js";

/** Whether pi still has the conversation: a missing one reads as false, any other failure fails. */
const conversationAlive = Effect.fnUntraced(function* (sessionId: string) {
  const { harness } = yield* DoInstance;
  return yield* pi(() => harness.conversation(sessionId)).pipe(
    Effect.as(true),
    Effect.catchIf(isMissingPiSessionError, () => Effect.succeed(false)),
  );
});

/**
 * The pi session a turn runs in: the root session as is, the heartbeat placeholder resolved to (or given) its real
 * conversation, and a session whose conversation is gone replaced by a fresh one bound to the same thread.
 */
export const ensureLiveSession = Effect.fn("SessionOps.ensureLiveSession")(function* (sessionId: string, threadId?: string | null) {
  if (sessionId === ROOT_SESSION) return ROOT_SESSION;
  const { harness } = yield* DoInstance;
  const { sql } = yield* DoStorage;
  if (sessionId === HEARTBEAT_TRIAGE_SESSION) {
    const existing = heartbeatSessionId(sql);
    if (existing && (yield* conversationAlive(existing))) return existing;
    const freshId = String((yield* pi(() => harness.sessions.create())).id);
    setMetaValue(sql, HEARTBEAT_SESSION_META_KEY, freshId);
    return freshId;
  }
  if (yield* conversationAlive(sessionId)) return sessionId;
  const freshId = String((yield* pi(() => harness.sessions.create())).id);
  // Heal onto the caller's thread (or the thread already bound to the dead session) so the fresh conversation never
  // spawns a ghost thread.
  const threads = yield* Threads;
  const tid = threadId ?? (yield* threads.threadOfSession(sessionId));
  if (tid && tid !== MAIN_THREAD_ID) {
    if (yield* threads.session(tid)) yield* threads.rebind(tid, freshId);
    else yield* threads.bind(tid, freshId);
  }
  return freshId;
});
