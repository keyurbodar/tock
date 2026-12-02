export interface ReportedItem {
  readonly key: string;
  readonly channelId: string | null;
  readonly summary: string;
  readonly reportedAt: number;
  readonly expiresAt: number | null;
}

const MAX_REPORTED_ITEMS = 500;

export class ReportLedger {
  private readonly sql: SqlStorage;
  private cache: Map<string, ReportedItem> | null = null;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  private ensureCache(): Map<string, ReportedItem> {
    if (this.cache) return this.cache;
    const now = Date.now();
    this.sql.exec(`DELETE FROM tock_reported_items WHERE expires_at IS NOT NULL AND expires_at <= ?`, now);
    const rows = this.sql
      .exec(`SELECT key, channel_id, summary, reported_at, expires_at FROM tock_reported_items ORDER BY reported_at DESC`)
      .toArray();
    const map = new Map<string, ReportedItem>();
    for (const r of rows) {
      const item: ReportedItem = {
        key: String(r.key),
        channelId: r.channel_id ? String(r.channel_id) : null,
        summary: String(r.summary ?? ""),
        reportedAt: Number(r.reported_at),
        expiresAt: r.expires_at === null ? null : Number(r.expires_at),
      };
      map.set(item.key, item);
    }
    this.cache = map;
    return map;
  }

  wasReported(key: string, now = Date.now()): ReportedItem | null {
    const normalized = key.trim();
    if (!normalized) return null;
    const item = this.ensureCache().get(normalized);
    if (!item) return null;
    if (item.expiresAt !== null && item.expiresAt <= now) {
      this.sql.exec(`DELETE FROM tock_reported_items WHERE key = ?`, normalized);
      this.cache?.delete(normalized);
      return null;
    }
    return item;
  }

  markReported(input: {
    key: string;
    summary?: string;
    channelId?: string | null;
    ttlSeconds?: number;
  }): ReportedItem {
    const key = input.key.trim().slice(0, 200);
    if (!key) throw new Error("report_key_required");
    const now = Date.now();
    const expiresAt =
      typeof input.ttlSeconds === "number" && input.ttlSeconds > 0
        ? now + Math.floor(input.ttlSeconds) * 1000
        : null;
    const summary = (input.summary ?? "").trim().slice(0, 500);
    const channelId = input.channelId ?? null;
    this.sql.exec(
      `INSERT INTO tock_reported_items (key, channel_id, summary, reported_at, expires_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         channel_id = excluded.channel_id,
         summary = excluded.summary,
         reported_at = excluded.reported_at,
         expires_at = excluded.expires_at`,
      key,
      channelId,
      summary,
      now,
      expiresAt,
    );
    const item: ReportedItem = { key, channelId, summary, reportedAt: now, expiresAt };
    const map = this.ensureCache();
    map.set(key, item);
    if (map.size > MAX_REPORTED_ITEMS) {
      this.sql.exec(
        `DELETE FROM tock_reported_items WHERE key NOT IN (
           SELECT key FROM tock_reported_items ORDER BY reported_at DESC LIMIT ?
         )`,
        MAX_REPORTED_ITEMS,
      );
      this.cache = null;
    }
    return item;
  }

  list(channelId?: string | null, limit = 50): ReportedItem[] {
    const now = Date.now();
    const out: ReportedItem[] = [];
    for (const item of this.ensureCache().values()) {
      if (item.expiresAt !== null && item.expiresAt <= now) continue;
      if (channelId && item.channelId && item.channelId !== channelId) continue;
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  }
}
