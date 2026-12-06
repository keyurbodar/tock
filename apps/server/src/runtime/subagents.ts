import type { SettingsStore } from "../persistence/settings.js";

const STALE_SLOT_MS = 15 * 60_000;

export interface SubagentSlot {
  readonly taskId: string;
  readonly conversationId: string;
  readonly startedAt: number;
}

export type SubagentStatus = "started" | "completed" | "cancelled" | "failed";

export interface SubagentStatusEvent {
  readonly taskId: string;
  readonly conversationId: string;
  readonly status: SubagentStatus;
  readonly summary?: string;
}

export type SubagentStatusListener = (event: SubagentStatusEvent) => void;

export class SubagentPool {
  private readonly sql: SqlStorage;
  private readonly settings: SettingsStore;
  private readonly onStatus?: SubagentStatusListener;
  private readonly waiters: Array<() => void> = [];

  constructor(sql: SqlStorage, settings: SettingsStore, onStatus?: SubagentStatusListener) {
    this.sql = sql;
    this.settings = settings;
    this.onStatus = onStatus;
  }

  emitStatus(event: SubagentStatusEvent): void {
    this.onStatus?.(event);
  }

  get limit(): number {
    return this.settings.get().maxSubagents;
  }

  private pruneStale(): void {
    const cutoff = Date.now() - STALE_SLOT_MS;
    this.sql.exec(`DELETE FROM tock_subagents WHERE started_at < ?`, cutoff);
  }

  private countActive(): number {
    const row = this.sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM tock_subagents`).one();
    return Number(row.c ?? 0);
  }

  get runningCount(): number {
    this.pruneStale();
    return this.countActive();
  }

  get queuedCount(): number {
    return this.waiters.length;
  }

  listActive(): SubagentSlot[] {
    this.pruneStale();
    return this.sql
      .exec(
        `SELECT task_id, conversation_id, started_at FROM tock_subagents ORDER BY started_at ASC`,
      )
      .toArray()
      .map((r) => ({
        taskId: String(r.task_id),
        conversationId: String(r.conversation_id),
        startedAt: Number(r.started_at),
      }));
  }

  getSlot(taskId: string): SubagentSlot | undefined {
    this.pruneStale();
    const row = this.sql
      .exec(
        `SELECT task_id, conversation_id, started_at FROM tock_subagents WHERE task_id = ? LIMIT 1`,
        taskId,
      )
      .toArray()[0];
    if (!row) return undefined;
    return {
      taskId: String(row.task_id),
      conversationId: String(row.conversation_id),
      startedAt: Number(row.started_at),
    };
  }

  isSubagentConversation(conversationId: string): boolean {
    const row = this.sql
      .exec<{ task_id: string }>(
        `SELECT task_id FROM tock_subagents WHERE conversation_id = ? LIMIT 1`,
        conversationId,
      )
      .toArray()[0];
    return Boolean(row);
  }

  async acquire(taskId: string, conversationId: string, signal?: AbortSignal): Promise<void> {
    this.pruneStale();
    const existing = this.sql
      .exec(`SELECT task_id FROM tock_subagents WHERE task_id = ?`, taskId)
      .toArray();
    if (existing.length > 0) return;

    let running = this.countActive();
    while (running >= this.limit) {
      if (signal?.aborted) {
        throw new Error("subagent_acquire_aborted");
      }
      await new Promise<void>((resolve, reject) => {
        const onRelease = () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        };
        const onAbort = () => {
          const idx = this.waiters.indexOf(onRelease);
          if (idx >= 0) this.waiters.splice(idx, 1);
          reject(new Error("subagent_acquire_aborted"));
        };
        this.waiters.push(onRelease);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
      running = this.runningCount;
    }

    this.sql.exec(
      `INSERT OR REPLACE INTO tock_subagents (task_id, conversation_id, started_at) VALUES (?, ?, ?)`,
      taskId,
      conversationId,
      Date.now(),
    );
    this.emitStatus({ taskId, conversationId, status: "started" });
  }

  release(
    taskId: string,
    outcome?: { readonly status?: Exclude<SubagentStatus, "started">; readonly summary?: string },
  ): void {
    const existing = this.sql
      .exec<{ conversation_id: string }>(
        `SELECT conversation_id FROM tock_subagents WHERE task_id = ?`,
        taskId,
      )
      .toArray()[0];
    if (!existing) return;
    this.sql.exec(`DELETE FROM tock_subagents WHERE task_id = ?`, taskId);
    this.emitStatus({
      taskId,
      conversationId: String(existing.conversation_id),
      status: outcome?.status ?? "completed",
      ...(outcome?.summary !== undefined ? { summary: outcome.summary } : {}),
    });
    if (this.waiters.length === 0) return;
    let available = this.limit - this.runningCount;
    while (available > 0 && this.waiters.length > 0) {
      available -= 1;
      const next = this.waiters.shift();
      next?.();
    }
  }
}
