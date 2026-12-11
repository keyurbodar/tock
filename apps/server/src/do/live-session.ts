import { MAIN_THREAD_ID } from "@kiko/protocol";
import { ROOT_SESSION } from "agents/harness/pi";
import { HEARTBEAT_TRIAGE_SESSION } from "../automation/routine-records.js";
import type { KikoContext } from "./context.js";
import { isMissingPiSessionError } from "./DoInstance.js";
import { HEARTBEAT_SESSION_META_KEY, heartbeatSessionId, setMetaValue } from "./session-meta.js";

/**
 * The pi session a turn runs in: the root session as is, the heartbeat placeholder resolved to (or given) its real
 * conversation, and a session whose conversation is gone replaced by a fresh one bound to the same thread.
 */
export async function ensureLiveSession(ctx: KikoContext, sessionId: string, threadId?: string | null): Promise<string> {
  if (sessionId === ROOT_SESSION) return ROOT_SESSION;
  const sql = ctx.ctx.storage.sql;
  if (sessionId === HEARTBEAT_TRIAGE_SESSION) {
    const existing = heartbeatSessionId(sql);
    if (existing) {
      try {
        await ctx.harness.conversation(existing);
        return existing;
      } catch (err) {
        if (!isMissingPiSessionError(err)) throw err;
      }
    }
    const freshId = String((await ctx.harness.sessions.create()).id);
    setMetaValue(sql, HEARTBEAT_SESSION_META_KEY, freshId);
    return freshId;
  }
  try {
    await ctx.harness.conversation(sessionId);
    return sessionId;
  } catch (err) {
    if (!isMissingPiSessionError(err)) throw err;
    const freshId = String((await ctx.harness.sessions.create()).id);
    // Heal onto the caller's thread (or the thread already bound to the dead session) so the fresh conversation never
    // spawns a ghost thread.
    const tid = threadId ?? ctx.domain.runSync(ctx.threads.threadOfSession(sessionId));
    if (tid && tid !== MAIN_THREAD_ID) {
      if (ctx.domain.runSync(ctx.threads.session(tid))) ctx.domain.runSync(ctx.threads.rebind(tid, freshId));
      else ctx.domain.runSync(ctx.threads.bind(tid, freshId));
    }
    return freshId;
  }
}
