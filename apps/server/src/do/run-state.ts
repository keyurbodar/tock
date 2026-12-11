import type { TaskId } from "@earendil-works/pi-durable";
import type { PiHarness } from "agents/harness/pi";
import { OwnerAnswer, type OwnerAsk } from "../runtime/tools/index.js";
import type { NotificationUrgency, NotifyResult, QueuedSend } from "../types.js";

/** How close a send must follow an ask answer to count as the same gesture (picks plus a message), in ms. */
export const ANSWER_SEND_WINDOW_MS = 10_000;
/** How long an answered ask may sit with its run not resuming before the sweep treats the run as wedged and ends it. */
const ANSWER_WEDGE_MS = 60_000;

const FOUR_HOURS_MS = 4 * 3_600_000;
const TWENTY_FOUR_HOURS_MS = 24 * 3_600_000;

export interface PendingAskRecord {
  readonly taskId: TaskId;
  readonly ask: OwnerAsk;
  readonly createdAt: number;
  readonly reminded: boolean;
  readonly answered: boolean;
  readonly answeredAt: number | null;
}

type PendingAskRow = {
  readonly task_id: string;
  readonly ask: string;
  readonly created_at: number;
  readonly reminded: number;
  readonly answered: number;
  readonly answered_at: number | null;
};

function mapPendingAskRow(row: PendingAskRow): PendingAskRecord {
  return {
    taskId: JSON.parse(row.task_id) as TaskId,
    ask: JSON.parse(row.ask) as OwnerAsk,
    createdAt: Number(row.created_at),
    reminded: Number(row.reminded) === 1,
    answered: Number(row.answered) === 1,
    answeredAt: row.answered_at === null ? null : Number(row.answered_at),
  };
}

export interface RunStateDeps {
  readonly sql: SqlStorage;
  readonly scheduler: {
    set(
      when: Date | string | number,
      callback: "sweepStuck" | "sweepAnswered",
      payload: Record<string, never>,
      options?: { idempotent?: boolean },
    ): Promise<unknown>;
  };
  readonly harness: PiHarness;
  readonly announce: (event: string, payload: unknown) => void;
  readonly notifyOwner: (
    title: string,
    body: string,
    urgency?: NotificationUrgency,
    sessionId?: string,
  ) => Promise<NotifyResult>;
  readonly endRun: (sessionId: string) => Promise<void>;
  readonly ensureSessionWatch?: (sessionId: string) => Promise<void>;
  readonly queuedSends: (sessionId: string) => Promise<QueuedSend[]>;
  readonly announceQueue: (sessionId: string) => Promise<QueuedSend[]>;
  readonly warn: (key: string, message: string, cause: unknown) => void;
}

export class RunStateStore {
  constructor(private readonly deps: RunStateDeps) {}

  /**
   * The current turn's query and visual context, for tools that run inside it. Held in memory; only a turn with a
   * visual context is persisted (one row), so an ordinary warm turn writes no row here, and a turn that outlives an
   * eviction keeps the part the transcript cannot give back.
   */
  private readonly runContext = new Map<string, { lastUserQuery: string; lastVisualContext: string }>();

  readRunContext(sessionId: string): { lastUserQuery: string; lastVisualContext: string } {
    const held = this.runContext.get(sessionId);
    if (held) return held;
    const row = this.deps.sql
      .exec<{ last_user_query: string; last_visual_context: string }>(
        "SELECT last_user_query, last_visual_context FROM tock_run_context WHERE session_id = ?",
        sessionId,
      )
      .toArray()[0];
    return row
      ? { lastUserQuery: String(row.last_user_query ?? ""), lastVisualContext: String(row.last_visual_context ?? "") }
      : { lastUserQuery: "", lastVisualContext: "" };
  }

  writeRunContext(sessionId: string, lastUserQuery: string, lastVisualContext = ""): void {
    this.runContext.set(sessionId, { lastUserQuery, lastVisualContext });
    if (!lastVisualContext) {
      // Drops a visual context an earlier turn persisted; writes nothing when there is none.
      this.deps.sql.exec("DELETE FROM tock_run_context WHERE session_id = ?", sessionId);
      return;
    }
    this.deps.sql.exec(
      `INSERT INTO tock_run_context (session_id, last_user_query, last_visual_context, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         last_user_query = excluded.last_user_query,
         last_visual_context = excluded.last_visual_context,
         updated_at = excluded.updated_at`,
      sessionId,
      lastUserQuery,
      lastVisualContext,
      Date.now(),
    );
  }

  clearRunContext(sessionId: string): void {
    this.runContext.delete(sessionId);
    this.deps.sql.exec("DELETE FROM tock_run_context WHERE session_id = ?", sessionId);
  }

  getPendingAsk(sessionId: string): PendingAskRecord | undefined {
    const row = this.deps.sql
      .exec<PendingAskRow>(
        "SELECT task_id, ask, created_at, reminded, answered, answered_at FROM pending_asks WHERE session_id = ?",
        sessionId,
      )
      .toArray()[0];
    return row ? mapPendingAskRow(row) : undefined;
  }

  listPendingAsks(): Map<string, PendingAskRecord> {
    const map = new Map<string, PendingAskRecord>();
    for (const row of this.deps.sql.exec<PendingAskRow & { session_id: string }>(
      "SELECT session_id, task_id, ask, created_at, reminded, answered, answered_at FROM pending_asks",
    )) {
      map.set(row.session_id, mapPendingAskRow(row));
    }
    return map;
  }

  setPendingAskAnswered(sessionId: string, answeredAt: number): void {
    this.deps.sql.exec(
      "UPDATE pending_asks SET answered = 1, answered_at = ? WHERE session_id = ?",
      answeredAt,
      sessionId,
    );
  }

  setPendingAskReminded(sessionId: string): void {
    this.deps.sql.exec("UPDATE pending_asks SET reminded = 1 WHERE session_id = ?", sessionId);
  }

  trackAsk(sessionId: string, taskId: TaskId, ask: OwnerAsk | null): void {
    if (ask) {
      const createdAt = Date.now();
      this.deps.sql.exec(
        "INSERT OR REPLACE INTO pending_asks (session_id, task_id, ask, created_at, reminded, answered, answered_at) VALUES (?, ?, ?, ?, 0, 0, NULL)",
        sessionId,
        JSON.stringify(taskId),
        JSON.stringify(ask),
        createdAt,
      );
      void this.deps.scheduler.set(3600, "sweepStuck", {}, { idempotent: true }).catch((err) => {
        console.warn(`trackAsk sweepStuck schedule(${sessionId}) failed:`, err);
      });
    } else {
      this.deps.sql.exec("DELETE FROM pending_asks WHERE session_id = ?", sessionId);
    }
    this.deps.announce("session.needs", {
      sessionId,
      needs: ask?.question ?? null,
      needsKind: ask?.kind ?? null,
    });
  }

  async answerAsk(sessionId: string, answer: string): Promise<{ answered: boolean }> {
    const pending = this.getPendingAsk(sessionId);
    if (!pending) throw new Error("no_pending_ask");
    await this.deps.ensureSessionWatch?.(sessionId);
    // Use harness.signal (not pi().signal) so PiHarness schedules the wake job before signaling.
    const result = await this.deps.harness.signal(
      pending.taskId,
      OwnerAnswer,
      "answer",
      { answer },
    );
    const answered = result === "delivered" || result === "duplicate";
    if (answered) {
      this.setPendingAskAnswered(sessionId, Date.now());
      // Non-idempotent so a second answer retimes the wedge sweep instead of
      // deduplicating onto the earlier job's (now stale) fire time.
      await this.deps.scheduler
        .set(ANSWER_WEDGE_MS / 1000 + 5, "sweepAnswered", {}, { idempotent: false })
        .catch((err) => {
          console.warn(`answerAsk sweepAnswered schedule(${sessionId}) failed:`, err);
        });
    }
    return { answered };
  }

  async sweepStuck(): Promise<void> {
    const now = Date.now();
    const asks = this.listPendingAsks();
    for (const [sessionId, pending] of asks.entries()) {
      if (pending.answered && now - (pending.answeredAt ?? 0) >= ANSWER_WEDGE_MS) {
        await this.deps.endRun(sessionId).catch((err) => {
          console.warn(`sweepStuck endRun(${sessionId}) failed:`, err);
        });
        const queued = await this.deps.queuedSends(sessionId).catch((err) => {
          console.warn(`sweepStuck queuedSends(${sessionId}) failed:`, err);
          return [];
        });
        if (queued.length > 0) {
          await this.deps.harness.session(sessionId).continue().catch((err) => {
            console.warn(`sweepStuck continue(${sessionId}) failed:`, err);
          });
        }
        void this.deps.announceQueue(sessionId).catch((err) => {
          console.warn(`sweepStuck announceQueue(${sessionId}) failed:`, err);
        });
        continue;
      }
      const age = now - pending.createdAt;
      if (age >= TWENTY_FOUR_HOURS_MS) {
        await this.answerAsk(sessionId, "expired_no_response").catch((err) => {
          console.warn(`sweepStuck expire answerAsk(${sessionId}) failed:`, err);
        });
        this.trackAsk(sessionId, pending.taskId, null);
      } else if (age >= FOUR_HOURS_MS && !pending.reminded) {
        this.setPendingAskReminded(sessionId);
        await this.deps
          .notifyOwner(
            "Waiting on your answer",
            pending.ask.question.slice(0, 180),
            "normal",
            sessionId,
          )
          .catch((err) => {
            console.warn(`sweepStuck remind notifyOwner(${sessionId}) failed:`, err);
          });
      }
    }
    if (this.listPendingAsks().size > 0) {
      // Non-idempotent: the currently-executing sweepStuck job still exists
      // while this runs, so an idempotent re-arm would deduplicate onto it
      // and the reminder/expiry chain would die after one hour.
      await this.deps.scheduler
        .set(3600, "sweepStuck", {}, { idempotent: false })
        .catch((cause) => this.deps.warn("sweepStuck:rearm", "failed to re-arm sweepStuck", cause));
    }
  }
}
