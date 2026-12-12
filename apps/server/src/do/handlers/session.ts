import { SessionList as ThreadList, ThreadPage } from "@kiko/protocol";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { isThreadId, Threads } from "../../channels/Threads.js";
import type { ThreadRow } from "../../channels/thread-row.js";
import { DoSessions } from "../../platform/DoSessions.js";
import { DoInstance } from "../DoInstance.js";
import { requestedModel, SessionOps } from "../SessionOps.js";
import { StreamHub } from "../StreamHub.js";
import { publicEntries } from "../stream-diff.js";
import { SessionList } from "../SessionList.js";
import { boundSession, newSession, sessionOf } from "./chat-session.js";
import { asRpcFailure, promised } from "./failure.js";
import type { Payload } from "./types.js";

/** Thread rows as the sidebar reads them: busy, needs-you and subagent badges on each. */
const threadPage = Effect.fn("Rpc.session.page")(function* (rows: readonly ThreadRow[]) {
  if (rows.length === 0) return yield* Effect.orDie(Schema.decodeEffect(ThreadPage)({ threads: [] }));
  const sessions = yield* SessionList;
  const busy = yield* sessions.busySessions;
  return yield* Effect.orDie(Schema.decodeEffect(ThreadPage)({ threads: yield* sessions.listed(rows, busy) }));
});

export const sessionHandlers = {
  "session.configure": Effect.fn("Rpc.session.configure")(function* (payload: Payload<"session.configure">) {
    const session = yield* boundSession(payload.sessionId);
    const model = yield* requestedModel(payload.model).pipe(asRpcFailure);
    return yield* (yield* SessionOps).configure(session, { model, thinkingLevel: payload.thinkingLevel }).pipe(asRpcFailure);
  }),
  "session.list": Effect.fn("Rpc.session.list")(function* (_payload: Payload<"session.list">) {
    const listed = yield* (yield* SessionList).list;
    return yield* Effect.orDie(Schema.decodeEffect(ThreadList)(listed));
  }),
  "session.settled": Effect.fn("Rpc.session.settled")(function* (payload: Payload<"session.settled">) {
    const threads = yield* Threads;
    return yield* threadPage(yield* threads.settledPage(payload.before, payload.limit));
  }),
  "session.search": Effect.fn("Rpc.session.search")(function* (payload: Payload<"session.search">) {
    const threads = yield* Threads;
    return yield* threadPage(yield* threads.search(payload.query, payload.limit ?? 20));
  }),
  "session.create": Effect.fn("Rpc.session.create")(function* (payload: Payload<"session.create">) {
    const threads = yield* Threads;
    const session = yield* newSession();
    const requested = payload.threadId;
    const threadId =
      requested !== undefined && isThreadId(requested) && !(yield* threads.session(requested))
        ? yield* Effect.as(threads.bind(requested, session), requested)
        : yield* threads.thread(session);
    const title = payload.title?.trim();
    if (title) yield* (yield* StreamHub).announce("thread.meta", { threadId, meta: yield* threads.update(threadId, { title }) });
    return { id: threadId };
  }),
  "session.messages": Effect.fn("Rpc.session.messages")(function* (payload: Payload<"session.messages">) {
    const { harness } = yield* DoInstance;
    const session = yield* sessionOf(payload.sessionId);
    if (session === undefined) return [];
    return publicEntries(yield* promised(() => harness.messages({ session })));
  }),
  "owner.get": Effect.fn("Rpc.owner.get")(function* (_payload: Payload<"owner.get">) {
    const email = yield* (yield* DoSessions).owner;
    const local = email.split("@")[0] || email;
    return { email, name: local.charAt(0).toUpperCase() + local.slice(1) };
  }),
};
