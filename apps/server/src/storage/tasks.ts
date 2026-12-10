import { TASK_STATUSES, type TaskStatus } from "@kiko/protocol";
import { deleteReturningChanged, type StoreChangeListener } from "../lib/sql.js";

export type { TaskStatus };

export type AgentTaskStatus = Exclude<TaskStatus, "completed">;

export interface TaskRecord {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: TaskStatus;
  readonly channelId: string | null;
  readonly source: string;
  readonly summary: string;
  readonly dueAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly completedAt: number | null;
}

const VALID_TASK_STATUSES: ReadonlySet<string> = new Set(TASK_STATUSES);
const VALID_AGENT_STATUSES = new Set<AgentTaskStatus>(
  TASK_STATUSES.filter((status): status is AgentTaskStatus => status !== "completed"),
);

function normalizeTitle(text: string): string {
  return text.replace(/\s+/g, " ").replace(/[.!]+$/, "").trim().toLowerCase();
}

const COLUMNS =
  "id, title, description, status, channel_id, source, summary, due_at, created_at, updated_at, completed_at";

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return 50;
  return Math.max(1, Math.min(200, Math.floor(limit)));
}

type TxStorage = Pick<DurableObjectStorage, "transactionSync">;

export class TaskStore {
  private readonly sql: SqlStorage;
  private readonly storage?: TxStorage;
  private onChange?: StoreChangeListener;

  constructor(sql: SqlStorage, storageOrOpts?: TxStorage | { readonly storage?: TxStorage }) {
    this.sql = sql;
    this.storage =
      storageOrOpts && "transactionSync" in storageOrOpts
        ? (storageOrOpts as TxStorage)
        : (storageOrOpts as { readonly storage?: TxStorage } | undefined)?.storage;
  }

  private runAtomic<T>(fn: () => T): T {
    if (this.storage) return this.storage.transactionSync(fn);
    try {
      this.sql.exec("BEGIN");
    } catch {
      return fn();
    }
    try {
      const result = fn();
      this.sql.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.sql.exec("ROLLBACK");
      } catch {
        // ignore rollback failure; original error wins
      }
      throw error;
    }
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  get(id: string): TaskRecord | undefined {
    const row = this.sql.exec(`SELECT ${COLUMNS} FROM tock_tasks WHERE id = ?`, id).toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  list(opts?: { channelId?: string | null; status?: TaskStatus | "active" | "all"; limit?: number }): TaskRecord[] {
    const status = opts?.status ?? "active";
    const limit = clampLimit(opts?.limit);
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts?.channelId) {
      where.push("channel_id = ?");
      params.push(opts.channelId);
    }
    if (status === "active") {
      where.push("status NOT IN ('completed', 'dismissed')");
    } else if (status !== "all") {
      where.push("status = ?");
      params.push(status);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const rows = this.sql
      .exec(`SELECT ${COLUMNS} FROM tock_tasks ${clause} ORDER BY updated_at DESC LIMIT ?`, ...params, limit)
      .toArray();
    return rows.map((r) => this.mapRow(r));
  }

  propose(input: {
    title: string;
    description?: string;
    channelId?: string | null;
    source?: string;
    status?: "proposed" | "working" | "to_do";
    dueAt?: number | null;
  }): TaskRecord {
    const title = input.title.trim().slice(0, 200);
    if (!title) throw new Error("task_title_required");
    const norm = normalizeTitle(title);
    const channelId = input.channelId ?? null;
    const activeRows =
      channelId === null
        ? this.sql
            .exec(`SELECT ${COLUMNS} FROM tock_tasks WHERE channel_id IS NULL AND status NOT IN ('completed', 'dismissed')`)
            .toArray()
        : this.sql
            .exec(
              `SELECT ${COLUMNS} FROM tock_tasks WHERE channel_id = ? AND status NOT IN ('completed', 'dismissed')`,
              channelId,
            )
            .toArray();
    for (const r of activeRows) {
      const existing = this.mapRow(r);
      if (normalizeTitle(existing.title) === norm) {
        return existing;
      }
    }
    const id = crypto.randomUUID();
    const now = Date.now();
    const status = input.status ?? "proposed";
    const record: TaskRecord = {
      id,
      title,
      description: (input.description ?? "").trim().slice(0, 2000),
      status,
      channelId: input.channelId ?? null,
      source: (input.source ?? "agent").slice(0, 80),
      summary: "",
      dueAt: input.dueAt ?? null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    this.sql.exec(
      `INSERT INTO tock_tasks (id, title, description, status, channel_id, source, summary, due_at, created_at, updated_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      record.id,
      record.title,
      record.description,
      record.status,
      record.channelId,
      record.source,
      record.summary,
      record.dueAt,
      record.createdAt,
      record.updatedAt,
    );
    this.onChange?.({ action: "upsert", id: record.id, channelId: record.channelId });
    return record;
  }

  updateByAgent(
    id: string,
    patch: {
      status?: AgentTaskStatus;
      summary?: string;
      description?: string;
      channelId?: string | null;
      dueAt?: number | null;
    },
  ): TaskRecord {
    const existing = this.get(id);
    if (!existing) throw new Error(`task_not_found:${id}`);
    if (existing.status === "completed") {
      throw new Error("task_already_completed_by_owner");
    }
    if (patch.status && !VALID_AGENT_STATUSES.has(patch.status)) {
      throw new Error(`task_status_forbidden_for_agent:${String(patch.status)}`);
    }
    const now = Date.now();
    const next: TaskRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      summary: patch.summary !== undefined ? patch.summary.trim().slice(0, 2000) : existing.summary,
      description:
        patch.description !== undefined
          ? patch.description.trim().slice(0, 2000)
          : existing.description,
      channelId: patch.channelId !== undefined ? patch.channelId : existing.channelId,
      dueAt: patch.dueAt !== undefined ? patch.dueAt : existing.dueAt,
      updatedAt: now,
    };
    this.save(next);
    return next;
  }

  suggestDone(id: string, summary: string): TaskRecord {
    return this.updateByAgent(id, { status: "suggested_done", summary });
  }

  move(id: string, channelId: string | null): TaskRecord {
    return this.updateByAgent(id, { channelId });
  }

  decideByOwner(id: string, status: TaskStatus): TaskRecord {
    if (!VALID_TASK_STATUSES.has(status)) {
      throw new Error(`invalid_task_status:${String(status)}`);
    }
    const existing = this.get(id);
    if (!existing) throw new Error(`task_not_found:${id}`);
    const now = Date.now();
    const next: TaskRecord = {
      ...existing,
      status,
      updatedAt: now,
      completedAt: status === "completed" ? now : null,
    };
    this.save(next);
    return next;
  }

  delete(id: string): boolean {
    let deleted = false;
    this.runAtomic(() => {
      this.sql.exec(`UPDATE tock_deliverables SET task_id = NULL WHERE task_id = ?`, id);
      deleted = deleteReturningChanged(this.sql, `DELETE FROM tock_tasks WHERE id = ?`, id);
    });
    if (deleted) this.onChange?.({ action: "delete", id });
    return deleted;
  }

  renderActiveSummary(channelId?: string | null): string {
    const active = this.list({ channelId: channelId ?? undefined, status: "active", limit: 15 });
    if (active.length === 0) return "";
    return active
      .map(
        (t) =>
          `- [${t.id.slice(0, 8)}] (${t.status}) ${t.title}${t.summary ? ` — ${t.summary.slice(0, 120)}` : ""}`,
      )
      .join("\n");
  }

  private save(record: TaskRecord): void {
    this.sql.exec(
      `UPDATE tock_tasks
       SET title = ?, description = ?, status = ?, channel_id = ?, summary = ?, due_at = ?, updated_at = ?, completed_at = ?
       WHERE id = ?`,
      record.title,
      record.description,
      record.status,
      record.channelId,
      record.summary,
      record.dueAt,
      record.updatedAt,
      record.completedAt,
      record.id,
    );
    this.onChange?.({ action: "upsert", id: record.id, channelId: record.channelId });
  }

  private mapRow(r: Record<string, SqlStorageValue>): TaskRecord {
    const rawStatus = String(r.status);
    const st: TaskStatus = VALID_TASK_STATUSES.has(rawStatus) ? (rawStatus as TaskStatus) : "proposed";
    return {
      id: String(r.id),
      title: String(r.title),
      description: String(r.description ?? ""),
      status: st,
      channelId: r.channel_id ? String(r.channel_id) : null,
      source: String(r.source ?? "agent"),
      summary: String(r.summary ?? ""),
      dueAt: r.due_at === null || r.due_at === undefined ? null : Number(r.due_at),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
      completedAt: r.completed_at === null || r.completed_at === undefined ? null : Number(r.completed_at),
    };
  }
}
