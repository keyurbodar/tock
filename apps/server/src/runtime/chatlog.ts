import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { ChatUpdate } from "@tock/protocol"
import { ChatUpdate as ChatUpdateSchema } from "@tock/protocol"

const KEEP = 512
const PRUNE_EVERY = 64

export interface ChatStreamRow {
  readonly streamId: string
  readonly seq: number
  readonly floor: number
  readonly sentEntry: string | null
  readonly ephemeralFloor: number
}

export type ChatPatch = Omit<ChatUpdate, "type" | "seq">

const decodeUpdate = Schema.decodeUnknownOption(ChatUpdateSchema)

export class ChatLog {
  private readonly rows = new Map<string, ChatStreamRow>()

  constructor(private readonly sql: SqlStorage) {
    sql.exec(
      `CREATE TABLE IF NOT EXISTS tock_chat_streams (
        session_id TEXT PRIMARY KEY,
        stream_id TEXT NOT NULL,
        seq INTEGER NOT NULL DEFAULT 0,
        floor INTEGER NOT NULL DEFAULT 0,
        sent_entry TEXT,
        created_at INTEGER NOT NULL
      )`,
    )
    // WITHOUT ROWID keeps the primary key as the table so one append bills one Cloudflare DO SQLite row, not row + index.
    sql.exec(
      `CREATE TABLE IF NOT EXISTS tock_chat_events (
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (session_id, seq)
      ) WITHOUT ROWID`,
    )
  }

  stream(sessionId: string): ChatStreamRow {
    const known = this.rows.get(sessionId)
    if (known) return known
    const row = this.sql
      .exec<{ stream_id: string; seq: number; floor: number; sent_entry: string | null }>(
        `SELECT stream_id, seq, floor, sent_entry FROM tock_chat_streams WHERE session_id = ?`,
        sessionId,
      )
      .toArray()[0]
    const head = this.head(sessionId)
    const stream: ChatStreamRow = row
      ? {
          streamId: String(row.stream_id),
          seq: Math.max(Number(row.seq), head),
          floor: Number(row.floor),
          sentEntry: row.sent_entry === null ? this.lastEntry(sessionId) : String(row.sent_entry),
          ephemeralFloor: 0,
        }
      : { streamId: crypto.randomUUID(), seq: head, floor: 0, sentEntry: null, ephemeralFloor: 0 }
    if (!row) {
      this.sql.exec(
        `INSERT INTO tock_chat_streams (session_id, stream_id, seq, floor, sent_entry, created_at) VALUES (?, ?, 0, 0, NULL, ?)`,
        sessionId,
        stream.streamId,
        Date.now(),
      )
    }
    this.rows.set(sessionId, stream)
    return stream
  }

  append(sessionId: string, patch: ChatPatch, sentEntry?: string | undefined): ChatUpdate {
    const row = this.stream(sessionId)
    const update = { type: "update", seq: row.seq + 1, ...patch } as ChatUpdate
    this.sql.exec(
      `INSERT INTO tock_chat_events (session_id, seq, payload_json, created_at) VALUES (?, ?, ?, ?)`,
      sessionId,
      update.seq,
      JSON.stringify(update),
      Date.now(),
    )
    this.rows.set(sessionId, { ...row, seq: update.seq, sentEntry: sentEntry ?? row.sentEntry })
    if (update.seq % PRUNE_EVERY === 0) this.prune(sessionId, update.seq)
    return update
  }

  // Advances seq in memory without writing SQLite; ephemeralFloor forces resuming cursors below it onto a fresh snapshot.
  ephemeral(sessionId: string, patch: ChatPatch): ChatUpdate {
    const row = this.stream(sessionId)
    const update = { type: "update", seq: row.seq + 1, ...patch } as ChatUpdate
    this.rows.set(sessionId, { ...row, seq: update.seq, ephemeralFloor: update.seq })
    return update
  }

  after(sessionId: string, seq: number, limit = KEEP): ChatUpdate[] {
    const rows = this.sql
      .exec<{ payload_json: string }>(
        `SELECT payload_json FROM tock_chat_events WHERE session_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`,
        sessionId,
        seq,
        limit,
      )
      .toArray()
    const updates: ChatUpdate[] = []
    for (const row of rows) {
      const stored = Option.getOrNull(decodeUpdate(JSON.parse(String(row.payload_json))))
      if (stored) updates.push(stored as ChatUpdate)
    }
    return updates
  }

  private head(sessionId: string): number {
    const row = this.sql
      .exec<{ seq: number | null }>(`SELECT MAX(seq) AS seq FROM tock_chat_events WHERE session_id = ?`, sessionId)
      .toArray()[0]
    return Number(row?.seq ?? 0)
  }

  private lastEntry(sessionId: string): string | null {
    const row = this.sql
      .exec<{ payload_json: string }>(
        `SELECT payload_json FROM tock_chat_events WHERE session_id = ? AND payload_json LIKE '%"entries":%' ORDER BY seq DESC LIMIT 1`,
        sessionId,
      )
      .toArray()[0]
    if (!row) return null
    const stored = Option.getOrNull(decodeUpdate(JSON.parse(String(row.payload_json)))) as ChatUpdate | null
    return stored?.entries?.at(-1)?.id ?? null
  }

  markSent(sessionId: string, entryId: string | undefined): void {
    if (entryId === undefined) return
    const row = this.stream(sessionId)
    if (row.sentEntry === entryId) return
    this.rows.set(sessionId, { ...row, sentEntry: entryId })
    this.sql.exec(`UPDATE tock_chat_streams SET sent_entry = ? WHERE session_id = ?`, entryId, sessionId)
  }

  replayable(sessionId: string, streamId: string | undefined, seq: number): boolean {
    const row = this.stream(sessionId)
    const minReplayable = Math.max(row.floor, row.ephemeralFloor)
    return (streamId === undefined || streamId === row.streamId) && seq >= minReplayable && seq <= row.seq
  }

  private prune(sessionId: string, seq: number): void {
    const floor = Math.max(0, seq - KEEP)
    this.sql.exec(`DELETE FROM tock_chat_events WHERE session_id = ? AND seq <= ?`, sessionId, floor)
    this.sql.exec(`UPDATE tock_chat_streams SET floor = ? WHERE session_id = ?`, floor, sessionId)
    const row = this.rows.get(sessionId)
    if (row) this.rows.set(sessionId, { ...row, floor })
  }
}
