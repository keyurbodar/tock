import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import { DoStorage } from "../platform/DoStorage.js";
import type { VaultKeyMissing } from "../storage/Vault.js";
import * as Clock from "effect/Clock";
import type { Api, Model, Models } from "@earendil-works/pi-ai";
import { MEMORY_TOPICS, type MemoryTopic } from "@kiko/protocol";
import { pruneByCutoff, sanitizeFtsQuery } from "../lib/sql.js";
import type { MemoryItem } from "../types.js";
import {
  consolidateMemoryWithModel,
  listConsolidationFailureRows,
  recordConsolidationFailureRow,
  type MemoryBatchInput,
  type MemoryConsolidationFailure,
  ConsolidationFailed,
} from "./consolidate.js";
import {
  EmbeddingFailed,
  Embeddings,
  encodeEmbedding,
  rankEmbeddedRows,
  reciprocalRankFusion,
} from "./Embeddings.js";

const MAX_REVISIONS = 50;
const MAX_RECALL_CACHE_ENTRIES = 64;
const MEMORY_TOPIC_SET: ReadonlySet<string> = new Set(MEMORY_TOPICS);
const ITEM_COLS =
  "id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at";

export type MemoryScope =
  | { readonly kind: "core" }
  | { readonly kind: "channel"; readonly channelId: string };

export interface MemoryResetResult {
  readonly clearedCore: boolean;
  readonly clearedChannels: number;
  readonly clearedItems: number;
}

export interface MemoryRevision {
  id: number;
  version: number;
  source: string;
  content: string;
  createdAt: number;
}

export interface ChannelMemoryDoc {
  channelId: string;
  content: string;
  version: number;
  updatedAt: number;
}

function normalizeFact(text: string): string {
  return text
    .replace(/^\s*[-*]\s*/, "")
    .replace(/\s+/g, " ")
    .replace(/[.!]+$/, "")
    .trim()
    .toLowerCase();
}

function channelFilter(
  channelId: string | null | undefined,
  col = "channel_id",
  opts: { readonly exact?: boolean; readonly prioritize?: boolean } = {},
) {
  if (!channelId) {
    return {
      clause: "",
      orderPrefix: "",
      whereParams: [] as SqlStorageValue[],
      orderParams: [] as SqlStorageValue[],
    };
  }
  return {
    clause: opts.exact ? ` AND ${col} = ?` : ` AND (${col} IS NULL OR ${col} = ?)`,
    orderPrefix: opts.prioritize ? `CASE WHEN ${col} = ? THEN 0 ELSE 1 END, ` : "",
    whereParams: [channelId] as SqlStorageValue[],
    orderParams: (opts.prioritize ? [channelId] : []) as SqlStorageValue[],
  };
}

function scopeRevisionSpec(scope: MemoryScope): {
  readonly table: string;
  readonly where?: string;
  readonly params: readonly SqlStorageValue[];
} {
  return scope.kind === "core"
    ? { table: "tock_memory_revisions", params: [] }
    : {
        table: "tock_channel_memory_revisions",
        where: "channel_id = ?",
        params: [scope.channelId],
      };
}

export class Memory extends Context.Service<
  Memory,
  {
    readonly hasEmbedder: () => Effect.Effect<boolean>;
    readonly invalidateCaches: () => Effect.Effect<void>;
    readonly getCore: () => Effect.Effect<{ content: string; version: number; updatedAt: number }>;
    readonly getChannelMemory: (channelId: string) => Effect.Effect<ChannelMemoryDoc>;
    readonly listRevisions: (scope: MemoryScope, limit?: number) => Effect.Effect<MemoryRevision[]>;
    readonly listCoreRevisions: (limit?: number) => Effect.Effect<MemoryRevision[]>;
    readonly listChannelRevisions: (
      channelId: string,
      limit?: number,
    ) => Effect.Effect<MemoryRevision[]>;
    readonly restoreRevision: (
      scope: MemoryScope,
      revisionId: number,
    ) => Effect.Effect<{ restored: boolean; version?: number }>;
    readonly restoreCoreRevision: (
      revisionId: number,
    ) => Effect.Effect<{ restored: boolean; version?: number }>;
    readonly restoreChannelRevision: (
      channelId: string,
      revisionId: number,
    ) => Effect.Effect<{ restored: boolean; version?: number }>;
    readonly search: (
      query: string,
      limit?: number,
      channelId?: string | null,
    ) => Effect.Effect<MemoryItem[]>;
    readonly searchHybrid: (
      query: string,
      limit?: number,
      channelId?: string | null,
    ) => Effect.Effect<MemoryItem[], EmbeddingFailed>;
    readonly reset: (channelId?: string | null) => Effect.Effect<MemoryResetResult>;
    readonly recordConsolidationFailure: (sessionId: string, error: string) => Effect.Effect<void>;
    readonly listConsolidationFailures: (
      limit?: number,
    ) => Effect.Effect<MemoryConsolidationFailure[]>;
    readonly applyBatchWithEmbeddings: (
      batch: MemoryBatchInput,
    ) => Effect.Effect<{ addedIds: string[] }, EmbeddingFailed>;
    readonly recent: (limit?: number, channelId?: string | null) => Effect.Effect<MemoryItem[]>;
    readonly listTopics: (
      channelId?: string | null,
    ) => Effect.Effect<Array<{ topic: MemoryTopic; count: number; items: MemoryItem[] }>>;
    readonly deleteTopic: (topic: MemoryTopic, channelId?: string | null) => Effect.Effect<number>;
    readonly applyBatch: (batch: MemoryBatchInput) => Effect.Effect<{ addedIds: string[] }>;
    readonly renderStableContext: (channelId?: string | null) => Effect.Effect<string>;
    readonly renderQueryRecall: (
      queryText: string,
      limit?: number,
      channelId?: string | null,
    ) => Effect.Effect<string>;
    readonly renderQueryRecallHybrid: (
      queryText: string,
      limit?: number,
      channelId?: string | null,
    ) => Effect.Effect<string, EmbeddingFailed>;
    readonly renderAutoContext: (
      queryText: string,
      channelId?: string | null,
    ) => Effect.Effect<string>;
    readonly consolidateWithModel: (
      models: Models,
      model: Model<Api>,
      sessionId: string,
      transcriptText: string,
      redact?: (text: string) => Effect.Effect<string, VaultKeyMissing>,
      channelId?: string | null,
    ) => Effect.Effect<
      { updated: boolean; addedFacts: number },
      EmbeddingFailed | ConsolidationFailed | VaultKeyMissing
    >;
  }
>()("@kiko/server/memory/Memory") {}

const make = Effect.gen(function* () {
  const { storage, sql } = yield* DoStorage;
  const embeddings = yield* Embeddings;
  /** Query vectors, cached briefly so repeated recall of the same text costs one provider call. */
  const queryVectors = yield* Cache.make({
    capacity: 32,
    timeToLive: "5 minutes",
    lookup: (text: string) =>
      embeddings
        .embed([text])
        .pipe(
          Effect.flatMap(([vec]) =>
            vec && vec.length > 0
              ? Effect.succeed(vec)
              : Effect.fail(
                  new EmbeddingFailed({ reason: "invalid_response", provider: "", detail: "" }),
                ),
          ),
        ),
  });
  let coreCache: { content: string; version: number; updatedAt: number } | null = null;

  const channelCoreCache = new Map<string, ChannelMemoryDoc>();

  let recallEpoch = 0;

  const recallCache = new Map<string, string>();

  function bumpRecallEpoch(): void {
    recallEpoch += 1;
    recallCache.clear();
  }

  function setRecallCache(key: string, value: string): void {
    if (recallCache.size >= MAX_RECALL_CACHE_ENTRIES && !recallCache.has(key)) {
      const oldest = recallCache.keys().next().value;
      if (oldest !== undefined) recallCache.delete(oldest);
    }
    recallCache.set(key, value);
  }

  const hasEmbedder = Effect.fn("Memory.hasEmbedder")(() => Effect.succeed(embeddings.configured));

  const invalidateCaches = Effect.fn("Memory.invalidateCaches")(function* () {
    coreCache = null;
    channelCoreCache.clear();
    yield* Cache.invalidateAll(queryVectors);
    bumpRecallEpoch();
  });

  function readCore(): { content: string; version: number; updatedAt: number } {
    if (coreCache) return coreCache;
    const row = sql
      .exec(`SELECT content, version, updated_at FROM tock_memory_core WHERE id = 1`)
      .one();
    coreCache = {
      content: String(row.content ?? ""),
      version: Number(row.version ?? 1),
      updatedAt: Number(row.updated_at ?? 0),
    };
    return coreCache;
  }

  const getCore = Effect.fn("Memory.getCore")(() => Effect.sync(readCore));

  function readChannelMemory(channelId: string): ChannelMemoryDoc {
    const cached = channelCoreCache.get(channelId);
    if (cached) return cached;
    const row = sql
      .exec<{ content: string; version: number; updated_at: number }>(
        `SELECT content, version, updated_at FROM tock_channel_memory WHERE channel_id = ?`,
        channelId,
      )
      .toArray()[0];
    const doc: ChannelMemoryDoc = row
      ? {
          channelId,
          content: String(row.content ?? ""),
          version: Number(row.version ?? 1),
          updatedAt: Number(row.updated_at ?? 0),
        }
      : { channelId, content: "", version: 0, updatedAt: 0 };
    channelCoreCache.set(channelId, doc);
    return doc;
  }

  const getChannelMemory = Effect.fn("Memory.getChannelMemory")((channelId: string) =>
    Effect.sync(() => readChannelMemory(channelId)),
  );

  const listRevisions = Effect.fn("Memory.listRevisions")((scope: MemoryScope, limit = 20) =>
    Effect.sync((): MemoryRevision[] => {
      const spec = scopeRevisionSpec(scope);
      const whereSql = spec.where ? `WHERE ${spec.where} ` : "";
      return sql
        .exec<{ id: number; version: number; source: string; content: string; created_at: number }>(
          `SELECT id, version, source, content, created_at FROM ${spec.table} ${whereSql}ORDER BY id DESC LIMIT ?`,
          ...spec.params,
          limit,
        )
        .toArray()
        .map((r) => ({
          id: Number(r.id),
          version: Number(r.version),
          source: String(r.source),
          content: String(r.content),
          createdAt: Number(r.created_at),
        }));
    }),
  );

  const listCoreRevisions = Effect.fn("Memory.listCoreRevisions")(function* (limit = 20) {
    return yield* listRevisions({ kind: "core" }, limit);
  });

  const listChannelRevisions = Effect.fn("Memory.listChannelRevisions")(function* (
    channelId: string,
    limit = 20,
  ) {
    return yield* listRevisions({ kind: "channel", channelId }, limit);
  });

  const restoreRevision = Effect.fn("Memory.restoreRevision")(function* (
    scope: MemoryScope,
    revisionId: number,
  ): Effect.fn.Return<{ restored: boolean; version?: number }> {
    const spec = scopeRevisionSpec(scope);
    const target = sql
      .exec<{ content: string }>(
        `SELECT content FROM ${spec.table} WHERE ${spec.where ? `${spec.where} AND id = ?` : "id = ?"}`,
        ...spec.params,
        revisionId,
      )
      .toArray()[0];
    if (!target) return { restored: false };
    const content = String(target.content);
    if (scope.kind === "core") {
      yield* applyBatch({ coreContent: content, coreSource: `restore:${revisionId}` });
      return { restored: true, version: (yield* getCore()).version };
    }
    yield* applyBatch({
      channelId: scope.channelId,
      channelContent: content,
      coreSource: `restore:${revisionId}`,
    });
    return { restored: true, version: (yield* getChannelMemory(scope.channelId)).version };
  });

  const restoreCoreRevision = Effect.fn("Memory.restoreCoreRevision")(function* (
    revisionId: number,
  ): Effect.fn.Return<{ restored: boolean; version?: number }> {
    return yield* restoreRevision({ kind: "core" }, revisionId);
  });

  const restoreChannelRevision = Effect.fn("Memory.restoreChannelRevision")(function* (
    channelId: string,
    revisionId: number,
  ): Effect.fn.Return<{ restored: boolean; version?: number }> {
    return yield* restoreRevision({ kind: "channel", channelId }, revisionId);
  });

  function writeDocWithRevision(
    scope: MemoryScope,
    content: string,
    source: string,
    now: number,
  ): boolean {
    const current = scope.kind === "core" ? readCore() : readChannelMemory(scope.channelId);
    if (content === current.content) return false;
    const nextVersion = current.version + 1;
    const spec = scopeRevisionSpec(scope);
    if (scope.kind === "core") {
      sql.exec(
        `UPDATE tock_memory_core SET content = ?, version = ?, updated_at = ? WHERE id = 1`,
        content,
        nextVersion,
        now,
      );
      sql.exec(
        `INSERT INTO tock_memory_revisions (version, source, content, created_at) VALUES (?, ?, ?, ?)`,
        nextVersion,
        source,
        content,
        now,
      );
      coreCache = { content, version: nextVersion, updatedAt: now };
    } else {
      sql.exec(
        `INSERT INTO tock_channel_memory (channel_id, content, version, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET content = excluded.content, version = excluded.version, updated_at = excluded.updated_at`,
        scope.channelId,
        content,
        nextVersion,
        now,
      );
      sql.exec(
        `INSERT INTO tock_channel_memory_revisions (channel_id, version, source, content, created_at) VALUES (?, ?, ?, ?, ?)`,
        scope.channelId,
        nextVersion,
        source,
        content,
        now,
      );
      channelCoreCache.set(scope.channelId, {
        channelId: scope.channelId,
        content,
        version: nextVersion,
        updatedAt: now,
      });
    }
    if (nextVersion % 64 === 0) {
      pruneByCutoff(sql, {
        table: spec.table,
        orderColumn: "id",
        keep: MAX_REVISIONS,
        where: spec.where,
        params: spec.params,
      });
    }
    return true;
  }

  const search = Effect.fn("Memory.search")(function* (
    query: string,
    limit = 6,
    channelId?: string | null,
  ) {
    const fts = sanitizeFtsQuery(query, { maxTokens: 12 });
    if (!fts) return yield* recent(limit, channelId);
    const cf = channelFilter(channelId, "m.channel_id", { prioritize: true });
    return sql
      .exec(
        `SELECT m.id, m.kind, m.topic, m.content, m.keywords, m.source_session_id, m.channel_id, m.superseded_by, m.created_at
         FROM tock_memory_fts f JOIN tock_memory_items m ON m.id = f.id
         WHERE tock_memory_fts MATCH ? AND m.superseded_by IS NULL${cf.clause}
         ORDER BY ${cf.orderPrefix}bm25(tock_memory_fts) ASC, m.created_at DESC LIMIT ?`,
        fts,
        ...cf.whereParams,
        ...cf.orderParams,
        limit,
      )
      .toArray()
      .map((r) => mapMemoryItem(r));
  });

  const searchHybrid = Effect.fn("Memory.searchHybrid")(function* (
    query: string,
    limit = 6,
    channelId?: string | null,
  ) {
    const trimmed = query.trim();
    if (!trimmed) return yield* recent(limit, channelId);
    const candidateLimit = Math.max(limit * 3, 20);
    const ftsHits = yield* search(trimmed, candidateLimit, channelId);
    if (!embeddings.configured) return ftsHits.slice(0, limit);

    const cf = channelFilter(channelId);
    const rows = sql
      .exec(
        `SELECT ${ITEM_COLS}, embedding FROM tock_memory_items
         WHERE superseded_by IS NULL AND embedding IS NOT NULL${cf.clause} ORDER BY created_at DESC LIMIT 500`,
        ...cf.whereParams,
      )
      .toArray();
    if (rows.length === 0) return ftsHits.slice(0, limit);
    const queryVec = yield* Cache.get(queryVectors, trimmed);
    const vectorRanking = rankEmbeddedRows(rows, queryVec, candidateLimit, (r) => mapMemoryItem(r));
    if (vectorRanking.length === 0) return ftsHits.slice(0, limit);
    return reciprocalRankFusion([
      ftsHits.map((item) => ({ id: item.id, item })),
      vectorRanking,
    ]).slice(0, limit);
  });

  const reset = Effect.fn("Memory.reset")(function* (channelId?: string | null) {
    const now = yield* Clock.currentTimeMillis;
    let clearedCore = false;
    let clearedChannels = 0;
    let clearedItems = 0;
    storage.transactionSync(() => {
      if (channelId) {
        const itemRows = sql
          .exec<{ id: string }>(`SELECT id FROM tock_memory_items WHERE channel_id = ?`, channelId)
          .toArray();
        clearedItems = itemRows.length;
        for (const r of itemRows) sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, r.id);
        sql.exec(`DELETE FROM tock_memory_items WHERE channel_id = ?`, channelId);
        clearedChannels = sql
          .exec<{ channel_id: string }>(
            `SELECT channel_id FROM tock_channel_memory WHERE channel_id = ?`,
            channelId,
          )
          .toArray().length;
        sql.exec(`DELETE FROM tock_channel_memory WHERE channel_id = ?`, channelId);
        sql.exec(`DELETE FROM tock_channel_memory_revisions WHERE channel_id = ?`, channelId);
        channelCoreCache.delete(channelId);
        return;
      }
      clearedItems = Number(
        sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM tock_memory_items`).one().c ?? 0,
      );
      clearedChannels = Number(
        sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM tock_channel_memory`).one().c ?? 0,
      );
      sql.exec(
        `UPDATE tock_memory_core SET content = '', version = 1, updated_at = ? WHERE id = 1`,
        now,
      );
      for (const tbl of [
        "tock_memory_revisions",
        "tock_channel_memory",
        "tock_channel_memory_revisions",
        "tock_memory_items",
        "tock_memory_fts",
      ]) {
        sql.exec(`DELETE FROM ${tbl}`);
      }
      clearedCore = true;
      coreCache = { content: "", version: 1, updatedAt: now };
      channelCoreCache.clear();
    });
    bumpRecallEpoch();
    return { clearedCore, clearedChannels, clearedItems };
  });

  const recordConsolidationFailure = Effect.fn("Memory.recordConsolidationFailure")(
    (sessionId: string, error: string) =>
      Effect.sync((): void => {
        recordConsolidationFailureRow(sql, sessionId, error);
      }),
  );

  const listConsolidationFailures = Effect.fn("Memory.listConsolidationFailures")((limit = 20) =>
    Effect.sync((): MemoryConsolidationFailure[] => {
      return listConsolidationFailureRows(sql, limit);
    }),
  );

  const applyBatchWithEmbeddings = Effect.fn("Memory.applyBatchWithEmbeddings")(function* (
    batch: MemoryBatchInput,
  ) {
    const items = batch.addItems ?? [];
    if (!embeddings.configured || items.length === 0) return yield* applyBatch(batch);
    const missing = items.flatMap((item, idx) =>
      item.embedding ? [] : [{ idx, text: item.content }],
    );
    if (missing.length === 0) return yield* applyBatch(batch);
    const vectors = yield* embeddings.embed(missing.map((m) => m.text));
    const enriched = items.map((item) => ({ ...item }));
    missing.forEach((m, j) => {
      enriched[m.idx]!.embedding = vectors[j];
    });
    return yield* applyBatch({ ...batch, addItems: enriched });
  });

  const recent = Effect.fn("Memory.recent")((limit = 8, channelId?: string | null) =>
    Effect.sync((): MemoryItem[] => {
      const cf = channelFilter(channelId, "channel_id", { prioritize: true });
      return sql
        .exec(
          `SELECT ${ITEM_COLS} FROM tock_memory_items WHERE superseded_by IS NULL${cf.clause} ORDER BY ${cf.orderPrefix}created_at DESC LIMIT ?`,
          ...cf.whereParams,
          ...cf.orderParams,
          limit,
        )
        .toArray()
        .map((r) => mapMemoryItem(r));
    }),
  );

  const listTopics = Effect.fn("Memory.listTopics")((channelId?: string | null) =>
    Effect.sync((): Array<{ topic: MemoryTopic; count: number; items: MemoryItem[] }> => {
      const cf = channelFilter(channelId);
      const rows = sql
        .exec(
          `SELECT ${ITEM_COLS} FROM tock_memory_items WHERE superseded_by IS NULL${cf.clause} ORDER BY topic ASC, created_at DESC LIMIT 100`,
          ...cf.whereParams,
        )
        .toArray();
      const groups = new Map<MemoryTopic, MemoryItem[]>();
      for (const r of rows) {
        const item = mapMemoryItem(r);
        const t = item.topic ?? "other";
        const list = groups.get(t) ?? [];
        list.push(item);
        groups.set(t, list);
      }
      return [...groups.entries()].map(([topic, items]) => ({ topic, count: items.length, items }));
    }),
  );

  const deleteTopic = Effect.fn("Memory.deleteTopic")(
    (topic: MemoryTopic, channelId?: string | null) =>
      Effect.sync((): number => {
        const cf = channelFilter(channelId, "channel_id", { exact: true });
        const rows = sql
          .exec<{ id: string }>(
            `SELECT id FROM tock_memory_items WHERE topic = ? AND superseded_by IS NULL${cf.clause}`,
            topic,
            ...cf.whereParams,
          )
          .toArray();
        if (rows.length === 0) return 0;
        storage.transactionSync(() => {
          for (const r of rows) {
            sql.exec(`UPDATE tock_memory_items SET superseded_by = 'deleted' WHERE id = ?`, r.id);
            sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, r.id);
          }
        });
        bumpRecallEpoch();
        return rows.length;
      }),
  );

  function mapMemoryItem(r: Record<string, SqlStorageValue>): MemoryItem {
    const t = String(r.topic ?? "other");
    return {
      id: String(r.id),
      kind: (String(r.kind) as MemoryItem["kind"]) || "fact",
      topic: MEMORY_TOPIC_SET.has(t) ? (t as MemoryTopic) : "other",
      content: String(r.content),
      keywords: r.keywords ? String(r.keywords) : "",
      sourceSessionId: r.source_session_id ? String(r.source_session_id) : null,
      channelId: r.channel_id ? String(r.channel_id) : null,
      supersededBy: r.superseded_by ? String(r.superseded_by) : null,
      createdAt: Number(r.created_at),
    };
  }

  function insertMemoryItem(
    item: NonNullable<MemoryBatchInput["addItems"]>[number],
    now: number,
  ): string {
    const id = crypto.randomUUID();
    const supersedesId = item.supersedesId?.trim() || undefined;
    const keywords = (item.keywords ?? "").trim();
    sql.exec(
      `INSERT INTO tock_memory_items (id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at, embedding)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      id,
      item.kind,
      item.topic ?? "other",
      item.content,
      keywords,
      item.sourceSessionId ?? null,
      item.channelId ?? null,
      now,
      item.embedding ? encodeEmbedding(item.embedding) : null,
    );
    sql.exec(
      `INSERT INTO tock_memory_fts (id, content, keywords) VALUES (?, ?, ?)`,
      id,
      item.content,
      keywords,
    );
    if (supersedesId) {
      // Validate the target: must exist, still be active, and live in the same
      // channel scope (both global or the same channel). Otherwise ignore it.
      const target = sql
        .exec<{ channel_id: string | null; superseded_by: string | null }>(
          `SELECT channel_id, superseded_by FROM tock_memory_items WHERE id = ?`,
          supersedesId,
        )
        .toArray()[0];
      if (
        target &&
        target.superseded_by === null &&
        (target.channel_id ?? null) === (item.channelId ?? null)
      ) {
        sql.exec(`UPDATE tock_memory_items SET superseded_by = ? WHERE id = ?`, id, supersedesId);
        sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, supersedesId);
      }
    }
    return id;
  }

  const applyBatch = Effect.fn("Memory.applyBatch")(function* (
    batch: MemoryBatchInput,
  ): Effect.fn.Return<{ addedIds: string[] }> {
    const now = yield* Clock.currentTimeMillis;
    const addedIds: string[] = [];
    let mutated = false;
    storage.transactionSync(() => {
      if (typeof batch.coreContent === "string") {
        mutated =
          writeDocWithRevision(
            { kind: "core" },
            batch.coreContent,
            batch.coreSource ?? "write",
            now,
          ) || mutated;
      }
      if (batch.channelId && typeof batch.channelContent === "string") {
        mutated =
          writeDocWithRevision(
            { kind: "channel", channelId: batch.channelId },
            batch.channelContent,
            batch.coreSource ?? "write",
            now,
          ) || mutated;
      }
      if ((batch.addItems?.length ?? 0) > 0) {
        const existingNorm = new Set(
          sql
            .exec<{ content: string; channel_id: string | null }>(
              `SELECT content, channel_id FROM tock_memory_items WHERE superseded_by IS NULL ORDER BY created_at DESC LIMIT 250`,
            )
            .toArray()
            .map((r) => `${r.channel_id ?? ""}:${normalizeFact(String(r.content))}`),
        );
        for (const item of batch.addItems ?? []) {
          const supersedesId = item.supersedesId?.trim() || undefined;
          const normKey = `${item.channelId ?? ""}:${normalizeFact(item.content)}`;
          if (!supersedesId && existingNorm.has(normKey)) continue;
          existingNorm.add(normKey);
          addedIds.push(insertMemoryItem(item, now));
          mutated = true;
        }
      }
    });
    if (mutated) bumpRecallEpoch();
    return { addedIds };
  });

  const renderStableContext = Effect.fn("Memory.renderStableContext")(function* (
    channelId?: string | null,
  ) {
    const parts: string[] = [];
    const core = yield* getCore();
    if (core.content.trim()) parts.push(`## Core Memory\n${core.content.trim()}`);
    if (channelId) {
      const ch = yield* getChannelMemory(channelId);
      if (ch.content.trim()) parts.push(`## Channel Memory\n${ch.content.trim()}`);
    }
    return parts.join("\n\n");
  });

  function formatRecallHits(hits: readonly MemoryItem[]): string {
    if (hits.length === 0) return "";
    return `## Relevant Memory\n${hits.map((h) => `- (${h.kind}, ${h.channelId ? "channel" : "global"}) ${h.content}`).join("\n")}`;
  }

  const renderQueryRecall = Effect.fn("Memory.renderQueryRecall")(function* (
    queryText: string,
    limit = 6,
    channelId?: string | null,
  ) {
    const trimmed = queryText.trim();
    if (!trimmed) return "";
    const key = `${recallEpoch}\0fts\0${channelId ?? ""}\0${limit}\0${trimmed}`;
    const cached = recallCache.get(key);
    if (cached !== undefined) return cached;
    const rendered = formatRecallHits(yield* search(trimmed, limit, channelId));
    setRecallCache(key, rendered);
    return rendered;
  });

  const renderQueryRecallHybrid = Effect.fn("Memory.renderQueryRecallHybrid")(function* (
    queryText: string,
    limit = 6,
    channelId?: string | null,
  ) {
    const trimmed = queryText.trim();
    if (!trimmed) return "";
    const key = `${recallEpoch}\0hybrid\0${channelId ?? ""}\0${limit}\0${trimmed}`;
    const cached = recallCache.get(key);
    if (cached !== undefined) return cached;
    const epochBefore = recallEpoch;
    const rendered = formatRecallHits(yield* searchHybrid(trimmed, limit, channelId));
    if (recallEpoch === epochBefore) setRecallCache(key, rendered);
    return rendered;
  });

  const renderAutoContext = Effect.fn("Memory.renderAutoContext")(function* (
    queryText: string,
    channelId?: string | null,
  ) {
    return [
      yield* renderStableContext(channelId),
      yield* renderQueryRecall(queryText, 6, channelId),
    ]
      .filter(Boolean)
      .join("\n\n");
  });

  const consolidateWithModel = (
    models: Models,
    model: Model<Api>,
    sessionId: string,
    transcriptText: string,
    redact?: (text: string) => Effect.Effect<string, VaultKeyMissing>,
    channelId?: string | null,
  ) =>
    consolidateMemoryWithModel(
      { getCore, getChannelMemory, search, recent, applyBatchWithEmbeddings },
      models,
      model,
      sessionId,
      transcriptText,
      redact,
      channelId,
    );

  return Memory.of({
    hasEmbedder,
    invalidateCaches,
    getCore,
    getChannelMemory,
    listRevisions,
    listCoreRevisions,
    listChannelRevisions,
    restoreRevision,
    restoreCoreRevision,
    restoreChannelRevision,
    search,
    searchHybrid,
    reset,
    recordConsolidationFailure,
    listConsolidationFailures,
    applyBatchWithEmbeddings,
    recent,
    listTopics,
    deleteTopic,
    applyBatch,
    renderStableContext,
    renderQueryRecall,
    renderQueryRecallHybrid,
    renderAutoContext,
    consolidateWithModel,
  });
});

export const layer = Layer.effect(Memory, make);
