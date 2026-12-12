import type { ThreadSubagentBadge } from "@kiko/protocol";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { summarizeEntries } from "../channels/summary.js";
import type { ThreadRow } from "../channels/thread-row.js";
import { Threads } from "../channels/Threads.js";
import { isTriageSession } from "../lib/text.js";
import { DoStorage } from "../platform/DoStorage.js";
import { DoTasks } from "../platform/DoTasks.js";
import { Subagents } from "../runtime/Subagents.js";
import { DoInstance, pi } from "./DoInstance.js";
import { DoState } from "./DoState.js";
import { RunState, type PendingAskRecord } from "./RunState.js";
import { heartbeatSessionId } from "./session-meta.js";
import { StreamHub } from "./StreamHub.js";

/** One chat as the sidebar lists it: its row without the session, with busy, needs-you and subagent badges. */
export type ListedThread = Omit<ThreadRow, "session"> & {
  readonly busy: boolean;
  readonly needs: string | null;
  readonly needsKind: string | null;
  readonly subagents: readonly ThreadSubagentBadge[];
};

/** The thread list a client shows: rows with busy, needs-you and subagent badges, settling and summarizing on the way. */
export class SessionList extends Context.Service<
  SessionList,
  {
    /** Lists pi sessions, gives every user conversation a thread row, and watches the busy ones. */
    readonly busySessions: Effect.Effect<ReadonlySet<string>>;
    readonly listed: (
      rows: readonly ThreadRow[],
      busy: ReadonlySet<string>,
      asks?: ReadonlyMap<string, PendingAskRecord>,
    ) => Effect.Effect<ListedThread[]>;
    /** Every chat but the settled ones older than the cut, after settling idle chats and summarizing unsummarized ones. */
    readonly list: Effect.Effect<{ threads: ListedThread[]; olderSettled: { before: number; count: number } | null }>;
  }
>()("@kiko/server/do/SessionList") {}

export const layer = Layer.effect(
  SessionList,
  Effect.gen(function* () {
    const { sql } = yield* DoStorage;
    const { harness } = yield* DoInstance;
    const state = yield* DoState;
    const hub = yield* StreamHub;
    const runs = yield* RunState;
    const threads = yield* Threads;
    const subagents = yield* Subagents;
    const tasks = yield* DoTasks;

    const warned = <A, E>(effect: Effect.Effect<A, E>, key: string, message: string) =>
      effect.pipe(
        Effect.asVoid,
        Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.interrupt : state.warn(key, message, Cause.squash(cause)))),
      );

    const busySessions = Effect.gen(function* () {
      const sessions = yield* pi(() => harness.sessions.list()).pipe(
        Effect.catch((cause) => Effect.as(state.warn("session.list", "pi sessions could not be listed", cause), [])),
      );
      const busyWatches: Effect.Effect<void>[] = [];
      for (const s of sessions) {
        const sid = String(s.id);
        // Never create a thread row for the triage conversation (its real pi id
        // does not match the `triage:` prefix the thread list filters on), or
        // it shows up as a mystery untitled thread.
        const triage = isTriageSession(sid) || sid === heartbeatSessionId(sql);
        if (!triage && !(yield* subagents.isSubagentConversation(sid)) && !(yield* threads.threadOfSession(sid))) {
          yield* threads.thread(sid);
        }
        if (s.busy) {
          state.runningSessions.add(sid);
          busyWatches.push(warned(hub.ensureSessionWatch(sid, { reconcileInitial: true }), `ensureSessionWatch:${sid}`, `session watch failed for ${sid}`));
        }
      }
      if (busyWatches.length) yield* Effect.all(busyWatches, { concurrency: "unbounded", discard: true });
      return new Set(sessions.filter((s) => s.busy).map((s) => String(s.id))) as ReadonlySet<string>;
    }).pipe(Effect.withSpan("SessionList.busySessions"));

    const listed = Effect.fn("SessionList.listed")(function* (
      rows: readonly ThreadRow[],
      busy: ReadonlySet<string>,
      asks?: ReadonlyMap<string, PendingAskRecord>,
    ) {
      const pending = asks ?? (yield* runs.listPendingAsks);
      const badgesByParent = yield* subagents.listBadgesByParent();
      return rows.map(({ session, ...row }) => ({
        ...row,
        busy: busy.has(session),
        needs: pending.get(session)?.ask.question ?? null,
        needsKind: pending.get(session)?.ask.kind ?? null,
        subagents: badgesByParent.get(row.id) ?? [],
      }));
    });

    const backfillSummary = (threadId: string, session: string) =>
      pi(() => harness.session(session).messages()).pipe(
        Effect.flatMap((entries) => threads.summarize(threadId, summarizeEntries(entries))),
        Effect.catch((cause) =>
          Effect.gen(function* () {
            yield* state.warn(`session.list:${threadId}`, `pi session ${session} could not be read for ${threadId}`, cause);
            yield* threads.markSummaryAttempted(threadId, yield* Clock.currentTimeMillis);
          }),
        ),
      );

    const list = Effect.gen(function* () {
      const busy = yield* busySessions;
      const unsummarized = yield* threads.unsummarized();
      if (unsummarized.length > 0) {
        yield* Effect.forEach(unsummarized.slice(0, 3), ({ id, session }) => backfillSummary(id, session), { concurrency: "unbounded", discard: true });
        if (unsummarized.length > 3) {
          yield* tasks.fork(
            Effect.forEach(unsummarized.slice(3), ({ id, session }) => backfillSummary(id, session), { concurrency: "unbounded", discard: true }),
          );
        }
      }
      const asks = yield* runs.listPendingAsks;
      const settled = yield* threads.autoSettle(
        yield* Clock.currentTimeMillis,
        (s) => busy.has(s) || asks.has(s) || state.queuedSessions.has(s),
      );
      if (settled.length) {
        yield* hub.announce("threads.settled", { settled: settled.map(({ threadId, meta }) => ({ threadId, settledAt: meta.settledAt })) });
      }
      const cut = yield* threads.settledCut();
      const rows = (yield* threads.list()).filter((r) => !cut || !r.meta.archived || (r.meta.settledAt ?? 0) >= cut.before);
      return { threads: yield* listed(rows, busy, asks), olderSettled: cut };
    }).pipe(Effect.withSpan("SessionList.list"));

    return SessionList.of({ busySessions, listed, list });
  }),
);
