import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { ChatUpdate } from "@tock/protocol"
import { ChatUpdate as ChatUpdateSchema } from "@tock/protocol"

/** How many of a chat's changes stay in its journal; a cursor older than the floor reads a snapshot instead. */
const KEEP = 512;
/** Updates pruned per pass: the journal is trimmed in blocks, not on every append. */
const PRUNE_EVERY = 64;

/** A chat's stream: the id that never changes, how far it has been sent, and where its journal starts. */
export interface ChatStreamRow {
  readonly streamId: string;
  readonly seq: number;
  /** A cursor below this cannot be replayed: the rows it names were pruned. */
  readonly floor: number;
  /** The last entry already carried by an update, so a restarted object does not send the transcript again. */
  readonly sentEntry: string | null;
}

/** One change to a chat as it is stored: the update without its type and sequence, which the journal assigns. */
export type ChatPatch = Omit<ChatUpdate, "type" | "seq">;

const decodeUpdate = Schema.decodeUnknownOption(ChatUpdateSchema);

/**
 * A chat's insert-only journal (t3code's thread event log): every change gets the next sequence of the chat's stream and
 * is stored once, and a client replays the rows after its cursor. Nothing is updated in place and nothing is recomputed
 * from in-memory state, so a restarted durable object resumes the same sequence and a reconnecting tab resumes by cursor
 * instead of re-reading the transcript.
 */
export class ChatLog {
  private readonly rows = new Map<string, ChatStreamRow>();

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
    );
    // WITHOUT ROWID: the primary key is the table, so one append is one billed row and not a row plus its index entry
    // (a chat's journal is the one table a turn writes every time).
    sql.exec(
      `CREATE TABLE IF NOT EXISTS tock_chat_events (
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (session_id, seq)
      ) WITHOUT ROWID`,
    );
  }

  /** This chat's stream, created on first use. The id is stored so a restarted object continues the same stream. */
  stream(sessionId: string): ChatStreamRow {
    const known = this.rows.get(sessionId);
    if (known) return known;
    const row = this.sql
      .exec<{ stream_id: string; seq: number; floor: number; sent_entry: string | null }>(
        `SELECT stream_id, seq, floor, sent_entry FROM tock_chat_streams WHERE session_id = ?`,
        sessionId,
      )
      .toArray()[0];
    // The stream row's sequence is written when the chat is created, trimmed or told what the client holds, not on every
    // append (a turn is billed per row written), so a restarted object reads the journal's head instead: the row it kept
    // says where the journal started, never where it ended.
    const head = this.head(sessionId);
    const stream: ChatStreamRow = row
      ? { streamId: String(row.stream_id), seq: Math.max(Number(row.seq), head), floor: Number(row.floor), sentEntry: row.sent_entry === null ? this.lastEntry(sessionId) : String(row.sent_entry) }
      : { streamId: crypto.randomUUID(), seq: head, floor: 0, sentEntry: null };
    if (!row) {
      this.sql.exec(`INSERT INTO tock_chat_streams (session_id, stream_id, seq, floor, sent_entry, created_at) VALUES (?, ?, 0, 0, NULL, ?)`, sessionId, stream.streamId, Date.now());
    }
    this.rows.set(sessionId, stream);
    return stream;
  }

  /** Stores one change at the next sequence of the chat's stream (t3code assigns the sequence where the event is appended). */
  append(sessionId: string, patch: ChatPatch, sentEntry?: string | undefined): ChatUpdate {
    const row = this.stream(sessionId);
    const update = { type: "update", seq: row.seq + 1, ...patch } as ChatUpdate;
    this.sql.exec(`INSERT INTO tock_chat_events (session_id, seq, payload_json, created_at) VALUES (?, ?, ?, ?)`, sessionId, update.seq, JSON.stringify(update), Date.now());
    // One row per change: the sequence lives in the journal itself, and the stream row is written when it is created,
    // trimmed, or told what the client holds — not on every append (a turn is billed per row written).
    this.rows.set(sessionId, { ...row, seq: update.seq, sentEntry: sentEntry ?? row.sentEntry });
    if (update.seq % PRUNE_EVERY === 0) this.prune(sessionId, update.seq);
    return update;
  }

  /** The changes after `seq`, oldest first: a row that does not decode is dropped, never the replay. */
  after(sessionId: string, seq: number, limit = KEEP): ChatUpdate[] {
    const rows = this.sql
      .exec<{ payload_json: string }>(`SELECT payload_json FROM tock_chat_events WHERE session_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`, sessionId, seq, limit)
      .toArray();
    const updates: ChatUpdate[] = [];
    for (const row of rows) {
      const stored = Option.getOrNull(decodeUpdate(JSON.parse(String(row.payload_json))));
      if (stored) updates.push(stored as ChatUpdate);
    }
    return updates;
  }

  /** The journal's newest sequence: an append continues from here, whatever the stream row was last written with. */
  private head(sessionId: string): number {
    const row = this.sql.exec<{ seq: number | null }>(`SELECT MAX(seq) AS seq FROM tock_chat_events WHERE session_id = ?`, sessionId).toArray()[0];
    return Number(row?.seq ?? 0);
  }

  /** The last entry id the journal carried: what a restarted object resumes the "already sent" mark from. */
  private lastEntry(sessionId: string): string | null {
    const row = this.sql
      .exec<{ payload_json: string }>(`SELECT payload_json FROM tock_chat_events WHERE session_id = ? AND payload_json LIKE '%"entries":%' ORDER BY seq DESC LIMIT 1`, sessionId)
      .toArray()[0];
    if (!row) return null;
    const stored = Option.getOrNull(decodeUpdate(JSON.parse(String(row.payload_json)))) as ChatUpdate | null;
    return stored?.entries?.at(-1)?.id ?? null;
  }

  /** Records that the client holds the transcript up to this entry, so the next update does not send it again. */
  markSent(sessionId: string, entryId: string | undefined): void {
    if (entryId === undefined) return;
    const row = this.stream(sessionId);
    if (row.sentEntry === entryId) return;
    this.rows.set(sessionId, { ...row, sentEntry: entryId });
    this.sql.exec(`UPDATE tock_chat_streams SET sent_entry = ? WHERE session_id = ?`, entryId, sessionId);
  }

  /** Whether a cursor can be replayed: the same stream, and not behind what was pruned. */
  replayable(sessionId: string, streamId: string | undefined, seq: number): boolean {
    const row = this.stream(sessionId);
    return (streamId === undefined || streamId === row.streamId) && seq >= row.floor && seq <= row.seq;
  }

  private prune(sessionId: string, seq: number): void {
    const floor = Math.max(0, seq - KEEP);
    this.sql.exec(`DELETE FROM tock_chat_events WHERE session_id = ? AND seq <= ?`, sessionId, floor);
    this.sql.exec(`UPDATE tock_chat_streams SET floor = ? WHERE session_id = ?`, floor, sessionId);
    const row = this.rows.get(sessionId);
    if (row) this.rows.set(sessionId, { ...row, floor });
  }
}
