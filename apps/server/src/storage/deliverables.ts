import { deleteReturningChanged, parseJsonStringList, type StoreChangeListener } from "../lib/sql.js";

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

const COLUMNS = "id, task_id, channel_id, kind, ref_id, title, summary, sources_json, created_at, updated_at";

const VALID_KINDS: ReadonlySet<string> = new Set<DeliverableKind>(["workspace", "file", "surface"]);

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return 50;
  return Math.max(1, Math.min(200, Math.floor(limit)));
}

export class DeliverableStore {
  private readonly sql: SqlStorage;
  private onChange?: StoreChangeListener;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  get(id: string): DeliverableRecord | undefined {
    const row = this.sql
      .exec(`SELECT ${COLUMNS} FROM tock_deliverables WHERE id = ?`, id)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  list(opts?: { channelId?: string | null; taskId?: string | null; limit?: number }): DeliverableRecord[] {
    const limit = clampLimit(opts?.limit);
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts?.channelId) {
      where.push("channel_id = ?");
      params.push(opts.channelId);
    }
    if (opts?.taskId) {
      where.push("task_id = ?");
      params.push(opts.taskId);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const rows = this.sql
      .exec(`SELECT ${COLUMNS} FROM tock_deliverables ${clause} ORDER BY updated_at DESC LIMIT ?`, ...params, limit)
      .toArray();
    return rows.map((r) => this.mapRow(r));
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
    if (!VALID_KINDS.has(input.kind)) {
      throw new Error(`invalid_deliverable_kind:${String(input.kind)}`);
    }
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
    this.onChange?.({ action: "upsert", id: record.id, channelId: record.channelId });
    return record;
  }

  delete(id: string): boolean {
    const deleted = deleteReturningChanged(this.sql, `DELETE FROM tock_deliverables WHERE id = ?`, id);
    if (deleted) this.onChange?.({ action: "delete", id });
    return deleted;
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
      sources: parseJsonStringList(r.sources_json) ?? [],
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }
}
