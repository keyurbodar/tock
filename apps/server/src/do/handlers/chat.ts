import { entryWindow, RpcFailure } from "@kiko/protocol";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import { summarizeSend } from "../../channels/summary.js";
import { Threads } from "../../channels/Threads.js";
import { DomainEvents } from "../../platform/DomainEvents.js";
import { DoInstance } from "../DoInstance.js";
import { DoState } from "../DoState.js";
import { DoWork } from "../DoWork.js";
import { ANSWER_SEND_WINDOW_MS, RunState } from "../RunState.js";
import { requestedModel, SessionOps } from "../SessionOps.js";
import { publicEntries } from "../stream-diff.js";
import { StreamHub } from "../StreamHub.js";
import { boundSession, sendSession, sessionOf, takeOverAndFoldBacklog } from "./chat-session.js";
import { asRpcFailure, promised } from "./failure.js";
import type { Payload } from "./types.js";

const sanitizeVisualContext = (visualContext: string | undefined): string => {
  if (!visualContext) return "";
  return [...visualContext]
    .map((ch) => {
      const c = ch.charCodeAt(0);
      return c < 32 && c !== 10 && c !== 9 ? " " : ch;
    })
    .join("")
    .trim()
    .slice(0, 2000);
};

/** Runs `work` with the session marked waking, so neither the MCP idle closer nor a watch stop treats it as idle. */
const waking = <A, E, R>(state: DoState["Service"], session: string, work: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => state.wakingSessions.add(session)),
    () => work,
    () => Effect.sync(() => state.wakingSessions.delete(session)),
  );

/** A chat's public transcript; a session no thread names has none. */
const transcript = Effect.fn("Rpc.chat.transcript")(function* (session: string) {
  const ctx = yield* DoInstance;
  const threads = yield* Threads;
  const bound = yield* threads.session((yield* threads.threadOfSession(session)) ?? session);
  return bound === undefined ? [] : publicEntries(yield* promised(() => ctx.harness.session(bound).messages()));
});

/** One send at a time per session: a replay waits for the send it repeats to be accepted before it looks for it. */
const sendLock = (state: DoState["Service"], session: string) => {
  const known = state.sendLocks.get(session);
  if (known) return known;
  const lock = Semaphore.makeUnsafe(1);
  state.sendLocks.set(session, lock);
  return lock;
};

/**
 * The receipt for a send pi has already seen under `operationId`: queued, running, or settled. pi's `pending` and
 * `wait` only read, so finding out costs no billed write, and a replayed send never ends or folds the turn it repeats.
 */
const earlierReceipt = Effect.fnUntraced(function* (session: string, operationId: string) {
  const { harness } = yield* DoInstance;
  const inFlight = (yield* promised(() => harness.pending({ session }))).some((operation) => operation.operationId === operationId);
  const known = inFlight || (yield* promised(() => harness.wait(operationId, { session }))).reason !== "not_found";
  return known ? Option.some({ operationId, session, accepted: false }) : Option.none();
});

export const chatHandlers = {
  "chat.send": Effect.fn("Rpc.chat.send")(function* (payload: Payload<"chat.send">) {
    const state = yield* DoState;
    const ops = yield* SessionOps;
    const hub = yield* StreamHub;
    const threads = yield* Threads;
    const model = yield* requestedModel(payload.model).pipe(asRpcFailure);
    yield* ops.requireConnectedModel(model).pipe(asRpcFailure);
    const session = yield* sendSession(payload.sessionId);
    return yield* sendLock(state, session).withPermits(1)(
      Effect.gen(function* () {
        if (payload.operationId !== undefined) {
          const earlier = yield* earlierReceipt(session, payload.operationId);
          if (Option.isSome(earlier)) return { ...earlier.value, sessionId: session, queued: yield* hub.announceQueue(session).pipe(asRpcFailure) };
        }
        const visualContext = sanitizeVisualContext(payload.visualContext);
        const threadId = yield* threads.thread(session);
        const now = yield* Clock.currentTimeMillis;
        const resumed = yield* threads.sent(threadId, summarizeSend(payload.text), now);
        if (resumed) yield* hub.announce("thread.meta", { threadId, meta: resumed });
        const ask = yield* (yield* RunState).getPendingAsk(session);
        const answeredAsk = ask?.answered === true && now - (ask.answeredAt ?? 0) < ANSWER_SEND_WINDOW_MS;
        const receipt = yield* waking(
          state,
          session,
          Effect.gen(function* () {
            const text = yield* takeOverAndFoldBacklog(session, payload.text, answeredAsk, payload.operationId);
            return yield* ops
              .wake({
                sessionId: session,
                // Always carry the thread id so ensureLiveSession rebinds a healed fresh pi session to this thread
                // instead of spawning a ghost.
                threadId,
                text,
                runContextQuery: payload.text,
                visualContext,
                model,
                thinkingLevel: payload.thinkingLevel,
                operationId: payload.operationId,
                onAbort: "keep",
              })
              .pipe(asRpcFailure);
          }),
        );
        yield* (yield* DoWork).start(ops.nameThread(session, payload.text, payload.model));
        return { ...receipt, queued: yield* hub.announceQueue(session).pipe(asRpcFailure) };
      }),
    );
  }),
  "chat.steer": Effect.fn("Rpc.chat.steer")(function* (payload: Payload<"chat.steer">) {
    const { harness } = yield* DoInstance;
    const state = yield* DoState;
    const ops = yield* SessionOps;
    const hub = yield* StreamHub;
    const threads = yield* Threads;
    const session = yield* boundSession(payload.sessionId);
    const queued = yield* hub.queuedSends(session).pipe(asRpcFailure);
    const target = queued.find((send) => send.operationId === payload.operationId);
    if (!target) return { accepted: false, queued };
    const receipt = yield* waking(
      state,
      session,
      Effect.gen(function* () {
        yield* promised(() => harness.abort({ session, operationId: payload.operationId }));
        yield* promised(() => harness.abort({ session }));
        const threadId = (yield* threads.threadOfSession(session)) ?? null;
        const operationId = `${payload.operationId}:steer:${yield* Clock.currentTimeMillis}`;
        return yield* ops.wake({ sessionId: session, threadId, text: target.text, operationId, onAbort: "keep" }).pipe(asRpcFailure);
      }),
    );
    return { ...receipt, queued: yield* hub.announceQueue(session).pipe(asRpcFailure) };
  }),
  "chat.abort": Effect.fn("Rpc.chat.abort")(function* (payload: Payload<"chat.abort">) {
    const { harness } = yield* DoInstance;
    const hub = yield* StreamHub;
    const session = yield* sessionOf(payload.sessionId);
    if (session === undefined) return { aborted: false };
    const aborted = yield* promised(() => harness.abort({ session, operationId: payload.operationId }));
    if (payload.operationId === undefined) {
      const runs = yield* RunState;
      const ask = yield* runs.getPendingAsk(session);
      if (ask) yield* runs.trackAsk(session, ask.taskId, null);
      if ((yield* hub.queuedSends(session).pipe(asRpcFailure)).length > 0) {
        yield* hub.ensureSessionWatch(session).pipe(asRpcFailure);
        yield* promised(() => harness.session(session).continue());
      }
      if (!aborted) {
        (yield* DoState).runningSessions.delete(session);
        yield* hub.clearLiveSent((yield* (yield* Threads).threadOfSession(session)) ?? session);
        yield* (yield* DomainEvents).announce("session.status", { sessionId: session, busy: false });
      }
    }
    return { aborted, queued: yield* hub.announceQueue(session).pipe(asRpcFailure) };
  }),
  "chat.history": Effect.fn("Rpc.chat.history")(function* (payload: Payload<"chat.history">) {
    const entries = yield* transcript(yield* boundSession(payload.sessionId));
    return entryWindow(entries, { before: payload.before, limit: payload.limit });
  }),
  "chat.toolOutput": Effect.fn("Rpc.chat.toolOutput")(function* (payload: Payload<"chat.toolOutput">) {
    const entries = yield* transcript(yield* boundSession(payload.sessionId));
    const entry = entries.find((candidate) => candidate.id === payload.entryId);
    if (!entry) return yield* new RpcFailure({ code: "request_failed", message: "tool_output_not_found" });
    const result = entry.model?.find((message) => message.role === "toolResult");
    return { body: result?.role === "toolResult" ? result.content : [], entry };
  }),
  "ask.answer": Effect.fn("Rpc.ask.answer")(function* (payload: Payload<"ask.answer">) {
    const session = yield* boundSession(payload.sessionId);
    return yield* (yield* RunState).answerAsk(session, payload.answer).pipe(asRpcFailure);
  }),
};
