export type TaskStatus =
  | "proposed"
  | "working"
  | "needs_input"
  | "awaiting_approval"
  | "suggested_done"
  | "to_do"
  | "completed"
  | "dismissed";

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

const VALID_AGENT_STATUSES = new Set<AgentTaskStatus>([
  "proposed",
  "working",
  "needs_input",
  "awaiting_approval",
  "suggested_done",
  "to_do",
  "dismissed",
]);

function normalizeTitle(text: string): string {
  return text.replace(/\s+/g, " ").replace(/[.!]+$/, "").trim().toLowerCase();
}

export class TaskStore {
  private readonly sql: SqlStorage;
  private cache: Map<string, TaskRecord> | null = null;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  private ensureCache(): Map<string, TaskRecord> {
    if (this.cache) return this.cache;
    const rows = this.sql
      .exec(`SELECT * FROM tock_tasks ORDER BY updated_at DESC`)
      .toArray();
    const map = new Map<string, TaskRecord>();
    for (const r of rows) {
      const rec = this.mapRow(r);
      map.set(rec.id, rec);
    }
    this.cache = map;
    return map;
  }

  get(id: string): TaskRecord | undefined {
    return this.ensureCache().get(id);
  }

  list(opts?: { channelId?: string | null; status?: TaskStatus | "active" | "all"; limit?: number }): TaskRecord[] {
    const status = opts?.status ?? "active";
    const limit = opts?.limit ?? 50;
    const out: TaskRecord[] = [];
    for (const task of this.ensureCache().values()) {
      if (opts?.channelId && task.channelId !== opts.channelId) continue;
      if (status === "active") {
        if (task.status === "completed" || task.status === "dismissed") continue;
      } else if (status !== "all" && task.status !== status) {
        continue;
      }
      out.push(task);
      if (out.length >= limit) break;
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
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
    for (const existing of this.ensureCache().values()) {
      if (
        existing.status !== "completed" &&
        existing.status !== "dismissed" &&
        existing.channelId === (input.channelId ?? null) &&
        normalizeTitle(existing.title) === norm
      ) {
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
    this.ensureCache().set(record.id, record);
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
    const existing = this.get(id);
    if (!existing) throw new Error(`task_not_found:${id}`);
    const now = Date.now();
    const next: TaskRecord = {
      ...existing,
      status,
      updatedAt: now,
      completedAt: status === "completed" ? now : existing.completedAt,
    };
    this.save(next);
    return next;
  }

  delete(id: string): boolean {
    if (!this.get(id)) return false;
    this.sql.exec(`DELETE FROM tock_tasks WHERE id = ?`, id);
    this.ensureCache().delete(id);
    return true;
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
    this.ensureCache().set(record.id, record);
  }

  private mapRow(r: Record<string, SqlStorageValue>): TaskRecord {
    const st = String(r.status) as TaskStatus;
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
