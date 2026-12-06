import { sanitizeFtsQuery } from "./memory.js";

export interface TranscriptHit {
  readonly entryId: string;
  readonly channelId: string;
  readonly role: string;
  readonly text: string;
  readonly timestamp?: number;
}

export class TranscriptIndex {
  private readonly sql: SqlStorage;
  private indexed: Set<string> | null = null;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  private ensureIndexed(): Set<string> {
    if (this.indexed) return this.indexed;
    const rows = this.sql
      .exec<{ entry_id: string }>(`SELECT entry_id FROM tock_transcript_fts`)
      .toArray();
    this.indexed = new Set(rows.map((r) => String(r.entry_id)));
    return this.indexed;
  }

  indexEntry(input: {
    readonly entryId: string;
    readonly channelId: string;
    readonly role: string;
    readonly text: string;
    readonly createdAt: number;
  }): boolean {
    const trimmed = input.text.trim();
    if (!trimmed) return false;
    const seen = this.ensureIndexed();
    if (seen.has(input.entryId)) return false;
    this.sql.exec(
      `INSERT INTO tock_transcript_fts (entry_id, channel_id, role, text, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      input.entryId,
      input.channelId,
      input.role,
      trimmed.slice(0, 16_000),
      String(input.createdAt),
    );
    seen.add(input.entryId);
    return true;
  }

  search(query: string, channelId?: string, limit = 10): TranscriptHit[] {
    const fts = sanitizeFtsQuery(query, "AND");
    if (!fts) return [];
    const cap = Math.max(1, Math.min(50, limit));
    const rows = channelId
      ? this.sql
          .exec(
            `SELECT entry_id, channel_id, role, text, created_at
             FROM tock_transcript_fts
             WHERE tock_transcript_fts MATCH ? AND channel_id = ?
             ORDER BY bm25(tock_transcript_fts) ASC, CAST(created_at AS INTEGER) DESC
             LIMIT ?`,
            fts,
            channelId,
            cap,
          )
          .toArray()
      : this.sql
          .exec(
            `SELECT entry_id, channel_id, role, text, created_at
             FROM tock_transcript_fts
             WHERE tock_transcript_fts MATCH ?
             ORDER BY bm25(tock_transcript_fts) ASC, CAST(created_at AS INTEGER) DESC
             LIMIT ?`,
            fts,
            cap,
          )
          .toArray();
    return rows.map((r) => {
      const ts = Number(r.created_at);
      return {
        entryId: String(r.entry_id),
        channelId: String(r.channel_id),
        role: String(r.role),
        text: String(r.text).slice(0, 1200),
        ...(Number.isFinite(ts) && ts > 0 ? { timestamp: ts } : {}),
      };
    });
  }
}
