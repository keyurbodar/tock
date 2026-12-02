import { validateVisual } from "@tock/protocol/visual/contract";

const MAX_OPEN_SURFACES = 25;

export interface SurfaceRecord {
  readonly id: string;
  readonly channelId: string | null;
  readonly title: string;
  readonly html: string;
  readonly status: "open" | "closed";
  readonly version: number;
  readonly updatedAt: number;
}

export class SurfaceStore {
  private readonly sql: SqlStorage;
  private cache: Map<string, SurfaceRecord> | null = null;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  private ensureCache(): Map<string, SurfaceRecord> {
    if (this.cache) return this.cache;
    const rows = this.sql
      .exec(`SELECT id, channel_id, title, spec_json, status, version, updated_at FROM tock_surfaces ORDER BY updated_at DESC`)
      .toArray();
    const map = new Map<string, SurfaceRecord>();
    for (const r of rows) {
      const rec = this.mapRow(r);
      map.set(rec.id, rec);
    }
    this.cache = map;
    return map;
  }

  get(id: string): SurfaceRecord | undefined {
    return this.ensureCache().get(id);
  }

  list(opts?: { channelId?: string | null; status?: "open" | "closed" | "all" }): SurfaceRecord[] {
    const status = opts?.status ?? "open";
    return [...this.ensureCache().values()]
      .filter((s) => {
        if (status !== "all" && s.status !== status) return false;
        if (opts?.channelId && s.channelId && s.channelId !== opts.channelId) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  upsert(input: {
    id?: string;
    channelId?: string | null;
    title: string;
    html: string;
  }): SurfaceRecord {
    const title = input.title.trim().slice(0, 140);
    const problems = validateVisual(title, input.html);
    if (problems.length > 0) {
      throw new Error(`invalid_surface:\n- ${problems.join("\n- ")}`);
    }
    const id = (input.id?.trim() || crypto.randomUUID()).slice(0, 80);
    const existing = this.get(id);
    const now = Date.now();
    const version = (existing?.version ?? 0) + 1;
    const channelId = input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null);

    this.sql.exec(
      `INSERT INTO tock_surfaces (id, channel_id, title, spec_json, status, version, updated_at)
       VALUES (?, ?, ?, ?, 'open', ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         channel_id = excluded.channel_id,
         title = excluded.title,
         spec_json = excluded.spec_json,
         status = 'open',
         version = excluded.version,
         updated_at = excluded.updated_at`,
      id,
      channelId,
      title,
      input.html,
      version,
      now,
    );

    const record: SurfaceRecord = {
      id,
      channelId,
      title,
      html: input.html,
      status: "open",
      version,
      updatedAt: now,
    };
    const cache = this.ensureCache();
    cache.set(id, record);

    const open = [...cache.values()]
      .filter((s) => s.status === "open")
      .sort((a, b) => b.updatedAt - a.updatedAt);
    if (open.length > MAX_OPEN_SURFACES) {
      for (const stale of open.slice(MAX_OPEN_SURFACES)) {
        this.sql.exec(`UPDATE tock_surfaces SET status = 'closed' WHERE id = ?`, stale.id);
        cache.set(stale.id, { ...stale, status: "closed" });
      }
    }
    return record;
  }

  close(id: string): SurfaceRecord | null {
    const existing = this.get(id);
    if (!existing) return null;
    const now = Date.now();
    this.sql.exec(`UPDATE tock_surfaces SET status = 'closed', updated_at = ? WHERE id = ?`, now, id);
    const next: SurfaceRecord = { ...existing, status: "closed", updatedAt: now };
    this.ensureCache().set(id, next);
    return next;
  }

  delete(id: string): boolean {
    if (!this.get(id)) return false;
    this.sql.exec(`DELETE FROM tock_surfaces WHERE id = ?`, id);
    this.ensureCache().delete(id);
    return true;
  }

  private mapRow(r: Record<string, SqlStorageValue>): SurfaceRecord {
    return {
      id: String(r.id),
      channelId: r.channel_id ? String(r.channel_id) : null,
      title: String(r.title),
      html: String(r.spec_json),
      status: r.status === "closed" ? "closed" : "open",
      version: Number(r.version ?? 1),
      updatedAt: Number(r.updated_at),
    };
  }
}
