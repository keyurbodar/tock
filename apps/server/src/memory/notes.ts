/**
 * The notification centre's notes, kept on the server so every browser and device sees the same list and read state.
 * A note's id is chosen by whoever raises it and is stable for the event it describes (push:<ts>, turn:<chat>:<at>,
 * needs:<chat>), so the same event raised by two tabs, or by a tab and the server, lands once.
 */
export type NoteTone = "needs" | "done" | "failed";

export interface NoteRow {
  readonly id: string;
  readonly chat: string | null;
  readonly tone: NoteTone;
  readonly title: string;
  readonly body: string;
  readonly at: number;
  readonly read: boolean;
}

export type NoteInput = Omit<NoteRow, "read" | "at"> & { readonly at?: number };

const KEEP = 300;
const PRUNE_EVERY = 64;
const TONES = new Set<NoteTone>(["needs", "done", "failed"]);

type Row = { id: string; chat: string | null; tone: string; title: string; body: string; at: number; read: number };
const toNote = (row: Row): NoteRow => ({ id: row.id, chat: row.chat, tone: TONES.has(row.tone as NoteTone) ? (row.tone as NoteTone) : "done", title: row.title, body: row.body, at: row.at, read: row.read === 1 });

export class NoteStore {
  private inserts = 0;

  constructor(private readonly sql: SqlStorage) {}

  list(): NoteRow[] {
    return [...this.sql.exec<Row>("SELECT id, chat, tone, title, body, at, read FROM tock_notes ORDER BY at DESC LIMIT ?", KEEP)].map(toNote);
  }

  /** Adds notes, or refreshes one whose words changed (a new question replaces a Needs you note and makes it unread). Returns what changed. */
  put(notes: readonly NoteInput[]): NoteRow[] {
    const changed: NoteRow[] = [];
    for (const note of notes) {
      const tone = TONES.has(note.tone) ? note.tone : "done";
      const at = note.at ?? Date.now();
      const before = [...this.sql.exec<Row>("SELECT id, chat, tone, title, body, at, read FROM tock_notes WHERE id = ?", note.id)][0];
      if (before && before.body === note.body && before.title === note.title && before.tone === tone) continue;
      this.sql.exec(
        "INSERT INTO tock_notes (id, chat, tone, title, body, at, read) VALUES (?, ?, ?, ?, ?, ?, 0) ON CONFLICT(id) DO UPDATE SET chat = excluded.chat, tone = excluded.tone, title = excluded.title, body = excluded.body, at = excluded.at, read = 0",
        note.id, note.chat, tone, note.title, note.body, at,
      );
      changed.push({ id: note.id, chat: note.chat, tone, title: note.title, body: note.body, at, read: false });
    }
    if (changed.length) {
      this.inserts += changed.length;
      if (this.inserts >= PRUNE_EVERY) {
        this.inserts = 0;
        const cutoff = this.sql
          .exec<{ at: number }>("SELECT at FROM tock_notes ORDER BY at DESC LIMIT 1 OFFSET ?", KEEP)
          .toArray()[0];
        if (cutoff !== undefined) {
          this.sql.exec("DELETE FROM tock_notes WHERE at <= ?", cutoff.at);
        }
      }
    }
    return changed;
  }

  /** Marks one chat's notes, or all of them, read. */
  read(scope: { readonly chat?: string; readonly all?: boolean }): void {
    if (scope.all) this.sql.exec("UPDATE tock_notes SET read = 1 WHERE read = 0");
    else if (scope.chat) this.sql.exec("UPDATE tock_notes SET read = 1 WHERE read = 0 AND chat = ?", scope.chat);
  }

  drop(ids: readonly string[]): void {
    for (const id of ids) this.sql.exec("DELETE FROM tock_notes WHERE id = ?", id);
  }
}
