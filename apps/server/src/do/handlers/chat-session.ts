import { RpcFailure } from "@kiko/protocol";
import { ROOT_SESSION } from "agents/harness/pi";
import * as Effect from "effect/Effect";
import { isThreadId, Threads } from "../../channels/Threads.js";
import { DoContext } from "./DoContext.js";
import { promised } from "./failure.js";

/**
 * The pi session a request's chat id names: no id is the root chat, a thread id is the session bound to it, and any
 * other id is a session already. A thread the client minted that no send has bound yet is a draft: `undefined`.
 */
export const sessionOf = Effect.fn("Rpc.sessionOf")(function* (chat: string | undefined) {
  if (chat === undefined) return ROOT_SESSION;
  if (!isThreadId(chat)) return chat;
  return yield* (yield* Threads).session(chat);
});

/** The pi session a request acts on; a draft holds nothing to act on yet. */
export const boundSession = Effect.fn("Rpc.boundSession")(function* (chat: string | undefined) {
  const session = yield* sessionOf(chat);
  if (session === undefined) return yield* new RpcFailure({ code: "request_failed", message: "unknown_thread" });
  return session;
});

/** A fresh pi session, on the model its chat would run. */
export const newSession = Effect.fn("Rpc.newSession")(function* () {
  const ctx = yield* DoContext;
  const session = String((yield* promised(() => ctx.harness.sessions.create())).id);
  yield* promised(() => ctx.syncSessionModel(session));
  return session;
});
