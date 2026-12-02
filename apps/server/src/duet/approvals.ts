export type PendingActionStatus = "pending" | "approved" | "rejected" | "executed" | "failed";

export type DeferredActionTool = "send_email" | "reply_email" | "mcp_call" | "http_request";

export interface PendingActionRecord {
  readonly id: string;
  readonly taskId: string | null;
  readonly channelId: string | null;
  readonly tool: DeferredActionTool;
  readonly destination: string;
  readonly recipients: readonly string[];
  readonly summary: string;
  readonly args: Record<string, unknown>;
  readonly status: PendingActionStatus;
  readonly resultJson: string | null;
  readonly createdAt: number;
  readonly decidedAt: number | null;
}

export class ApprovalQueue {
  private readonly sql: SqlStorage;
  private cache: Map<string, PendingActionRecord> | null = null;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  private ensureCache(): Map<string, PendingActionRecord> {
    if (this.cache) return this.cache;
    const rows = this.sql
      .exec(`SELECT * FROM tock_pending_actions ORDER BY created_at DESC LIMIT 200`)
      .toArray();
    const map = new Map<string, PendingActionRecord>();
    for (const r of rows) {
      const rec = this.mapRow(r);
      map.set(rec.id, rec);
    }
    this.cache = map;
    return map;
  }

  get(id: string): PendingActionRecord | undefined {
    return this.ensureCache().get(id);
  }

  list(opts?: {
    status?: PendingActionStatus | "all";
    channelId?: string | null;
    taskId?: string | null;
  }): PendingActionRecord[] {
    const status = opts?.status ?? "pending";
    return [...this.ensureCache().values()]
      .filter((a) => {
        if (status !== "all" && a.status !== status) return false;
        if (opts?.channelId && a.channelId !== opts.channelId) return false;
        if (opts?.taskId && a.taskId !== opts.taskId) return false;
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  propose(input: {
    taskId?: string | null;
    channelId?: string | null;
    tool: DeferredActionTool;
    destination: string;
    recipients?: readonly string[];
    summary: string;
    args: Record<string, unknown>;
  }): PendingActionRecord {
    const id = crypto.randomUUID();
    const now = Date.now();
    const record: PendingActionRecord = {
      id,
      taskId: input.taskId ?? null,
      channelId: input.channelId ?? null,
      tool: input.tool,
      destination: input.destination.trim().slice(0, 200),
      recipients: (input.recipients ?? []).map((r) => r.trim()).filter(Boolean).slice(0, 20),
      summary: input.summary.trim().slice(0, 500),
      args: input.args,
      status: "pending",
      resultJson: null,
      createdAt: now,
      decidedAt: null,
    };
    this.sql.exec(
      `INSERT INTO tock_pending_actions
        (id, task_id, channel_id, tool, destination, recipients_json, summary, args_json, status, result_json, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`,
      record.id,
      record.taskId,
      record.channelId,
      record.tool,
      record.destination,
      JSON.stringify(record.recipients),
      record.summary,
      JSON.stringify(record.args),
      record.createdAt,
    );
    this.ensureCache().set(record.id, record);
    return record;
  }

  updateStatus(
    id: string,
    status: PendingActionStatus,
    opts?: { args?: Record<string, unknown>; resultJson?: string | null },
  ): PendingActionRecord {
    const existing = this.get(id);
    if (!existing) throw new Error(`pending_action_not_found:${id}`);
    const now = Date.now();
    const next: PendingActionRecord = {
      ...existing,
      status,
      args: opts?.args ?? existing.args,
      resultJson: opts?.resultJson !== undefined ? opts.resultJson : existing.resultJson,
      decidedAt: now,
    };
    this.sql.exec(
      `UPDATE tock_pending_actions SET status = ?, args_json = ?, result_json = ?, decided_at = ? WHERE id = ?`,
      next.status,
      JSON.stringify(next.args),
      next.resultJson,
      next.decidedAt,
      next.id,
    );
    this.ensureCache().set(next.id, next);
    return next;
  }

  private mapRow(r: Record<string, SqlStorageValue>): PendingActionRecord {
    return {
      id: String(r.id),
      taskId: r.task_id ? String(r.task_id) : null,
      channelId: r.channel_id ? String(r.channel_id) : null,
      tool: String(r.tool) as DeferredActionTool,
      destination: String(r.destination ?? ""),
      recipients: JSON.parse(String(r.recipients_json || "[]")) as string[],
      summary: String(r.summary ?? ""),
      args: JSON.parse(String(r.args_json || "{}")) as Record<string, unknown>,
      status: String(r.status) as PendingActionStatus,
      resultJson: r.result_json === null ? null : String(r.result_json),
      createdAt: Number(r.created_at),
      decidedAt: r.decided_at === null ? null : Number(r.decided_at),
    };
  }
}
