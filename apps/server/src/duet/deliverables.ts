export type DeliverableKind = "workspace" | "file" | "surface";

export interface DeliverableRecord {
  readonly id: string;
  readonly taskId: string | null;
  readonly channelId: string | null;
  readonly kind: DeliverableKind;
  readonly refId: string;
  readonly title: string;
  readonly summary: string;
  readonly sources: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export class DeliverableStore {
  private readonly sql: SqlStorage;
  private cache: Map<string, DeliverableRecord> | null = null;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  private ensureCache(): Map<string, DeliverableRecord> {
    if (this.cache) return this.cache;
    const rows = this.sql
      .exec(`SELECT * FROM tock_deliverables ORDER BY updated_at DESC LIMIT 200`)
      .toArray();
    const map = new Map<string, DeliverableRecord>();
    for (const r of rows) {
      const rec = this.mapRow(r);
      map.set(rec.id, rec);
    }
    this.cache = map;
    return map;
  }

  get(id: string): DeliverableRecord | undefined {
    return this.ensureCache().get(id);
  }

  list(opts?: { channelId?: string | null; taskId?: string | null; limit?: number }): DeliverableRecord[] {
    const limit = opts?.limit ?? 50;
    return [...this.ensureCache().values()]
      .filter((d) => {
        if (opts?.channelId && d.channelId !== opts.channelId) return false;
        if (opts?.taskId && d.taskId !== opts.taskId) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  publish(input: {
    id?: string;
    taskId?: string | null;
    channelId?: string | null;
    kind: DeliverableKind;
    refId: string;
    title: string;
    summary?: string;
    sources?: readonly string[];
  }): DeliverableRecord {
    const id = (input.id?.trim() || crypto.randomUUID()).slice(0, 80);
    const existing = this.get(id);
    const now = Date.now();
    const record: DeliverableRecord = {
      id,
      taskId: input.taskId !== undefined ? input.taskId : (existing?.taskId ?? null),
      channelId: input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null),
      kind: input.kind,
      refId: input.refId.trim().slice(0, 200),
      title: input.title.trim().slice(0, 160),
      summary: (input.summary ?? existing?.summary ?? "").trim().slice(0, 1000),
      sources: (input.sources ?? existing?.sources ?? [])
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.sql.exec(
      `INSERT INTO tock_deliverables (id, task_id, channel_id, kind, ref_id, title, summary, sources_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         task_id = excluded.task_id,
         channel_id = excluded.channel_id,
         kind = excluded.kind,
         ref_id = excluded.ref_id,
         title = excluded.title,
         summary = excluded.summary,
         sources_json = excluded.sources_json,
         updated_at = excluded.updated_at`,
      record.id,
      record.taskId,
      record.channelId,
      record.kind,
      record.refId,
      record.title,
      record.summary,
      JSON.stringify(record.sources),
      record.createdAt,
      record.updatedAt,
    );
    this.ensureCache().set(record.id, record);
    return record;
  }

  delete(id: string): boolean {
    if (!this.get(id)) return false;
    this.sql.exec(`DELETE FROM tock_deliverables WHERE id = ?`, id);
    this.ensureCache().delete(id);
    return true;
  }

  private mapRow(r: Record<string, SqlStorageValue>): DeliverableRecord {
    const k = String(r.kind);
    return {
      id: String(r.id),
      taskId: r.task_id ? String(r.task_id) : null,
      channelId: r.channel_id ? String(r.channel_id) : null,
      kind: k === "file" || k === "surface" ? k : "workspace",
      refId: String(r.ref_id),
      title: String(r.title),
      summary: String(r.summary ?? ""),
      sources: JSON.parse(String(r.sources_json || "[]")) as string[],
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }
}
