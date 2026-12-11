import type { ConversationView } from "@earendil-works/pi-durable";
import { summarizeEntries } from "../channels/summary.js";
import { classifyProviderFailure } from "../runtime/resilience.js";
import type { KikoContext } from "./context.js";
import type { McpIdleCloser } from "./mcp-idle.js";
import * as ops from "./session-ops.js";
import { subagentProgress } from "./subagent-progress.js";

const CONSOLIDATE_EVERY_MESSAGES = 10;

/** What settling a turn needs beyond the DO context: per-instance run bookkeeping and the settled-turn marker. */
export interface RunSettlementDeps {
  readonly reconciledSessions: Set<string>;
  readonly queuedSessions: Set<string>;
  readonly lastOperationId: Map<string, string>;
  readonly mcpIdle: McpIdleCloser;
  readonly isTriageSessionId: (sessionId: string) => boolean;
  readonly settledTurnMarker: (sessionId: string) => string | undefined;
  readonly persistSettledTurnMarker: (sessionId: string, marker: string) => void;
  readonly canStopSessionWatch: (sessionId: string) => boolean;
}

/**
 * Turns pi run views into run state: busy and idle transitions, the session.status announcement, and settling a finished
 * turn (thread meta, routine runs, owner notification, memory consolidation) exactly once per conversation tail.
 */
export class RunSettlement {
  constructor(
    private readonly ctx: KikoContext,
    private readonly deps: RunSettlementDeps,
  ) {}

  /** A run's view changed: track busy/idle, report subagent progress, and settle a finished turn once. */
  announce(sessionId: string, view: ConversationView): void {
    const docs = view.docs as Record<string, unknown> | undefined;
    const live = docs?.["pi.live"] as { run?: unknown; runFailure?: { reason: string; detail?: string } } | undefined;
    if (!docs || !("pi.live" in docs)) return;
    const subagent = this.ctx.domain.runSync(this.ctx.subagents.getByConversationId(sessionId));
    if (subagent && (subagent.status === "running" || subagent.status === "queued")) {
      const prog = subagentProgress(view);
      if (prog) {
        this.ctx.domain.runSync(this.ctx.subagents.updateProgress(subagent.taskId, prog.text, prog.kind));
      }
    }
    const busy = live?.run !== undefined;
    let emitFailure = false;
    if (busy) {
      // A live run invalidates any earlier idle reconcile for this session.
      this.deps.reconciledSessions.delete(sessionId);
      if (this.ctx.runningSessions.has(sessionId)) return;
      this.deps.mcpIdle.cancel();
      this.ctx.runningSessions.add(sessionId);
      this.ctx.domain.runSync(this.ctx.guards.startTurn(sessionId));
    } else {
      // First !busy reconcile in this instance (e.g. after hibernation, when
      // runningSessions was reset and a plain transition check would skip
      // settlement) must still run settleTurn below, exactly once — without
      // re-broadcasting a stale failure toast to reconnecting clients.
      const firstReconcile = !this.deps.reconciledSessions.has(sessionId);
      this.deps.reconciledSessions.add(sessionId);
      const wasRunning = this.ctx.runningSessions.has(sessionId);
      if (!wasRunning && !firstReconcile) return;
      if (wasRunning) {
        this.ctx.runningSessions.delete(sessionId);
        this.ctx.domain.runSync(this.ctx.stream.flushStreaming(this.ctx.domain.runSync(this.ctx.threads.threadOfSession(sessionId)) ?? sessionId));
        emitFailure = true;
      }
    }
    const announcedFailure = !busy && emitFailure ? live?.runFailure : undefined;
    const fail = announcedFailure ? classifyProviderFailure(announcedFailure.detail ?? announcedFailure.reason) : undefined;
    this.ctx.domain.runSync(this.ctx.stream.announce("session.status", {
      sessionId, busy, failure: announcedFailure,
      ...(fail ? { failureKind: fail.kind, failureHint: fail.hint, retryable: fail.retryable } : {}),
    }));
    if (!busy) {
      this.ctx.ctx.waitUntil(
        this.settle(sessionId, live?.runFailure).catch((err) => console.warn(`settleTurn(${sessionId}) failed:`, err)),
      );
    }
  }

  private async settle(sessionId: string, failure: { reason: string; detail?: string } | undefined): Promise<void> {
    const entries = await this.ctx.harness.session(sessionId).messages();
    const summary = summarizeEntries(entries);
    const threadId = this.ctx.domain.runSync(this.ctx.threads.threadOfSession(sessionId)) ?? sessionId;
    const reply = entries.flatMap((e) => e.model ?? []).findLast((m) => m.role === "assistant");
    if (reply) this.ctx.domain.runSync(this.ctx.guards.noteSpoke(sessionId));
    const at = failure?.reason === "aborted" ? 0 : typeof reply?.timestamp === "number" ? reply.timestamp : Date.now();
    const meta = this.deps.isTriageSessionId(sessionId) ? null : this.ctx.domain.runSync(this.ctx.threads.replied(threadId, at, summary));
    if (meta) this.ctx.broadcastMeta(threadId, meta);
    const settledRun = this.ctx.domain.runSync(this.ctx.routines.settleByOperationOrSession(
      this.deps.lastOperationId.get(sessionId),
      sessionId,
      failure ? { status: "failed", error: failure.detail ?? failure.reason } : { status: "done", summary: summary.preview || null },
    ));
    if (settledRun) {
      this.ctx.domain.runSync(this.ctx.stream.announce("domain.changed", { domain: "schedules", action: "refresh", id: settledRun.routineId }));
    }
    // Persisted settled-entry marker: a post-hibernation reconcile of the
    // same conversation tail must not re-notify or re-consolidate.
    const lastEntryId = (entries.at(-1) as { readonly id?: unknown } | undefined)?.id;
    const marker = `${lastEntryId !== undefined && lastEntryId !== null ? String(lastEntryId) : ""}|${failure?.reason ?? ""}|${typeof reply?.timestamp === "number" ? reply.timestamp : ""}`;
    const alreadySettled = this.deps.settledTurnMarker(sessionId) === marker;
    this.deps.persistSettledTurnMarker(sessionId, marker);
    if (this.deps.canStopSessionWatch(sessionId)) {
      await this.ctx.domain.runPromise(this.ctx.stream.stopSessionWatch(sessionId));
    }
    if (!this.ctx.runningSessions.has(sessionId) && !this.deps.queuedSessions.has(sessionId)) {
      this.deps.mcpIdle.schedule();
    }
    if (
      !alreadySettled &&
      summary.messageCount > 0 &&
      failure?.reason !== "aborted" &&
      !this.ctx.domain.runSync(this.ctx.stream.viewed(sessionId)) &&
      this.ctx.domain.runSync(this.ctx.stream.watchers) === 0 &&
      !this.ctx.backgroundSessions.has(sessionId)
    ) {
      this.ctx.ctx.waitUntil(
        ops.notifyOwner(
          this.ctx, meta?.title || summary.title || "Kiko",
          failure ? (failure.detail ?? failure.reason) : summary.preview || "Finished",
          failure ? "urgent" : "normal", sessionId,
        ).catch((c) => this.ctx.warn(`notify:${sessionId}`, "notifyOwner failed", c)),
      );
    }
    if (!alreadySettled && summary.messageCount > 0 && summary.messageCount % CONSOLIDATE_EVERY_MESSAGES === 0) {
      this.ctx.ctx.waitUntil(
        ops.consolidateSessionMemory(this.ctx, sessionId, entries).catch((c) => this.ctx.warn(`consolidate:${sessionId}`, "consolidateSessionMemory failed", c)),
      );
    }
  }
}
