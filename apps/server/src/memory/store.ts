import type { Api, Model, Models } from "@earendil-works/pi-ai";
import { MEMORY_TOPICS, type MemoryTopic } from "@kiko/protocol";
import { createSingleFlightCache, type SingleFlightCache } from "../lib/effect.js";
import { pruneByCutoff, sanitizeFtsQuery } from "../lib/sql.js";
import type { MemoryItem } from "../types.js";
import {
  consolidateMemoryWithModel,
  listConsolidationFailureRows,
  recordConsolidationFailureRow,
  type MemoryBatchInput,
  type MemoryConsolidationFailure,
} from "./consolidate.js";
import { encodeEmbedding, rankEmbeddedRows, reciprocalRankFusion, type EmbeddingFn } from "./embeddings.js";

export { cosineSimilarity, createProviderEmbedder, reciprocalRankFusion, type EmbeddingFn } from "./embeddings.js";
export type { MemoryBatchInput, MemoryConsolidationFailure } from "./consolidate.js";
export type { MemoryTopic } from "@kiko/protocol";

const MAX_REVISIONS = 50;
const MAX_RECALL_CACHE_ENTRIES = 64;
const MEMORY_TOPIC_SET: ReadonlySet<string> = new Set(MEMORY_TOPICS);
const ITEM_COLS = "id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at";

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
  return text.replace(/^\s*[-*]\s*/, "").replace(/\s+/g, " ").replace(/[.!]+$/, "").trim().toLowerCase();
}

function channelFilter(
  channelId: string | null | undefined,
  col = "channel_id",
  opts: { readonly exact?: boolean; readonly prioritize?: boolean } = {},
) {
  if (!channelId) {
    return { clause: "", orderPrefix: "", whereParams: [] as SqlStorageValue[], orderParams: [] as SqlStorageValue[] };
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
    : { table: "tock_channel_memory_revisions", where: "channel_id = ?", params: [scope.channelId] };
}

export class UnifiedMemory {
  private readonly storage: DurableObjectStorage;
  private readonly sql: SqlStorage;
  private embed: EmbeddingFn | null;
  private coreCache: { content: string; version: number; updatedAt: number } | null = null;
  private readonly channelCoreCache = new Map<string, ChannelMemoryDoc>();
  private recallEpoch = 0;
  private readonly recallCache = new Map<string, string>();
  private queryEmbeddingCache: SingleFlightCache<string, Float32Array>;

  constructor(storage: DurableObjectStorage, embed: EmbeddingFn | null = null) {
    this.storage = storage;
    this.sql = storage.sql;
    this.embed = embed;
    this.queryEmbeddingCache = this.createEmbeddingCache();
  }

  private createEmbeddingCache(): SingleFlightCache<string, Float32Array> {
    return createSingleFlightCache<string, Float32Array>({
      capacity: 32,
      ttl: "5 minutes",
      lookup: async (text: string) => {
        if (!this.embed) throw new Error("embedding_not_configured");
        const [vec] = await this.embed([text]);
        if (!vec || vec.length === 0) throw new Error("embedding_empty_query_vector");
        return vec;
      },
    });
  }

  private bumpRecallEpoch(): void {
    this.recallEpoch += 1;
    this.recallCache.clear();
  }

  private setRecallCache(key: string, value: string): void {
    if (this.recallCache.size >= MAX_RECALL_CACHE_ENTRIES && !this.recallCache.has(key)) {
      const oldest = this.recallCache.keys().next().value;
      if (oldest !== undefined) this.recallCache.delete(oldest);
    }
    this.recallCache.set(key, value);
  }

  setEmbedder(embed: EmbeddingFn | null): void {
    this.embed = embed;
    this.queryEmbeddingCache = this.createEmbeddingCache();
    this.bumpRecallEpoch();
  }

  hasEmbedder(): boolean {
    return this.embed !== null;
  }

  invalidateCaches(): void {
    this.coreCache = null;
    this.channelCoreCache.clear();
    this.queryEmbeddingCache = this.createEmbeddingCache();
    this.bumpRecallEpoch();
  }

  invalidateCache(): void {
    this.invalidateCaches();
  }

  getCore(): { content: string; version: number; updatedAt: number } {
    if (this.coreCache) return this.coreCache;
    const row = this.sql.exec(`SELECT content, version, updated_at FROM tock_memory_core WHERE id = 1`).one();
    this.coreCache = { content: String(row.content ?? ""), version: Number(row.version ?? 1), updatedAt: Number(row.updated_at ?? 0) };
    return this.coreCache;
  }

  getChannelMemory(channelId: string): ChannelMemoryDoc {
    const cached = this.channelCoreCache.get(channelId);
    if (cached) return cached;
    const row = this.sql
      .exec<{ content: string; version: number; updated_at: number }>(
        `SELECT content, version, updated_at FROM tock_channel_memory WHERE channel_id = ?`,
        channelId,
      )
      .toArray()[0];
    const doc: ChannelMemoryDoc = row
      ? { channelId, content: String(row.content ?? ""), version: Number(row.version ?? 1), updatedAt: Number(row.updated_at ?? 0) }
      : { channelId, content: "", version: 0, updatedAt: 0 };
    this.channelCoreCache.set(channelId, doc);
    return doc;
  }

  listRevisions(scope: MemoryScope, limit = 20): MemoryRevision[] {
    const spec = scopeRevisionSpec(scope);
    const whereSql = spec.where ? `WHERE ${spec.where} ` : "";
    return this.sql
      .exec<{ id: number; version: number; source: string; content: string; created_at: number }>(
        `SELECT id, version, source, content, created_at FROM ${spec.table} ${whereSql}ORDER BY id DESC LIMIT ?`,
        ...spec.params, limit,
      )
      .toArray()
      .map((r) => ({ id: Number(r.id), version: Number(r.version), source: String(r.source), content: String(r.content), createdAt: Number(r.created_at) }));
  }

  listCoreRevisions(limit = 20): MemoryRevision[] { return this.listRevisions({ kind: "core" }, limit); }
  listChannelRevisions(channelId: string, limit = 20): MemoryRevision[] { return this.listRevisions({ kind: "channel", channelId }, limit); }

  restoreRevision(scope: MemoryScope, revisionId: number): { restored: boolean; version?: number } {
    const spec = scopeRevisionSpec(scope);
    const target = this.sql
      .exec<{ content: string }>(`SELECT content FROM ${spec.table} WHERE ${spec.where ? `${spec.where} AND id = ?` : "id = ?"}`, ...spec.params, revisionId)
      .toArray()[0];
    if (!target) return { restored: false };
    const content = String(target.content);
    if (scope.kind === "core") {
      this.applyBatch({ coreContent: content, coreSource: `restore:${revisionId}` });
      return { restored: true, version: this.getCore().version };
    }
    this.applyBatch({ channelId: scope.channelId, channelContent: content, coreSource: `restore:${revisionId}` });
    return { restored: true, version: this.getChannelMemory(scope.channelId).version };
  }

  restoreCoreRevision(revisionId: number): { restored: boolean; version?: number } { return this.restoreRevision({ kind: "core" }, revisionId); }
  restoreChannelRevision(channelId: string, revisionId: number): { restored: boolean; version?: number } { return this.restoreRevision({ kind: "channel", channelId }, revisionId); }

  private writeDocWithRevision(scope: MemoryScope, content: string, source: string, now: number): boolean {
    const current = scope.kind === "core" ? this.getCore() : this.getChannelMemory(scope.channelId);
    if (content === current.content) return false;
    const nextVersion = current.version + 1;
    const spec = scopeRevisionSpec(scope);
    if (scope.kind === "core") {
      this.sql.exec(`UPDATE tock_memory_core SET content = ?, version = ?, updated_at = ? WHERE id = 1`, content, nextVersion, now);
      this.sql.exec(`INSERT INTO tock_memory_revisions (version, source, content, created_at) VALUES (?, ?, ?, ?)`, nextVersion, source, content, now);
      this.coreCache = { content, version: nextVersion, updatedAt: now };
    } else {
      this.sql.exec(
        `INSERT INTO tock_channel_memory (channel_id, content, version, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET content = excluded.content, version = excluded.version, updated_at = excluded.updated_at`,
        scope.channelId, content, nextVersion, now,
      );
      this.sql.exec(
        `INSERT INTO tock_channel_memory_revisions (channel_id, version, source, content, created_at) VALUES (?, ?, ?, ?, ?)`,
        scope.channelId, nextVersion, source, content, now,
      );
      this.channelCoreCache.set(scope.channelId, { channelId: scope.channelId, content, version: nextVersion, updatedAt: now });
    }
    if (nextVersion % 64 === 0) {
      pruneByCutoff(this.sql, { table: spec.table, orderColumn: "id", keep: MAX_REVISIONS, where: spec.where, params: spec.params });
    }
    return true;
  }

  search(query: string, limit = 6, channelId?: string | null): MemoryItem[] {
    const fts = sanitizeFtsQuery(query, { maxTokens: 12 });
    if (!fts) return this.recent(limit, channelId);
    const cf = channelFilter(channelId, "m.channel_id", { prioritize: true });
    return this.sql
      .exec(
        `SELECT m.id, m.kind, m.topic, m.content, m.keywords, m.source_session_id, m.channel_id, m.superseded_by, m.created_at
         FROM tock_memory_fts f JOIN tock_memory_items m ON m.id = f.id
         WHERE tock_memory_fts MATCH ? AND m.superseded_by IS NULL${cf.clause}
         ORDER BY ${cf.orderPrefix}bm25(tock_memory_fts) ASC, m.created_at DESC LIMIT ?`,
        fts, ...cf.whereParams, ...cf.orderParams, limit,
      )
      .toArray()
      .map((r) => this.mapMemoryItem(r));
  }

  async searchHybrid(query: string, limit = 6, channelId?: string | null): Promise<MemoryItem[]> {
    const trimmed = query.trim();
    if (!trimmed) return this.recent(limit, channelId);
    const candidateLimit = Math.max(limit * 3, 20);
    const ftsHits = this.search(trimmed, candidateLimit, channelId);
    if (!this.embed) return ftsHits.slice(0, limit);

    const cf = channelFilter(channelId);
    const rows = this.sql
      .exec(
        `SELECT ${ITEM_COLS}, embedding FROM tock_memory_items
         WHERE superseded_by IS NULL AND embedding IS NOT NULL${cf.clause} ORDER BY created_at DESC LIMIT 500`,
        ...cf.whereParams,
      )
      .toArray();
    if (rows.length === 0) return ftsHits.slice(0, limit);
    const queryVec = await this.queryEmbeddingCache.get(trimmed);
    const vectorRanking = rankEmbeddedRows(rows, queryVec, candidateLimit, (r) => this.mapMemoryItem(r));
    if (vectorRanking.length === 0) return ftsHits.slice(0, limit);
    return reciprocalRankFusion([ftsHits.map((item) => ({ id: item.id, item })), vectorRanking]).slice(0, limit);
  }

  reset(channelId?: string | null): MemoryResetResult {
    const now = Date.now();
    let clearedCore = false;
    let clearedChannels = 0;
    let clearedItems = 0;
    this.storage.transactionSync(() => {
      if (channelId) {
        const itemRows = this.sql.exec<{ id: string }>(`SELECT id FROM tock_memory_items WHERE channel_id = ?`, channelId).toArray();
        clearedItems = itemRows.length;
        for (const r of itemRows) this.sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, r.id);
        this.sql.exec(`DELETE FROM tock_memory_items WHERE channel_id = ?`, channelId);
        clearedChannels = this.sql.exec<{ channel_id: string }>(`SELECT channel_id FROM tock_channel_memory WHERE channel_id = ?`, channelId).toArray().length;
        this.sql.exec(`DELETE FROM tock_channel_memory WHERE channel_id = ?`, channelId);
        this.sql.exec(`DELETE FROM tock_channel_memory_revisions WHERE channel_id = ?`, channelId);
        this.channelCoreCache.delete(channelId);
        return;
      }
      clearedItems = Number(this.sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM tock_memory_items`).one().c ?? 0);
      clearedChannels = Number(this.sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM tock_channel_memory`).one().c ?? 0);
      this.sql.exec(`UPDATE tock_memory_core SET content = '', version = 1, updated_at = ? WHERE id = 1`, now);
      for (const tbl of ["tock_memory_revisions", "tock_channel_memory", "tock_channel_memory_revisions", "tock_memory_items", "tock_memory_fts"]) {
        this.sql.exec(`DELETE FROM ${tbl}`);
      }
      clearedCore = true;
      this.coreCache = { content: "", version: 1, updatedAt: now };
      this.channelCoreCache.clear();
    });
    this.bumpRecallEpoch();
    return { clearedCore, clearedChannels, clearedItems };
  }

  recordConsolidationFailure(sessionId: string, error: string): void { recordConsolidationFailureRow(this.sql, sessionId, error); }
  listConsolidationFailures(limit = 20): MemoryConsolidationFailure[] { return listConsolidationFailureRows(this.sql, limit); }

  async applyBatchWithEmbeddings(batch: MemoryBatchInput): Promise<{ addedIds: string[] }> {
    const items = batch.addItems ?? [];
    if (!this.embed || items.length === 0) return this.applyBatch(batch);
    const missing = items.flatMap((item, idx) => (item.embedding ? [] : [{ idx, text: item.content }]));
    if (missing.length === 0) return this.applyBatch(batch);
    const vectors = await this.embed(missing.map((m) => m.text));
    const enriched = items.map((item) => ({ ...item }));
    missing.forEach((m, j) => {
      enriched[m.idx]!.embedding = vectors[j];
    });
    return this.applyBatch({ ...batch, addItems: enriched });
  }

  recent(limit = 8, channelId?: string | null): MemoryItem[] {
    const cf = channelFilter(channelId, "channel_id", { prioritize: true });
    return this.sql
      .exec(`SELECT ${ITEM_COLS} FROM tock_memory_items WHERE superseded_by IS NULL${cf.clause} ORDER BY ${cf.orderPrefix}created_at DESC LIMIT ?`, ...cf.whereParams, ...cf.orderParams, limit)
      .toArray()
      .map((r) => this.mapMemoryItem(r));
  }

  listTopics(channelId?: string | null): Array<{ topic: MemoryTopic; count: number; items: MemoryItem[] }> {
    const cf = channelFilter(channelId);
    const rows = this.sql
      .exec(`SELECT ${ITEM_COLS} FROM tock_memory_items WHERE superseded_by IS NULL${cf.clause} ORDER BY topic ASC, created_at DESC LIMIT 100`, ...cf.whereParams)
      .toArray();
    const groups = new Map<MemoryTopic, MemoryItem[]>();
    for (const r of rows) {
      const item = this.mapMemoryItem(r);
      const t = item.topic ?? "other";
      const list = groups.get(t) ?? [];
      list.push(item);
      groups.set(t, list);
    }
    return [...groups.entries()].map(([topic, items]) => ({ topic, count: items.length, items }));
  }

  deleteTopic(topic: MemoryTopic, channelId?: string | null): number {
    const cf = channelFilter(channelId, "channel_id", { exact: true });
    const rows = this.sql.exec<{ id: string }>(`SELECT id FROM tock_memory_items WHERE topic = ? AND superseded_by IS NULL${cf.clause}`, topic, ...cf.whereParams).toArray();
    if (rows.length === 0) return 0;
    this.storage.transactionSync(() => {
      for (const r of rows) {
        this.sql.exec(`UPDATE tock_memory_items SET superseded_by = 'deleted' WHERE id = ?`, r.id);
        this.sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, r.id);
      }
    });
    this.bumpRecallEpoch();
    return rows.length;
  }

  private mapMemoryItem(r: Record<string, SqlStorageValue>): MemoryItem {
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

  private insertMemoryItem(item: NonNullable<MemoryBatchInput["addItems"]>[number], now: number): string {
    const id = crypto.randomUUID();
    const supersedesId = item.supersedesId?.trim() || undefined;
    const keywords = (item.keywords ?? "").trim();
    this.sql.exec(
      `INSERT INTO tock_memory_items (id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at, embedding)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      id, item.kind, item.topic ?? "other", item.content, keywords, item.sourceSessionId ?? null,
      item.channelId ?? null, now, item.embedding ? encodeEmbedding(item.embedding) : null,
    );
    this.sql.exec(`INSERT INTO tock_memory_fts (id, content, keywords) VALUES (?, ?, ?)`, id, item.content, keywords);
    if (supersedesId) {
      // Validate the target: must exist, still be active, and live in the same
      // channel scope (both global or the same channel). Otherwise ignore it.
      const target = this.sql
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
        this.sql.exec(`UPDATE tock_memory_items SET superseded_by = ? WHERE id = ?`, id, supersedesId);
        this.sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, supersedesId);
      }
    }
    return id;
  }

  applyBatch(batch: MemoryBatchInput): { addedIds: string[] } {
    const now = Date.now();
    const addedIds: string[] = [];
    let mutated = false;
    this.storage.transactionSync(() => {
      if (typeof batch.coreContent === "string") {
        mutated = this.writeDocWithRevision({ kind: "core" }, batch.coreContent, batch.coreSource ?? "write", now) || mutated;
      }
      if (batch.channelId && typeof batch.channelContent === "string") {
        mutated = this.writeDocWithRevision({ kind: "channel", channelId: batch.channelId }, batch.channelContent, batch.coreSource ?? "write", now) || mutated;
      }
      if ((batch.addItems?.length ?? 0) > 0) {
        const existingNorm = new Set(
          this.sql
            .exec<{ content: string; channel_id: string | null }>(`SELECT content, channel_id FROM tock_memory_items WHERE superseded_by IS NULL ORDER BY created_at DESC LIMIT 250`)
            .toArray()
            .map((r) => `${r.channel_id ?? ""}:${normalizeFact(String(r.content))}`),
        );
        for (const item of batch.addItems ?? []) {
          const supersedesId = item.supersedesId?.trim() || undefined;
          const normKey = `${item.channelId ?? ""}:${normalizeFact(item.content)}`;
          if (!supersedesId && existingNorm.has(normKey)) continue;
          existingNorm.add(normKey);
          addedIds.push(this.insertMemoryItem(item, now));
          mutated = true;
        }
      }
    });
    if (mutated) this.bumpRecallEpoch();
    return { addedIds };
  }

  renderStableContext(channelId?: string | null): string {
    const parts: string[] = [];
    const core = this.getCore();
    if (core.content.trim()) parts.push(`## Core Memory\n${core.content.trim()}`);
    if (channelId) {
      const ch = this.getChannelMemory(channelId);
      if (ch.content.trim()) parts.push(`## Channel Memory\n${ch.content.trim()}`);
    }
    return parts.join("\n\n");
  }

  private formatRecallHits(hits: readonly MemoryItem[]): string {
    if (hits.length === 0) return "";
    return `## Relevant Memory\n${hits.map((h) => `- (${h.kind}, ${h.channelId ? "channel" : "global"}) ${h.content}`).join("\n")}`;
  }

  renderQueryRecall(queryText: string, limit = 6, channelId?: string | null): string {
    const trimmed = queryText.trim();
    if (!trimmed) return "";
    const key = `${this.recallEpoch}\0fts\0${channelId ?? ""}\0${limit}\0${trimmed}`;
    const cached = this.recallCache.get(key);
    if (cached !== undefined) return cached;
    const rendered = this.formatRecallHits(this.search(trimmed, limit, channelId));
    this.setRecallCache(key, rendered);
    return rendered;
  }

  async renderQueryRecallHybrid(queryText: string, limit = 6, channelId?: string | null): Promise<string> {
    const trimmed = queryText.trim();
    if (!trimmed) return "";
    const key = `${this.recallEpoch}\0hybrid\0${channelId ?? ""}\0${limit}\0${trimmed}`;
    const cached = this.recallCache.get(key);
    if (cached !== undefined) return cached;
    const epochBefore = this.recallEpoch;
    const rendered = this.formatRecallHits(await this.searchHybrid(trimmed, limit, channelId));
    if (this.recallEpoch === epochBefore) this.setRecallCache(key, rendered);
    return rendered;
  }

  renderAutoContext(queryText: string, channelId?: string | null): string {
    return [this.renderStableContext(channelId), this.renderQueryRecall(queryText, 6, channelId)].filter(Boolean).join("\n\n");
  }

  consolidateWithModel(
    models: Models,
    model: Model<Api>,
    sessionId: string,
    transcriptText: string,
    redact?: (text: string) => Promise<string>,
    channelId?: string | null,
  ): Promise<{ updated: boolean; addedFacts: number }> {
    return consolidateMemoryWithModel(this, models, model, sessionId, transcriptText, redact, channelId);
  }
}
