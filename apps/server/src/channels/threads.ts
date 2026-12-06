import { isChannelIcon, isChannelTone, MAIN_THREAD_ID, type ChannelIcon, type ChannelTone, type ThreadMeta } from "@tock/protocol";
import { isTriageSession } from "../scheduling/routines.js";
import type { SessionSummary } from "./summary.js";

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isThreadId = (value: string): boolean => THREAD_ID.test(value);

/** What a client may change. `unread: false` moves the read cursor past the newest reply; `unread: true` marks the chat unread by hand. */
export type ThreadPatch = Partial<Pick<ThreadMeta, "title" | "pinned" | "archived" | "unread" | "folder" | "snoozedUntil">>;

export interface ChannelConfig {
  readonly brief: string | null;
  readonly model: string | null;
  readonly thinkingLevel: string | null;
  readonly allowedMcp: readonly string[] | null;
  readonly allowedSkills: readonly string[] | null;
  readonly emailAlias: string | null;
}

export type ChannelConfigPatch = Partial<ChannelConfig>;

const EMAIL_ALIAS_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;

function parseStringList(raw: string | null): readonly string[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : null;
  } catch {
    return null;
  }
}

type Row = {
  id: string;
  session: string;
  created_at: number;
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
  settled_at: number | null;
  unsettled_at: number | null;
  summary_title: string;
  preview: string;
  message_count: number;
  updated_at: number | null;
  mine: number;
  summary_at: number | null;
  brief: string | null;
  model: string | null;
  thinking_level: string | null;
  allowed_mcp_json: string | null;
  allowed_skills_json: string | null;
  email_alias: string | null;
};

const COLUMNS =
  "id, session, created_at, title, pinned, archived, unread, deleted, folder, snoozed_until, icon, tone, title_source, read_at, reply_at, settled_at, unsettled_at, summary_title, preview, message_count, updated_at, mine, summary_at, brief, model, thinking_level, allowed_mcp_json, allowed_skills_json, email_alias";

const DAY_MS = 24 * 60 * 60 * 1_000;
/** t3code:packages/contracts/src/settings.ts DEFAULT_SIDEBAR_AUTO_SETTLE_AFTER_DAYS. */
export const AUTO_SETTLE_AFTER_DAYS = 7;
/** t3code:apps/server/src/orchestration-v2/ShellStream.ts NEWEST_SETTLED_KEPT: the list carries this many settled chats; older ones page. */
export const NEWEST_SETTLED_KEPT = 25;

/**
 * `pinned` holds the epoch ms the chat was pinned at; 0 is unpinned and 1 is a pin from before pins were ordered.
 * `unread` is the owner's manual mark; the chat also reads unread while its newest reply is past the read cursor.
 * `archived` is t3code's settledOverride "settled", with `settled_at` its settle time; `unsettled_at` is set once the
 * owner un-settles, which (as t3code's settledOverride "active") keeps the chat out of automatic settling.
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
  settledAt: row.archived === 1 ? row.settled_at : null,
  unread: row.unread === 1 || row.reply_at > row.read_at,
});

/** A chat's list row: its metadata and the summary kept at write time, so listing never reads a transcript. */
export type ThreadRow = { readonly id: string; readonly session: string; readonly meta: ThreadMeta } & SessionSummary;

const toListed = (row: Row): ThreadRow => ({
  id: row.id,
  session: row.session,
  meta: toMeta(row),
  title: row.summary_title,
  preview: row.preview,
  messageCount: row.message_count,
  updatedAt: row.updated_at,
  mine: row.mine === 1,
});

type SettleCandidate = Pick<Row, "id" | "archived" | "deleted" | "unsettled_at" | "pinned" | "snoozed_until" | "updated_at" | "created_at">;

/**
 * t3code:apps/server/src/orchestration-v2/ThreadSettlementService.ts resolveAutoSettlementAt, for Tock's chats (no pull
 * requests): a chat nobody has touched for `autoSettleAfterDays` settles, dated at its last activity. Never a chat that is
 * settled, was un-settled by hand, is pinned, snoozed, or held (working, asking, or with a queued send).
 */
export function resolveAutoSettlementAt(input: { readonly thread: SettleCandidate; readonly held: boolean; readonly nowMs: number; readonly autoSettleAfterDays: number }): number | null {
  const { thread, nowMs } = input;
  if (thread.deleted || thread.archived || thread.unsettled_at !== null || thread.id === MAIN_THREAD_ID) return null;
  if (thread.pinned > 0 || input.held) return null;
  if (thread.snoozed_until !== null && thread.snoozed_until > nowMs) return null;
  const activityAtMs = thread.updated_at ?? thread.created_at;
  const timerWakeAtMs = thread.snoozed_until !== null && thread.snoozed_until <= nowMs ? thread.snoozed_until : 0;
  const inactivityAtMs = Math.max(activityAtMs, timerWakeAtMs);
  return inactivityAtMs < nowMs - input.autoSettleAfterDays * DAY_MS ? inactivityAtMs : null;
}

/** t3code's OrchestrationV2OlderSettledCursor: a page starts below this settle time, or below this chat on a tie. */
export type SettledCursor = { readonly settledAt: number; readonly threadId?: string };

const settledOrder = (a: Row, b: Row) => (b.settled_at ?? 0) - (a.settled_at ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const belowCursor = (row: Row, cursor: SettledCursor) => {
  const at = row.settled_at ?? 0;
  return at < cursor.settledAt || (at === cursor.settledAt && cursor.threadId !== undefined && row.id > cursor.threadId);
};

/**
 * Public thread ids are client-minted UUIDs, so a new chat has its URL before
 * the server knows about it. pi keeps its own session ids; this is the only
 * place the two meet, and where per-thread metadata lives: the title and glyph,
 * the one read cursor the sidebar dot, the "N new" divider and notifications derive from, the settle lifecycle, and
 * the list summary (title, preview, count, last activity), kept as messages land.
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

  /** The chat a pi session already belongs to, without minting one. */
  threadOfSession(session: string): string | undefined {
    return this.#threadOf.get(session);
  }

  thread(session: string): string {
    const known = this.#threadOf.get(session);
    if (known) return known;
    const id = crypto.randomUUID();
    this.bind(id, session);
    return id;
  }

  bind(threadId: string, session: string): void {
    const now = Date.now();
    this.#sql.exec(
      "INSERT INTO tock_threads (id, session, created_at, summary_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
      threadId,
      session,
      now,
      now,
    );
    if (!this.#rows.has(threadId)) {
      this.#remember({
        id: threadId, session, created_at: now, title: null, pinned: 0, archived: 0, unread: 0, deleted: 0, folder: null, snoozed_until: null, icon: null, tone: null,
        title_source: null, read_at: 0, reply_at: 0, settled_at: null, unsettled_at: null, summary_title: "", preview: "", message_count: 0, updated_at: null, mine: 0, summary_at: now,
        brief: null, model: null, thinking_level: null, allowed_mcp_json: null, allowed_skills_json: null, email_alias: null,
      });
    }
  }

  meta(threadId: string): ThreadMeta | undefined {
    const row = this.#rows.get(threadId);
    return row && !row.deleted ? toMeta(row) : undefined;
  }

  list(): ThreadRow[] {
    return [...this.#rows.values()]
      .filter((row) => !row.deleted && row.id !== MAIN_THREAD_ID && !isTriageSession(row.session))
      .map(toListed);
  }

  /** Chats whose summary predates summary rows; the list fills them once from their history. */
  unsummarized(): { id: string; session: string }[] {
    return [...this.#rows.values()].filter((row) => !row.deleted && row.summary_at === null).map(({ id, session }) => ({ id, session }));
  }

  /**
   * The list's settled cut (t3code ShellStream shellTrimFacts): the newest NEWEST_SETTLED_KEPT settled chats stay in
   * the list, older ones are counted and paged with `settledPage`. Null when nothing is settled.
   */
  settledCut(): { before: number; count: number } | null {
    const settled = [...this.#rows.values()].filter((row) => !row.deleted && row.archived === 1 && row.id !== MAIN_THREAD_ID);
    const times = settled.map((row) => row.settled_at ?? 0).sort((a, b) => b - a);
    const before = times[NEWEST_SETTLED_KEPT - 1] ?? times.at(-1);
    if (before === undefined) return null;
    return { before, count: settled.filter((row) => (row.settled_at ?? 0) < before).length };
  }

  /** t3code getOlderSettledThreads: settled chats below the cursor, newest settle first, ties by id. */
  settledPage(cursor: SettledCursor, limit: number): ThreadRow[] {
    return [...this.#rows.values()]
      .filter((row) => !row.deleted && row.archived === 1 && row.id !== MAIN_THREAD_ID && belowCursor(row, cursor))
      .sort(settledOrder)
      .slice(0, limit)
      .map(toListed);
  }

  /** Chats whose title or latest message holds the query, most recently active first: the palette's search beyond its recent chats. */
  search(query: string, limit: number): ThreadRow[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return [...this.#rows.values()]
      .filter((row) => !row.deleted && row.id !== MAIN_THREAD_ID && [row.title ?? row.summary_title, row.preview].some((text) => text.toLowerCase().includes(needle)))
      .sort((a, b) => (b.updated_at ?? b.created_at) - (a.updated_at ?? a.created_at))
      .slice(0, limit)
      .map(toListed);
  }

  update(threadId: string, patch: ThreadPatch): ThreadMeta {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) throw new Error("unknown_thread");
    const now = Date.now();
    const title = patch.title === undefined ? row.title : patch.title?.trim() || null;
    const next: Row = {
      ...row,
      title,
      title_source: patch.title === undefined ? row.title_source : title === null ? null : "user",
      pinned: patch.pinned === undefined ? row.pinned : patch.pinned ? row.pinned || now : 0,
      unread: patch.unread === undefined ? row.unread : Number(patch.unread),
      read_at: patch.unread === false ? Math.max(row.read_at, row.reply_at) : row.read_at,
      folder: patch.folder === undefined ? row.folder : patch.folder?.trim() || null,
      snoozed_until: patch.snoozedUntil === undefined ? row.snoozed_until : patch.snoozedUntil,
    };
    // t3code Orchestrator thread.settle: settling clears the pin and the snooze; thread.unsettle and thread.pin bring a
    // settled chat back and mark it un-settled by hand.
    if (patch.archived === true && row.archived === 0) Object.assign(next, { archived: 1, settled_at: now, unsettled_at: null, pinned: 0, snoozed_until: null });
    if ((patch.archived === false || patch.pinned === true) && row.archived === 1) Object.assign(next, { archived: 0, settled_at: null, unsettled_at: now });
    return this.#write(next);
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

  /**
   * A turn ended: the list summary is recomputed from the history, and a reply finished at `at` (its message timestamp)
   * moves the reply mark. One row write for both. The meta when the reply mark moved, else null.
   */
  replied(threadId: string, at: number, summary: SessionSummary): ThreadMeta | null {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) return null;
    const meta = this.#write({ ...this.#summarized(row, summary), reply_at: Math.max(row.reply_at, at) });
    return at > row.reply_at ? meta : null;
  }

  /** The owner has seen every message up to `at` (a message timestamp). The cursor only moves forward; a manual unread clears. */
  read(threadId: string, at: number): ThreadMeta | null {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) return null;
    const readAt = Math.max(row.read_at, at);
    if (readAt === row.read_at && row.unread === 0) return null;
    return this.#write({ ...row, read_at: readAt, unread: 0 });
  }

  /** The list summary filled once from the history, for a chat from before summary rows. */
  summarize(threadId: string, summary: SessionSummary): void {
    const row = this.#rows.get(threadId);
    if (row && !row.deleted) this.#write(this.#summarized(row, summary));
  }

  /**
   * The owner sent a message: the list shows it at once without reading the history, held in memory only, since the
   * turn's end writes the summary from the history (the write budget allows one thread-row write per turn). A settled
   * chat comes back (t3code: a resumed thread is active again), which is written; its meta is returned then.
   */
  sent(threadId: string, summary: Pick<SessionSummary, "title" | "preview">, at: number): ThreadMeta | null {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) return null;
    const next: Row = { ...row, summary_title: row.summary_title || summary.title, preview: summary.preview || row.preview, message_count: row.message_count + 1, updated_at: at, mine: 1 };
    if (row.archived === 0) return void this.#remember(next), null;
    return this.#write({ ...next, archived: 0, settled_at: null, unsettled_at: at });
  }

  #summarized(row: Row, summary: SessionSummary): Row {
    return { ...row, summary_title: summary.title, preview: summary.preview, message_count: summary.messageCount, updated_at: summary.updatedAt, mine: Number(summary.mine), summary_at: Date.now() };
  }

  /** t3code ThreadSettlementService's sweep: settles every candidate idle past the default, and returns what changed. */
  autoSettle(nowMs: number, held: (session: string) => boolean): { threadId: string; meta: ThreadMeta }[] {
    const changed: { threadId: string; meta: ThreadMeta }[] = [];
    for (const row of this.#rows.values()) {
      const settledAt = resolveAutoSettlementAt({ thread: row, held: held(row.session), nowMs, autoSettleAfterDays: AUTO_SETTLE_AFTER_DAYS });
      if (settledAt === null) continue;
      changed.push({ threadId: row.id, meta: this.#write({ ...row, archived: 1, settled_at: settledAt, unsettled_at: null }) });
    }
    return changed;
  }

  channelConfig(threadId: string): ChannelConfig | undefined {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) return undefined;
    return {
      brief: row.brief,
      model: row.model,
      thinkingLevel: row.thinking_level,
      allowedMcp: parseStringList(row.allowed_mcp_json),
      allowedSkills: parseStringList(row.allowed_skills_json),
      emailAlias: row.email_alias,
    };
  }

  channelConfigBySession(session: string): { threadId: string; config: ChannelConfig } | undefined {
    const threadId = this.#threadOf.get(session);
    if (!threadId) return undefined;
    const config = this.channelConfig(threadId);
    return config ? { threadId, config } : undefined;
  }

  findByEmailAlias(alias: string): { threadId: string; session: string } | undefined {
    const normalized = alias.trim().toLowerCase();
    if (!normalized) return undefined;
    for (const row of this.#rows.values()) {
      if (!row.deleted && row.email_alias === normalized) {
        return { threadId: row.id, session: row.session };
      }
    }
    return undefined;
  }

  configureChannel(threadId: string, patch: ChannelConfigPatch): ChannelConfig {
    const row = this.#rows.get(threadId);
    if (!row || row.deleted) throw new Error("unknown_thread");
    let emailAlias = row.email_alias;
    if (patch.emailAlias !== undefined) {
      const cleaned = patch.emailAlias ? patch.emailAlias.trim().toLowerCase() : null;
      if (cleaned && !EMAIL_ALIAS_RE.test(cleaned)) {
        throw new Error(`invalid_email_alias:${cleaned}`);
      }
      if (cleaned) {
        for (const other of this.#rows.values()) {
          if (!other.deleted && other.id !== threadId && other.email_alias === cleaned) {
            throw new Error(`email_alias_taken:${cleaned}`);
          }
        }
      }
      emailAlias = cleaned;
    }
    const next: Row = {
      ...row,
      brief: patch.brief === undefined ? row.brief : patch.brief?.trim() || null,
      model: patch.model === undefined ? row.model : patch.model?.trim() || null,
      thinking_level:
        patch.thinkingLevel === undefined ? row.thinking_level : patch.thinkingLevel?.trim() || null,
      allowed_mcp_json:
        patch.allowedMcp === undefined
          ? row.allowed_mcp_json
          : patch.allowedMcp === null
            ? null
            : JSON.stringify(patch.allowedMcp),
      allowed_skills_json:
        patch.allowedSkills === undefined
          ? row.allowed_skills_json
          : patch.allowedSkills === null
            ? null
            : JSON.stringify(patch.allowedSkills),
      email_alias: emailAlias,
    };
    this.#sql.exec(
      `UPDATE tock_threads
       SET brief = ?, model = ?, thinking_level = ?, allowed_mcp_json = ?, allowed_skills_json = ?, email_alias = ?
       WHERE id = ?`,
      next.brief,
      next.model,
      next.thinking_level,
      next.allowed_mcp_json,
      next.allowed_skills_json,
      next.email_alias,
      next.id,
    );
    this.#remember(next);
    return this.channelConfig(threadId)!;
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
      `UPDATE tock_threads SET title = ?, title_source = ?, icon = ?, tone = ?, pinned = ?, archived = ?, unread = ?, read_at = ?, reply_at = ?, folder = ?, snoozed_until = ?,
        settled_at = ?, unsettled_at = ?, summary_title = ?, preview = ?, message_count = ?, updated_at = ?, mine = ?, summary_at = ? WHERE id = ?`,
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
      next.settled_at,
      next.unsettled_at,
      next.summary_title,
      next.preview,
      next.message_count,
      next.updated_at,
      next.mine,
      next.summary_at,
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
