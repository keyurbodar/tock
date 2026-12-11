import type { PendingAskRecord } from "./RunState.js";
import type { ThreadRow } from "../channels/thread-row.js";
import { summarizeEntries } from "../channels/summary.js";
import type { KikoContext } from "./context.js";

/** The thread list a client shows: rows with busy, needs-you and subagent badges, settling and summarizing on the way. */
export class SessionList {
  constructor(
    private readonly ctx: KikoContext,
    private readonly deps: {
      readonly queuedSessions: ReadonlySet<string>;
      readonly isTriageSessionId: (sessionId: string) => boolean;
    },
  ) {}

  /** Lists pi sessions, gives every user conversation a thread row, and watches the busy ones. */
  async busySessions(): Promise<ReadonlySet<string>> {
    const sessions = await this.ctx.harness.sessions.list().catch((c) => { this.ctx.warn("session.list", "pi sessions could not be listed", c); return []; });
    const busyWatches: Promise<void>[] = [];
    for (const s of sessions) {
      const sid = String(s.id);
      // Never create a thread row for the triage conversation (its real pi id
      // does not match the `triage:` prefix the thread list filters on), or
      // it shows up as a mystery untitled thread.
      if (
        !this.deps.isTriageSessionId(sid) &&
        !this.ctx.domain.runSync(this.ctx.subagents.isSubagentConversation(sid)) &&
        !this.ctx.domain.runSync(this.ctx.threads.threadOfSession(sid))
      ) {
        this.ctx.domain.runSync(this.ctx.threads.thread(sid));
      }
      if (s.busy) {
        this.ctx.runningSessions.add(sid);
        busyWatches.push(this.ctx.domain.runPromise(this.ctx.stream.ensureSessionWatch(sid, { reconcileInitial: true })).catch((e) => this.ctx.warn(`ensureSessionWatch:${sid}`, `session watch failed for ${sid}`, e)));
      }
    }
    if (busyWatches.length) await Promise.allSettled(busyWatches);
    return new Set(sessions.filter((s) => s.busy).map((s) => String(s.id)));
  }

  listed(rows: readonly ThreadRow[], busy: ReadonlySet<string>, asks?: ReadonlyMap<string, PendingAskRecord>) {
    const pending = asks ?? this.ctx.domain.runSync(this.ctx.runState.listPendingAsks);
    const badgesByParent = this.ctx.domain.runSync(this.ctx.subagents.listBadgesByParent());
    return rows.map(({ session, ...row }) => ({
      ...row, busy: busy.has(session),
      needs: pending.get(session)?.ask.question ?? null,
      needsKind: pending.get(session)?.ask.kind ?? null,
      subagents: badgesByParent.get(row.id) ?? [],
    }));
  }

  async list() {
    const busy = await this.busySessions();
    const unsummarized = this.ctx.domain.runSync(this.ctx.threads.unsummarized());
    if (unsummarized.length > 0) {
      await Promise.all(unsummarized.slice(0, 3).map(({ id, session }) => this.backfillSummary(id, session)));
      if (unsummarized.length > 3) {
        this.ctx.ctx.waitUntil(Promise.allSettled(unsummarized.slice(3).map(({ id, session }) => this.backfillSummary(id, session))));
      }
    }
    const asks = this.ctx.domain.runSync(this.ctx.runState.listPendingAsks);
    const settled = this.ctx.domain.runSync(this.ctx.threads.autoSettle(Date.now(), (s) => busy.has(s) || asks.has(s) || this.deps.queuedSessions.has(s)));
    if (settled.length) {
      this.ctx.domain.runSync(this.ctx.stream.announce("threads.settled", { settled: settled.map(({ threadId, meta }) => ({ threadId, settledAt: meta.settledAt })) }));
    }
    const cut = this.ctx.domain.runSync(this.ctx.threads.settledCut());
    const rows = this.ctx.domain.runSync(this.ctx.threads.list()).filter((r) => !cut || !r.meta.archived || (r.meta.settledAt ?? 0) >= cut.before);
    return { threads: this.listed(rows, busy, asks), olderSettled: cut };
  }

  private async backfillSummary(threadId: string, session: string): Promise<void> {
    try {
      this.ctx.domain.runSync(this.ctx.threads.summarize(threadId, summarizeEntries(await this.ctx.harness.session(session).messages())));
    } catch (cause) {
      this.ctx.warn(`session.list:${threadId}`, `pi session ${session} could not be read for ${threadId}`, cause);
      this.ctx.domain.runSync(this.ctx.threads.markSummaryAttempted(threadId, Date.now()));
    }
  }
}
