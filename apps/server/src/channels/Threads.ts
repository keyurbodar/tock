import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import { DoStorage } from "../platform/DoStorage.js";
import { DomainEvents } from "../platform/DomainEvents.js";
import { encodeJson } from "../platform/Json.js";
import * as Clock from "effect/Clock";
import {
  isChannelIcon,
  isChannelTone,
  isPrefixedId,
  MAIN_THREAD_ID,
  newChatId,
  type ChannelIcon,
  type ChannelTone,
  type ThreadMeta,
} from "@kiko/protocol";
import { parseJsonStringList } from "../lib/sql.js";
import { isTriageSession } from "../lib/text.js";
import type { SessionSummary } from "./summary.js";

const UUID_THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Accepts `chat_…` ULIDs, the UUIDs the web app still mints for new channels, and `MAIN_THREAD_ID`. */
export const isThreadId = (value: string): boolean =>
  value === MAIN_THREAD_ID || UUID_THREAD_ID.test(value) || isPrefixedId(value, "chat");

export type ThreadPatch = Partial<
  Pick<
    ThreadMeta,
    "title" | "icon" | "tone" | "pinned" | "archived" | "unread" | "folder" | "snoozedUntil"
  >
>;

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
  parent_thread_id: string | null;
  thread_kind: string;
};

const COLUMNS =
  "id, session, created_at, title, pinned, archived, unread, deleted, folder, snoozed_until, icon, tone, title_source, read_at, reply_at, settled_at, unsettled_at, summary_title, preview, message_count, updated_at, mine, summary_at, brief, model, thinking_level, allowed_mcp_json, allowed_skills_json, email_alias, parent_thread_id, thread_kind";

const DAY_MS = 24 * 60 * 60 * 1_000;
const AUTO_SETTLE_AFTER_DAYS = 7;
export const NEWEST_SETTLED_KEPT = 25;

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

export type ThreadRow = {
  readonly id: string;
  readonly session: string;
  readonly meta: ThreadMeta;
} & SessionSummary;

const toListed = (row: Row): ThreadRow => ({
  id: row.id,
  session: row.session,
  meta: toMeta(row),
  title: row.summary_title,
  preview: row.preview,
  messageCount: row.message_count,
  updatedAt: row.updated_at ?? row.created_at,
  mine: row.mine === 1,
});

type SettleCandidate = Pick<
  Row,
  | "id"
  | "archived"
  | "deleted"
  | "unsettled_at"
  | "pinned"
  | "snoozed_until"
  | "updated_at"
  | "created_at"
>;

export function resolveAutoSettlementAt(input: {
  readonly thread: SettleCandidate;
  readonly held: boolean;
  readonly nowMs: number;
  readonly autoSettleAfterDays: number;
}): number | null {
  const { thread, nowMs } = input;
  if (
    thread.deleted ||
    thread.archived ||
    thread.unsettled_at !== null ||
    thread.id === MAIN_THREAD_ID
  )
    return null;
  if (thread.pinned > 0 || input.held) return null;
  if (thread.snoozed_until !== null && thread.snoozed_until > nowMs) return null;
  const activityAtMs = thread.updated_at ?? thread.created_at;
  const timerWakeAtMs =
    thread.snoozed_until !== null && thread.snoozed_until <= nowMs ? thread.snoozed_until : 0;
  const inactivityAtMs = Math.max(activityAtMs, timerWakeAtMs);
  return inactivityAtMs < nowMs - input.autoSettleAfterDays * DAY_MS ? inactivityAtMs : null;
}

export type SettledCursor = { readonly settledAt: number; readonly threadId?: string };

type PendingSummary = Pick<
  Row,
  "summary_title" | "preview" | "message_count" | "updated_at" | "mine"
>;

export class Threads extends Context.Service<
  Threads,
  {
    readonly session: (threadId: string) => Effect.Effect<string | undefined>;
    readonly threadOfSession: (session: string) => Effect.Effect<string | undefined>;
    readonly thread: (session: string) => Effect.Effect<string>;
    readonly bind: (threadId: string, session: string) => Effect.Effect<void>;
    readonly bindSubagent: (
      childThreadId: string,
      session: string,
      parentThreadId: string,
      title: string,
    ) => Effect.Effect<void>;
    readonly parentOf: (threadId: string) => Effect.Effect<{ id: string; title: string } | null>;
    readonly rebind: (threadId: string, session: string) => Effect.Effect<void>;
    readonly meta: (threadId: string) => Effect.Effect<ThreadMeta | undefined>;
    readonly list: () => Effect.Effect<ThreadRow[]>;
    readonly unsummarized: () => Effect.Effect<{ id: string; session: string }[]>;
    readonly markSummaryAttempted: (threadId: string, at?: number) => Effect.Effect<void>;
    readonly settledCut: () => Effect.Effect<{ before: number; count: number } | null>;
    readonly settledPage: (cursor: SettledCursor, limit: number) => Effect.Effect<ThreadRow[]>;
    readonly search: (query: string, limit: number) => Effect.Effect<ThreadRow[]>;
    readonly update: (threadId: string, patch: ThreadPatch) => Effect.Effect<ThreadMeta>;
    readonly name: (
      threadId: string,
      named: { title: string; icon: ChannelIcon; tone: ChannelTone },
    ) => Effect.Effect<ThreadMeta | null>;
    readonly named: (threadId: string) => Effect.Effect<boolean>;
    readonly replied: (
      threadId: string,
      at: number,
      summary: SessionSummary,
    ) => Effect.Effect<ThreadMeta | null>;
    readonly read: (threadId: string, at: number) => Effect.Effect<ThreadMeta | null>;
    readonly summarize: (threadId: string, summary: SessionSummary) => Effect.Effect<void>;
    readonly sent: (
      threadId: string,
      summary: Pick<SessionSummary, "title" | "preview">,
      at: number,
    ) => Effect.Effect<ThreadMeta | null>;
    readonly autoSettle: (
      nowMs: number,
      held: (session: string) => boolean,
    ) => Effect.Effect<{ threadId: string; meta: ThreadMeta }[]>;
    readonly channelConfig: (threadId: string) => Effect.Effect<ChannelConfig | undefined>;
    readonly channelConfigBySession: (
      session: string,
    ) => Effect.Effect<{ threadId: string; config: ChannelConfig } | undefined>;
    readonly findByEmailAlias: (
      alias: string,
    ) => Effect.Effect<{ threadId: string; session: string } | undefined>;
    readonly configureChannel: (
      threadId: string,
      patch: ChannelConfigPatch,
    ) => Effect.Effect<ChannelConfig>;
    readonly remove: (threadId: string) => Effect.Effect<boolean>;
  }
>()("@kiko/server/channels/Threads") {}

const make = Effect.gen(function* () {
  const { sql } = yield* DoStorage;
  const events = yield* DomainEvents;
  const pendingSent = new Map<string, PendingSummary>();

  const sessionToThread = new Map<string, string>();

  function byId(threadId: string): Row | undefined {
    const row = sql
      .exec<Row>(`SELECT ${COLUMNS} FROM tock_threads WHERE id = ?`, threadId)
      .toArray()[0];
    if (!row) return undefined;
    const pending = pendingSent.get(threadId);
    return pending ? { ...row, ...pending } : { ...row };
  }

  function applyPending(row: Row): Row {
    const pending = pendingSent.get(row.id);
    return pending ? { ...row, ...pending } : { ...row };
  }

  const sessionOfThread = Effect.fn("Threads.session")((threadId: string) =>
    Effect.sync((): string | undefined => {
      const row = sql
        .exec<{ session: string; deleted: number }>(
          "SELECT session, deleted FROM tock_threads WHERE id = ?",
          threadId,
        )
        .toArray()[0];
      if (!row || row.deleted) {
        if (row) sessionToThread.delete(row.session);
        return undefined;
      }
      sessionToThread.set(row.session, threadId);
      return row.session;
    }),
  );

  const threadOfSession = Effect.fn("Threads.threadOfSession")((session: string) =>
    Effect.sync((): string | undefined => {
      const cached = sessionToThread.get(session);
      if (cached !== undefined) return cached;
      const row = sql
        .exec<{ id: string }>(
          "SELECT id FROM tock_threads WHERE session = ? AND deleted = 0",
          session,
        )
        .toArray()[0];
      if (row) sessionToThread.set(session, row.id);
      return row?.id;
    }),
  );

  const thread = Effect.fn("Threads.thread")(function* (session: string): Effect.fn.Return<string> {
    const known = yield* threadOfSession(session);
    if (known) return known;
    // A soft-deleted row still owns this session (UNIQUE constraint): return it
    // without re-binding (and without caching, so threadOfSession stays undefined).
    const deletedRow = sql
      .exec<{ id: string }>(
        "SELECT id FROM tock_threads WHERE session = ? AND deleted != 0 LIMIT 1",
        session,
      )
      .toArray()[0];
    if (deletedRow) return deletedRow.id;
    const id = newChatId();
    yield* bind(id, session);
    return id;
  });

  const bind = Effect.fn("Threads.bind")(function* (
    threadId: string,
    session: string,
  ): Effect.fn.Return<void> {
    const now = yield* Clock.currentTimeMillis;
    const res = sql.exec(
      "INSERT INTO tock_threads (id, session, created_at, summary_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
      threadId,
      session,
      now,
      now,
    );
    if (res.rowsWritten > 0) {
      sessionToThread.set(session, threadId);
      if (!isTriageSession(session))
        yield* events.changed("threads", { action: "upsert", id: threadId });
    }
  });

  const bindSubagent = Effect.fn("Threads.bindSubagent")(function* (
    childThreadId: string,
    session: string,
    parentThreadId: string,
    title: string,
  ): Effect.fn.Return<void> {
    const now = yield* Clock.currentTimeMillis;
    const res = sql.exec(
      `INSERT INTO tock_threads (id, session, created_at, summary_at, title, title_source, parent_thread_id, thread_kind)
       VALUES (?, ?, ?, ?, ?, 'auto', ?, 'subagent')
       ON CONFLICT(id) DO NOTHING`,
      childThreadId,
      session,
      now,
      now,
      title,
      parentThreadId || null,
    );
    if (res.rowsWritten > 0) {
      sessionToThread.set(session, childThreadId);
    }
  });

  const parentOf = Effect.fn("Threads.parentOf")((threadId: string) =>
    Effect.sync((): { id: string; title: string } | null => {
      const row = sql
        .exec<{ parent_thread_id: string | null }>(
          "SELECT parent_thread_id FROM tock_threads WHERE id = ? LIMIT 1",
          threadId,
        )
        .toArray()[0];
      const parentId = row?.parent_thread_id;
      if (!parentId) return null;
      const parent = sql
        .exec<{ id: string; title: string | null; summary_title: string }>(
          "SELECT id, title, summary_title FROM tock_threads WHERE id = ? LIMIT 1",
          parentId,
        )
        .toArray()[0];
      const fallback = parentId === MAIN_THREAD_ID ? "Yuki" : "Untitled";
      return {
        id: parentId,
        title: parent?.title || parent?.summary_title || fallback,
      };
    }),
  );

  const rebind = Effect.fn("Threads.rebind")(function* (
    threadId: string,
    session: string,
  ): Effect.fn.Return<void> {
    const prev = yield* sessionOfThread(threadId);
    if (prev && prev !== session) sessionToThread.delete(prev);
    sql.exec("UPDATE tock_threads SET session = ? WHERE id = ?", session, threadId);
    sessionToThread.set(session, threadId);
  });

  const meta = Effect.fn("Threads.meta")((threadId: string) =>
    Effect.sync((): ThreadMeta | undefined => {
      const row = byId(threadId);
      return row && !row.deleted ? toMeta(row) : undefined;
    }),
  );

  const list = Effect.fn("Threads.list")(() =>
    Effect.sync((): ThreadRow[] => {
      const rows = sql
        .exec<Row>(
          `SELECT ${COLUMNS} FROM tock_threads WHERE deleted = 0 AND thread_kind = 'channel' AND id != ?`,
          MAIN_THREAD_ID,
        )
        .toArray();
      for (const row of rows) sessionToThread.set(row.session, row.id);
      return rows
        .filter((row) => !isTriageSession(row.session))
        .map((row) => toListed(applyPending(row)));
    }),
  );

  const unsummarized = Effect.fn("Threads.unsummarized")(() =>
    Effect.sync((): { id: string; session: string }[] => {
      return sql
        .exec<{ id: string; session: string }>(
          "SELECT id, session FROM tock_threads WHERE deleted = 0 AND thread_kind = 'channel' AND summary_at IS NULL",
        )
        .toArray();
    }),
  );

  const markSummaryAttempted = Effect.fn("Threads.markSummaryAttempted")(
    (threadId: string, at = Date.now()) =>
      Effect.sync((): void => {
        sql.exec(
          "UPDATE tock_threads SET summary_at = ? WHERE id = ? AND summary_at IS NULL",
          at,
          threadId,
        );
      }),
  );

  const settledCut = Effect.fn("Threads.settledCut")(() =>
    Effect.sync((): { before: number; count: number } | null => {
      const times = sql
        .exec<{ settled_at: number | null }>(
          "SELECT settled_at FROM tock_threads WHERE deleted = 0 AND thread_kind = 'channel' AND archived = 1 AND id != ? ORDER BY COALESCE(settled_at, 0) DESC",
          MAIN_THREAD_ID,
        )
        .toArray()
        .map((r) => r.settled_at ?? 0);
      const before = times[NEWEST_SETTLED_KEPT - 1] ?? times.at(-1);
      if (before === undefined) return null;
      return { before, count: times.filter((t) => t < before).length };
    }),
  );

  const settledPage = Effect.fn("Threads.settledPage")((cursor: SettledCursor, limit: number) =>
    Effect.sync((): ThreadRow[] => {
      const rows =
        cursor.threadId !== undefined
          ? sql
              .exec<Row>(
                `SELECT ${COLUMNS} FROM tock_threads
               WHERE deleted = 0 AND thread_kind = 'channel' AND archived = 1 AND id != ?
                 AND (COALESCE(settled_at, 0) < ? OR (COALESCE(settled_at, 0) = ? AND id > ?))
               ORDER BY COALESCE(settled_at, 0) DESC, id ASC
               LIMIT ?`,
                MAIN_THREAD_ID,
                cursor.settledAt,
                cursor.settledAt,
                cursor.threadId,
                limit,
              )
              .toArray()
          : sql
              .exec<Row>(
                `SELECT ${COLUMNS} FROM tock_threads
               WHERE deleted = 0 AND thread_kind = 'channel' AND archived = 1 AND id != ?
                 AND COALESCE(settled_at, 0) < ?
               ORDER BY COALESCE(settled_at, 0) DESC, id ASC
               LIMIT ?`,
                MAIN_THREAD_ID,
                cursor.settledAt,
                limit,
              )
              .toArray();
      return rows.map((row) => toListed(applyPending(row)));
    }),
  );

  const search = Effect.fn("Threads.search")((query: string, limit: number) =>
    Effect.sync((): ThreadRow[] => {
      const needle = query.trim().toLowerCase();
      if (!needle) return [];
      const escaped = needle.replace(/[\\%_]/g, "\\$&");
      const pattern = `%${escaped}%`;
      return sql
        .exec<Row>(
          `SELECT ${COLUMNS} FROM tock_threads
         WHERE deleted = 0 AND thread_kind = 'channel' AND id != ?
           AND (LOWER(COALESCE(title, summary_title)) LIKE ? ESCAPE '\\' OR LOWER(preview) LIKE ? ESCAPE '\\')
         ORDER BY COALESCE(updated_at, created_at) DESC
         LIMIT ?`,
          MAIN_THREAD_ID,
          pattern,
          pattern,
          limit,
        )
        .toArray()
        .map((row) => toListed(applyPending(row)));
    }),
  );

  const update = Effect.fn("Threads.update")(function* (
    threadId: string,
    patch: ThreadPatch,
  ): Effect.fn.Return<ThreadMeta> {
    const row = byId(threadId);
    if (!row || row.deleted) throw new Error("unknown_thread");
    const now = yield* Clock.currentTimeMillis;
    const title = patch.title === undefined ? row.title : patch.title?.trim() || null;
    const next: Row = {
      ...row,
      title,
      title_source: patch.title === undefined ? row.title_source : title === null ? null : "user",
      icon: patch.icon === undefined ? row.icon : patch.icon,
      tone: patch.tone === undefined ? row.tone : patch.tone,
      pinned: patch.pinned === undefined ? row.pinned : patch.pinned ? row.pinned || now : 0,
      unread: patch.unread === undefined ? row.unread : Number(patch.unread),
      read_at: patch.unread === false ? Math.max(row.read_at, row.reply_at) : row.read_at,
      folder: patch.folder === undefined ? row.folder : patch.folder?.trim() || null,
      snoozed_until: patch.snoozedUntil === undefined ? row.snoozed_until : patch.snoozedUntil,
    };
    if (patch.archived === true && row.archived === 0) {
      Object.assign(next, {
        archived: 1,
        settled_at: now,
        unsettled_at: null,
        pinned: 0,
        snoozed_until: null,
      });
    }
    if ((patch.archived === false || patch.pinned === true) && row.archived === 1) {
      Object.assign(next, { archived: 0, settled_at: null, unsettled_at: now });
    }
    return yield* write(next);
  });

  const name = Effect.fn("Threads.name")(function* (
    threadId: string,
    named: { title: string; icon: ChannelIcon; tone: ChannelTone },
  ): Effect.fn.Return<ThreadMeta | null> {
    const row = byId(threadId);
    if (!row || row.deleted) return null;
    const mine = row.title_source === "user";
    const next: Row = {
      ...row,
      icon: named.icon,
      tone: named.tone,
      title: mine ? row.title : named.title,
      title_source: mine ? "user" : "auto",
    };
    if (
      next.icon === row.icon &&
      next.tone === row.tone &&
      next.title === row.title &&
      next.title_source === row.title_source
    )
      return null;
    return yield* write(next);
  });

  const named = Effect.fn("Threads.named")((threadId: string) =>
    Effect.sync((): boolean => {
      const row = sql
        .exec<{ deleted: number; icon: string | null }>(
          "SELECT deleted, icon FROM tock_threads WHERE id = ?",
          threadId,
        )
        .toArray()[0];
      return !row || row.deleted === 1 || row.icon !== null;
    }),
  );

  const replied = Effect.fn("Threads.replied")(function* (
    threadId: string,
    at: number,
    summary: SessionSummary,
  ): Effect.fn.Return<ThreadMeta | null> {
    const row = byId(threadId);
    if (!row || row.deleted) return null;
    pendingSent.delete(threadId);
    const meta = yield* write({
      ...summarized(row, summary),
      reply_at: Math.max(row.reply_at, at),
    });
    return at > row.reply_at ? meta : null;
  });

  const read = Effect.fn("Threads.read")(function* (
    threadId: string,
    at: number,
  ): Effect.fn.Return<ThreadMeta | null> {
    const row = byId(threadId);
    if (!row || row.deleted) return null;
    const readAt = Math.max(row.read_at, at);
    if (readAt === row.read_at && row.unread === 0) return null;
    return yield* write({ ...row, read_at: readAt, unread: 0 });
  });

  const summarize = Effect.fn("Threads.summarize")(function* (
    threadId: string,
    summary: SessionSummary,
  ): Effect.fn.Return<void> {
    const row = byId(threadId);
    if (row && !row.deleted) yield* write(summarized(row, summary));
  });

  const sent = Effect.fn("Threads.sent")(function* (
    threadId: string,
    summary: Pick<SessionSummary, "title" | "preview">,
    at: number,
  ): Effect.fn.Return<ThreadMeta | null> {
    const row = byId(threadId);
    if (!row || row.deleted) return null;
    const nextSummary: PendingSummary = {
      summary_title: row.summary_title || summary.title,
      preview: summary.preview || row.preview,
      message_count: row.message_count + 1,
      updated_at: at,
      mine: 1,
    };
    if (row.archived === 0) {
      pendingSent.set(threadId, nextSummary);
      return null;
    }
    pendingSent.delete(threadId);
    return yield* write({
      ...row,
      ...nextSummary,
      archived: 0,
      settled_at: null,
      unsettled_at: at,
    });
  });

  function summarized(row: Row, summary: SessionSummary): Row {
    return {
      ...row,
      summary_title: summary.title,
      preview: summary.preview,
      message_count: summary.messageCount,
      updated_at: summary.updatedAt,
      mine: Number(summary.mine),
      summary_at: Date.now(),
    };
  }

  const autoSettle = Effect.fn("Threads.autoSettle")(function* (
    nowMs: number,
    held: (session: string) => boolean,
  ): Effect.fn.Return<{ threadId: string; meta: ThreadMeta }[]> {
    const candidates = sql
      .exec<Row>(
        `SELECT ${COLUMNS} FROM tock_threads
         WHERE deleted = 0 AND thread_kind = 'channel' AND archived = 0 AND unsettled_at IS NULL AND pinned = 0 AND id != ?`,
        MAIN_THREAD_ID,
      )
      .toArray();
    const changed: { threadId: string; meta: ThreadMeta }[] = [];
    for (const raw of candidates) {
      const row = applyPending(raw);
      const settledAt = resolveAutoSettlementAt({
        thread: row,
        held: held(row.session),
        nowMs,
        autoSettleAfterDays: AUTO_SETTLE_AFTER_DAYS,
      });
      if (settledAt === null) continue;
      changed.push({
        threadId: row.id,
        meta: yield* write({ ...row, archived: 1, settled_at: settledAt, unsettled_at: null }),
      });
    }
    return changed;
  });

  const channelConfig = Effect.fn("Threads.channelConfig")((threadId: string) =>
    Effect.sync((): ChannelConfig | undefined => {
      const row = byId(threadId);
      if (!row || row.deleted) return undefined;
      return {
        brief: row.brief,
        model: row.model,
        thinkingLevel: row.thinking_level,
        allowedMcp: parseJsonStringList(row.allowed_mcp_json),
        allowedSkills: parseJsonStringList(row.allowed_skills_json),
        emailAlias: row.email_alias,
      };
    }),
  );

  const channelConfigBySession = Effect.fn("Threads.channelConfigBySession")((session: string) =>
    Effect.sync((): { threadId: string; config: ChannelConfig } | undefined => {
      const row = sql
        .exec<Row>(`SELECT ${COLUMNS} FROM tock_threads WHERE session = ? AND deleted = 0`, session)
        .toArray()[0];
      if (!row) return undefined;
      sessionToThread.set(row.session, row.id);
      return {
        threadId: row.id,
        config: {
          brief: row.brief,
          model: row.model,
          thinkingLevel: row.thinking_level,
          allowedMcp: parseJsonStringList(row.allowed_mcp_json),
          allowedSkills: parseJsonStringList(row.allowed_skills_json),
          emailAlias: row.email_alias,
        },
      };
    }),
  );

  const findByEmailAlias = Effect.fn("Threads.findByEmailAlias")((alias: string) =>
    Effect.sync((): { threadId: string; session: string } | undefined => {
      const normalized = alias.trim().toLowerCase();
      if (!normalized) return undefined;
      const row = sql
        .exec<{ id: string; session: string }>(
          "SELECT id, session FROM tock_threads WHERE deleted = 0 AND email_alias = ? LIMIT 1",
          normalized,
        )
        .toArray()[0];
      if (!row) return undefined;
      sessionToThread.set(row.session, row.id);
      return { threadId: row.id, session: row.session };
    }),
  );

  const configureChannel = Effect.fn("Threads.configureChannel")(function* (
    threadId: string,
    patch: ChannelConfigPatch,
  ): Effect.fn.Return<ChannelConfig> {
    const row = byId(threadId);
    if (!row || row.deleted) throw new Error("unknown_thread");
    let emailAlias = row.email_alias;
    if (patch.emailAlias !== undefined) {
      const cleaned = patch.emailAlias ? patch.emailAlias.trim().toLowerCase() : null;
      if (cleaned && !EMAIL_ALIAS_RE.test(cleaned)) {
        throw new Error(`invalid_email_alias:${cleaned}`);
      }
      if (cleaned) {
        const conflict = sql
          .exec<{ id: string }>(
            "SELECT id FROM tock_threads WHERE deleted = 0 AND id != ? AND email_alias = ? LIMIT 1",
            threadId,
            cleaned,
          )
          .toArray()[0];
        if (conflict) throw new Error(`email_alias_taken:${cleaned}`);
      }
      emailAlias = cleaned;
    }
    const next: Row = {
      ...row,
      brief: patch.brief === undefined ? row.brief : patch.brief?.trim() || null,
      model: patch.model === undefined ? row.model : patch.model?.trim() || null,
      thinking_level:
        patch.thinkingLevel === undefined
          ? row.thinking_level
          : patch.thinkingLevel?.trim() || null,
      allowed_mcp_json:
        patch.allowedMcp === undefined
          ? row.allowed_mcp_json
          : patch.allowedMcp === null
            ? null
            : yield* encodeJson(patch.allowedMcp),
      allowed_skills_json:
        patch.allowedSkills === undefined
          ? row.allowed_skills_json
          : patch.allowedSkills === null
            ? null
            : yield* encodeJson(patch.allowedSkills),
      email_alias: emailAlias,
    };
    sql.exec(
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
    if (!isTriageSession(row.session))
      yield* events.changed("threads", { action: "upsert", id: threadId });
    return (yield* channelConfig(threadId))!;
  });

  const remove = Effect.fn("Threads.remove")(function* (
    threadId: string,
  ): Effect.fn.Return<boolean> {
    const row = byId(threadId);
    if (!row || row.deleted) return false;
    pendingSent.delete(threadId);
    sessionToThread.delete(row.session);
    sql.exec("UPDATE tock_threads SET deleted = 1 WHERE id = ?", threadId);
    if (!isTriageSession(row.session))
      yield* events.changed("threads", { action: "delete", id: threadId });
    return true;
  });

  const write = Effect.fnUntraced(function* (next: Row) {
    sql.exec(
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
    if (!isTriageSession(next.session) && next.thread_kind === "channel") {
      yield* events.changed("threads", { action: "upsert", id: next.id });
    }
    return toMeta(next);
  });

  return Threads.of({
    session: sessionOfThread,
    threadOfSession,
    thread,
    bind,
    bindSubagent,
    parentOf,
    rebind,
    meta,
    list,
    unsummarized,
    markSummaryAttempted,
    settledCut,
    settledPage,
    search,
    update,
    name,
    named,
    replied,
    read,
    summarize,
    sent,
    autoSettle,
    channelConfig,
    channelConfigBySession,
    findByEmailAlias,
    configureChannel,
    remove,
  });
});

export const layer = Layer.effect(Threads, make);
