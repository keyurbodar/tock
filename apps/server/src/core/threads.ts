import { isChannelIcon, isChannelTone, type ChannelIcon, type ChannelTone, type ThreadMeta } from "@tock/protocol";

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isThreadId = (value: string): boolean => THREAD_ID.test(value);

/** What a client may change. `unread: false` moves the read cursor past the newest reply; `unread: true` marks the chat unread by hand. */
export type ThreadPatch = Partial<Pick<ThreadMeta, "title" | "pinned" | "archived" | "unread" | "folder" | "snoozedUntil">>;

type Row = {
  id: string;
  session: string;
  title: string | null;
  pinned: number;
  archived: number;
  unread: number;
  deleted: number;
  folder: string | null;
  snoozed_until: number | null;
  icon: string | null;
  tone: string | null;
  title_source: string | null;
  read_at: number;
  reply_at: number;
};

const COLUMNS = "id, session, title, pinned, archived, unread, deleted, folder, snoozed_until, icon, tone, title_source, read_at, reply_at";

/**
 * `pinned` holds the epoch ms the chat was pinned at; 0 is unpinned and 1 is a pin from before pins were ordered.
 * `unread` is the owner's manual mark; the chat also reads unread while its newest reply is past the read cursor.
 */
const toMeta = (row: Row): ThreadMeta => ({
  title: row.title,
  titleSource: row.title_source === "user" || row.title_source === "auto" ? row.title_source : null,
  icon: isChannelIcon(row.icon) ? row.icon : null,
  tone: isChannelTone(row.tone) ? row.tone : null,
  readAt: row.read_at,
  pinned: row.pinned > 0,
  pinnedAt: row.pinned > 0 ? row.pinned : null,
  folder: row.folder,
  snoozedUntil: row.snoozed_until,
  archived: row.archived === 1,
  unread: row.unread === 1 || row.reply_at > row.read_at,
});

/**
 * Public thread ids are client-minted UUIDs, so a new chat has its URL before
 * the server knows about it. pi keeps its own session ids; this is the only
 * place the two meet, and where per-thread metadata lives: the title and glyph,
 * and the one read cursor the sidebar dot, the "N new" divider and notifications derive from.
 */
export class ThreadIds {
  readonly #sql: SqlStorage;
  readonly #rows = new Map<string, Row>();
  readonly #threadOf = new Map<string, string>();

  constructor(sql: SqlStorage) {
    this.#sql = sql;
    for (const row of sql.exec<Row>(`SELECT ${COLUMNS} FROM tock_threads`)) {
      this.#remember({ ...row });
    }
  }

  session(threadId: string): string | undefined {
    return this.#rows.get(threadId)?.session;
  }

  thread(session: string): string {
    const known = this.#threadOf.get(session);
    if (known) return known;
    const id = crypto.randomUUID();
    this.bind(id, session);
    return id;
  }

  bind(threadId: string, session: string): void {
    this.#sql.exec(
      "INSERT INTO tock_threads (id, session, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
      threadId,
      session,
      Date.now(),
    );
    if (!this.#rows.has(threadId)) {
      this.#remember({ id: threadId, session, title: null, pinned: 0, archived: 0, unread: 0, deleted: 0, folder: null, snoozed_until: null, icon: null, tone: null, title_source: null, read_at: 0, reply_at: 0 });
    }
  }

  meta(threadId: string): ThreadMeta | undefined {
    const row = this.#rows.get(threadId);
    return row && !row.deleted ? toMeta(row) : undefined;
  }

  update(threadId: string, patch: ThreadPatch): ThreadMeta {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) throw new Error("unknown_thread");
    const title = patch.title === undefined ? row.title : patch.title?.trim() || null;
    return this.#write({
      ...row,
      title,
      title_source: patch.title === undefined ? row.title_source : title === null ? null : "user",
      pinned: patch.pinned === undefined ? row.pinned : patch.pinned ? row.pinned || Date.now() : 0,
      archived: patch.archived === undefined ? row.archived : Number(patch.archived),
      unread: patch.unread === undefined ? row.unread : Number(patch.unread),
      read_at: patch.unread === false ? Math.max(row.read_at, row.reply_at) : row.read_at,
      folder: patch.folder === undefined ? row.folder : patch.folder?.trim() || null,
      snoozed_until: patch.snoozedUntil === undefined ? row.snoozed_until : patch.snoozedUntil,
    });
  }

  /** The namer's pick. Never replaces a title the owner set; the glyph is taken either way. Null when nothing changed. */
  name(threadId: string, named: { title: string; icon: ChannelIcon; tone: ChannelTone }): ThreadMeta | null {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) return null;
    const mine = row.title_source === "user";
    const next: Row = { ...row, icon: named.icon, tone: named.tone, title: mine ? row.title : named.title, title_source: mine ? "user" : "auto" };
    if (next.icon === row.icon && next.tone === row.tone && next.title === row.title && next.title_source === row.title_source) return null;
    return this.#write(next);
  }

  /** The namer has already settled this chat's glyph (it runs once per chat). */
  named(threadId: string): boolean {
    const row = this.#rows.get(threadId);
    return !row || row.deleted === 1 || row.icon !== null;
  }

  /** A reply finished at `at` (its message timestamp). Null when the cursor already knew of it. */
  replied(threadId: string, at: number): ThreadMeta | null {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted || at <= row.reply_at) return null;
    return this.#write({ ...row, reply_at: at });
  }

  /** The owner has seen every message up to `at` (a message timestamp). The cursor only moves forward; a manual unread clears. */
  read(threadId: string, at: number): ThreadMeta | null {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) return null;
    const readAt = Math.max(row.read_at, at);
    if (readAt === row.read_at && row.unread === 0) return null;
    return this.#write({ ...row, read_at: readAt, unread: 0 });
  }

  remove(threadId: string): boolean {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) return false;
    this.#sql.exec("UPDATE tock_threads SET deleted = 1 WHERE id = ?", threadId);
    this.#remember({ ...row, deleted: 1 });
    return true;
  }

  #write(next: Row): ThreadMeta {
    this.#sql.exec(
      "UPDATE tock_threads SET title = ?, title_source = ?, icon = ?, tone = ?, pinned = ?, archived = ?, unread = ?, read_at = ?, reply_at = ?, folder = ?, snoozed_until = ? WHERE id = ?",
      next.title,
      next.title_source,
      next.icon,
      next.tone,
      next.pinned,
      next.archived,
      next.unread,
      next.read_at,
      next.reply_at,
      next.folder,
      next.snoozed_until,
      next.id,
    );
    this.#remember(next);
    return toMeta(next);
  }

  #remember(row: Row): void {
    this.#rows.set(row.id, row);
    this.#threadOf.set(row.session, row.id);
  }
}
