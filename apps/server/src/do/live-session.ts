import { MAIN_THREAD_ID } from "@kiko/protocol";
import { ROOT_SESSION } from "agents/harness/pi";
import { HEARTBEAT_TRIAGE_SESSION } from "../automation/routine-records.js";
import type { KikoContext } from "./context.js";
import { isMissingPiSessionError } from "./frames.js";

const HEARTBEAT_SESSION_META_KEY = "heartbeat_session_id";

const metaValue = (sql: SqlStorage, key: string): string | undefined =>
  sql.exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = ?`, key).toArray()[0]?.value;

const setMetaValue = (sql: SqlStorage, key: string, value: string): void => {
  // An upsert bills one row; INSERT OR REPLACE bills a delete and an insert.
  sql.exec(`INSERT INTO tock_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value);
};

/** The real pi conversation id behind the heartbeat triage placeholder, if one was ever created. */
export const heartbeatSessionId = (sql: SqlStorage): string | undefined => metaValue(sql, HEARTBEAT_SESSION_META_KEY);

/** The conversation tail a turn was last settled at, so a reconcile after hibernation never settles it twice. */
export const settledTurnMarker = (sql: SqlStorage, sessionId: string): string | undefined => metaValue(sql, `settled_turn:${sessionId}`);

export const persistSettledTurnMarker = (sql: SqlStorage, sessionId: string, marker: string): void =>
  setMetaValue(sql, `settled_turn:${sessionId}`, marker);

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
