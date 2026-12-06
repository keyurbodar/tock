export interface ReportedItem {
  readonly key: string;
  readonly channelId: string | null;
  readonly summary: string;
  readonly reportedAt: number;
  readonly expiresAt: number | null;
}

const MAX_REPORTED_ITEMS = 500;
const PRUNE_EVERY = 64;

export class ReportLedger {
  private readonly sql: SqlStorage;
  private inserts = 0;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  wasReported(key: string, now = Date.now()): ReportedItem | null {
    const normalized = key.trim();
    if (!normalized) return null;
    const r = this.sql
      .exec<{ key: string; channel_id: string | null; summary: string; reported_at: number; expires_at: number | null }>(
        `SELECT key, channel_id, summary, reported_at, expires_at FROM tock_reported_items WHERE key = ?`,
        normalized,
      )
      .toArray()[0];
    if (!r) return null;
    const item = this.mapRow(r);
    if (item.expiresAt !== null && item.expiresAt <= now) {
      this.sql.exec(`DELETE FROM tock_reported_items WHERE key = ?`, normalized);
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
    this.inserts += 1;
    if (this.inserts % PRUNE_EVERY === 0) {
      this.sql.exec(`DELETE FROM tock_reported_items WHERE expires_at IS NOT NULL AND expires_at <= ?`, now);
      const cutoff = this.sql
        .exec<{ reported_at: number }>(
          `SELECT reported_at FROM tock_reported_items ORDER BY reported_at DESC LIMIT 1 OFFSET ?`,
          MAX_REPORTED_ITEMS,
        )
        .toArray()[0];
      if (cutoff !== undefined) {
        this.sql.exec(`DELETE FROM tock_reported_items WHERE reported_at <= ?`, cutoff.reported_at);
      }
    }
    return { key, channelId, summary, reportedAt: now, expiresAt };
  }

  list(channelId?: string | null, limit = 50): ReportedItem[] {
    const now = Date.now();
    const rows = channelId
      ? this.sql
          .exec<{ key: string; channel_id: string | null; summary: string; reported_at: number; expires_at: number | null }>(
            `SELECT key, channel_id, summary, reported_at, expires_at
             FROM tock_reported_items
             WHERE (expires_at IS NULL OR expires_at > ?)
               AND (channel_id IS NULL OR channel_id = ?)
             ORDER BY reported_at DESC
             LIMIT ?`,
            now,
            channelId,
            limit,
          )
          .toArray()
      : this.sql
          .exec<{ key: string; channel_id: string | null; summary: string; reported_at: number; expires_at: number | null }>(
            `SELECT key, channel_id, summary, reported_at, expires_at
             FROM tock_reported_items
             WHERE expires_at IS NULL OR expires_at > ?
             ORDER BY reported_at DESC
             LIMIT ?`,
            now,
            limit,
          )
          .toArray();
    return rows.map((r) => this.mapRow(r));
  }

  private mapRow(r: { key: string; channel_id: string | null; summary: string; reported_at: number; expires_at: number | null }): ReportedItem {
    return {
      key: String(r.key),
      channelId: r.channel_id ? String(r.channel_id) : null,
      summary: String(r.summary ?? ""),
      reportedAt: Number(r.reported_at),
      expiresAt: r.expires_at === null ? null : Number(r.expires_at),
    };
  }
}
