import {
  contentText,
  type Api,
  type Credential,
  type CredentialStore,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import { arr, compile, lit, num, obj, opt, str, union } from "@earendil-works/pi-schema";
import type { Env } from "../env.js";
import type { MemoryItem } from "../types.js";

const MAX_REVISIONS = 50;
const MAX_CONSOLIDATION_FAILURES = 30;
const DEFAULT_OPENAI_EMBEDDING_MODEL = "text-embedding-3-small";
const OPENAI_EMBEDDINGS_URL = "https://api.openai.com/v1/embeddings";
const RRF_K = 60;

export type EmbeddingFn = (texts: readonly string[]) => Promise<readonly Float32Array[]>;

const embeddingResponseSchema = obj({
  data: arr(
    obj({
      index: opt(num()),
      embedding: arr(num()),
    }),
  ),
});

const embeddingResponseValidator = compile(embeddingResponseSchema);

function extractBearerToken(credential: Credential | undefined): string | null {
  if (!credential) return null;
  switch (credential.type) {
    case "api_key":
      return credential.key?.trim() || null;
    case "oauth":
      return credential.access.trim() || null;
    default: {
      const _exhaustive: never = credential;
      return _exhaustive;
    }
  }
}

function parseEmbeddingTarget(
  env: Pick<Env, "EMBEDDING_MODEL" | "EMBEDDING_URL">,
): { provider: string; model: string; url: string } | null {
  const configuredModel = env.EMBEDDING_MODEL?.trim();
  const configuredUrl = env.EMBEDDING_URL?.trim();
  if (!configuredModel && !configuredUrl) return null;

  let provider = "openai";
  let model = DEFAULT_OPENAI_EMBEDDING_MODEL;
  if (configuredModel) {
    const slash = configuredModel.indexOf("/");
    if (slash >= 0) {
      provider = configuredModel.slice(0, slash).trim();
      model = configuredModel.slice(slash + 1).trim();
      if (!provider || !model) {
        throw new Error(`invalid_embedding_model:${configuredModel}`);
      }
    } else {
      model = configuredModel;
    }
  }

  const url = configuredUrl || (provider === "openai" ? OPENAI_EMBEDDINGS_URL : "");
  if (!url) {
    throw new Error(`embedding_url_required_for_provider:${provider}`);
  }
  return { provider, model, url };
}

export function createProviderEmbedder(
  credentials: CredentialStore,
  env: Pick<Env, "EMBEDDING_MODEL" | "EMBEDDING_URL">,
): EmbeddingFn | null {
  const target = parseEmbeddingTarget(env);
  if (!target) return null;

  return async (texts) => {
    if (texts.length === 0) return [];
    const credential = await credentials.read(target.provider);
    const token = extractBearerToken(credential);
    if (!token) {
      throw new Error(`embedding_credential_missing:${target.provider}`);
    }

    const res = await fetch(target.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        model: target.model,
        input: [...texts],
      }),
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300);
      throw new Error(`embedding_http_${res.status}:${detail}`);
    }

    let rawJson: unknown;
    try {
      rawJson = await res.json();
    } catch (err) {
      throw new Error(
        `embedding_invalid_json:${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const validated = embeddingResponseValidator.validate(rawJson);
    if (!validated.ok) {
      throw new Error("embedding_response_invalid");
    }
    const rows = validated.value.data;
    if (rows.length !== texts.length) {
      throw new Error(`embedding_response_mismatch:expected_${texts.length}`);
    }
    const ordered = rows.every((row) => typeof row.index === "number")
      ? [...rows].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      : rows;
    return ordered.map((row) => {
      if (row.embedding.length === 0 || row.embedding.some((n) => !Number.isFinite(n))) {
        throw new Error("embedding_vector_invalid");
      }
      return new Float32Array(row.embedding);
    });
  };
}

export function encodeEmbedding(vec: Float32Array | readonly number[]): Uint8Array {
  const f32 = vec instanceof Float32Array ? vec : new Float32Array(vec);
  return new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength).slice();
}

export function decodeEmbedding(blob: unknown): Float32Array | null {
  if (blob instanceof ArrayBuffer) {
    if (blob.byteLength === 0 || blob.byteLength % 4 !== 0) return null;
    return new Float32Array(blob);
  }
  if (blob instanceof Uint8Array) {
    if (blob.byteLength === 0 || blob.byteLength % 4 !== 0) return null;
    const copy = blob.slice();
    return new Float32Array(copy.buffer, copy.byteOffset, copy.byteLength / 4);
  }
  return null;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function reciprocalRankFusion<T>(
  rankings: readonly (readonly { readonly id: string; readonly item: T }[])[],
  k = RRF_K,
): T[] {
  const scores = new Map<string, { score: number; item: T }>();
  for (const list of rankings) {
    for (let rank = 0; rank < list.length; rank++) {
      const entry = list[rank]!;
      const prev = scores.get(entry.id);
      const contrib = 1 / (k + rank + 1);
      if (prev) {
        prev.score += contrib;
      } else {
        scores.set(entry.id, { score: contrib, item: entry.item });
      }
    }
  }
  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}

export interface MemoryConsolidationFailure {
  readonly id: number;
  readonly sessionId: string;
  readonly error: string;
  readonly createdAt: number;
}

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

export type MemoryTopic = "role" | "people" | "preferences" | "projects" | "channel_rules" | "other";

export interface MemoryBatchInput {
  coreContent?: string;
  coreSource?: string;
  channelId?: string | null;
  channelContent?: string;
  addItems?: Array<{
    kind: MemoryItem["kind"];
    topic?: MemoryTopic;
    content: string;
    keywords?: string;
    sourceSessionId?: string | null;
    channelId?: string | null;
    supersedesId?: string;
    embedding?: Float32Array | readonly number[];
  }>;
}

const MemoryTopicSchema = union([
  lit("role"),
  lit("people"),
  lit("preferences"),
  lit("projects"),
  lit("channel_rules"),
  lit("other"),
]);

const consolidationSchema = obj({
  coreContent: opt(str()),
  channelContent: opt(str()),
  addItems: opt(
    arr(
      obj({
        kind: union([lit("fact"), lit("decision"), lit("summary"), lit("preference")]),
        topic: opt(MemoryTopicSchema),
        content: str({ minLength: 1 }),
        keywords: opt(str()),
        scope: opt(union([lit("global"), lit("channel")])),
        supersedesId: opt(str()),
      }),
    ),
  ),
});

const consolidationValidator = compile(consolidationSchema);

function normalizeFact(text: string): string {
  return text
    .replace(/^\s*[-*]\s*/, "")
    .replace(/\s+/g, " ")
    .replace(/[.!]+$/, "")
    .trim()
    .toLowerCase();
}

export function sanitizeFtsQuery(raw: string, joiner: "OR" | "AND" = "OR"): string {
  const tokens = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 12);
  if (tokens.length === 0) return "";
  return tokens
    .map((t) => {
      const escaped = t.replace(/"/g, '""');
      return t.length >= 3 ? `"${escaped}"*` : `"${escaped}"`;
    })
    .join(` ${joiner} `);
}

export class UnifiedMemory {
  private readonly storage: DurableObjectStorage;
  private readonly sql: SqlStorage;
  private embed: EmbeddingFn | null;
  private coreCache: { content: string; version: number; updatedAt: number } | null = null;
  private readonly channelCoreCache = new Map<string, ChannelMemoryDoc>();

  constructor(storage: DurableObjectStorage, embed: EmbeddingFn | null = null) {
    this.storage = storage;
    this.sql = storage.sql;
    this.embed = embed;
  }

  setEmbedder(embed: EmbeddingFn | null): void {
    this.embed = embed;
  }

  hasEmbedder(): boolean {
    return this.embed !== null;
  }

  invalidateCache(): void {
    this.coreCache = null;
    this.channelCoreCache.clear();
  }

  getCore(): { content: string; version: number; updatedAt: number } {
    if (this.coreCache) return this.coreCache;
    const row = this.sql
      .exec(`SELECT content, version, updated_at FROM tock_memory_core WHERE id = 1`)
      .one();
    this.coreCache = {
      content: String(row.content ?? ""),
      version: Number(row.version ?? 1),
      updatedAt: Number(row.updated_at ?? 0),
    };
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
      ? {
          channelId,
          content: String(row.content ?? ""),
          version: Number(row.version ?? 1),
          updatedAt: Number(row.updated_at ?? 0),
        }
      : { channelId, content: "", version: 0, updatedAt: 0 };
    this.channelCoreCache.set(channelId, doc);
    return doc;
  }

  listCoreRevisions(limit = 20): MemoryRevision[] {
    return this.sql
      .exec<{ id: number; version: number; source: string; content: string; created_at: number }>(
        `SELECT id, version, source, content, created_at
         FROM tock_memory_revisions ORDER BY id DESC LIMIT ?`,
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
  }

  listChannelRevisions(channelId: string, limit = 20): MemoryRevision[] {
    return this.sql
      .exec<{ id: number; version: number; source: string; content: string; created_at: number }>(
        `SELECT id, version, source, content, created_at
         FROM tock_channel_memory_revisions WHERE channel_id = ? ORDER BY id DESC LIMIT ?`,
        channelId,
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
  }

  restoreCoreRevision(revisionId: number): { restored: boolean; version?: number } {
    const target = this.sql
      .exec<{ content: string }>(`SELECT content FROM tock_memory_revisions WHERE id = ?`, revisionId)
      .toArray()[0];
    if (!target) return { restored: false };
    this.applyBatch({ coreContent: String(target.content), coreSource: `restore:${revisionId}` });
    return { restored: true, version: this.getCore().version };
  }

  restoreChannelRevision(
    channelId: string,
    revisionId: number,
  ): { restored: boolean; version?: number } {
    const target = this.sql
      .exec<{ content: string }>(
        `SELECT content FROM tock_channel_memory_revisions WHERE channel_id = ? AND id = ?`,
        channelId,
        revisionId,
      )
      .toArray()[0];
    if (!target) return { restored: false };
    this.applyBatch({
      channelId,
      channelContent: String(target.content),
      coreSource: `restore:${revisionId}`,
    });
    return { restored: true, version: this.getChannelMemory(channelId).version };
  }

  search(query: string, limit = 6, channelId?: string | null): MemoryItem[] {
    const fts = sanitizeFtsQuery(query);
    if (!fts) return this.recent(limit, channelId);
    const rows = channelId
      ? this.sql
          .exec(
            `SELECT m.id, m.kind, m.topic, m.content, m.keywords, m.source_session_id, m.channel_id, m.superseded_by, m.created_at
             FROM tock_memory_fts f
             JOIN tock_memory_items m ON m.id = f.id
             WHERE tock_memory_fts MATCH ? AND m.superseded_by IS NULL
               AND (m.channel_id IS NULL OR m.channel_id = ?)
             ORDER BY CASE WHEN m.channel_id = ? THEN 0 ELSE 1 END, bm25(tock_memory_fts) ASC, m.created_at DESC
             LIMIT ?`,
            fts,
            channelId,
            channelId,
            limit,
          )
          .toArray()
      : this.sql
          .exec(
            `SELECT m.id, m.kind, m.topic, m.content, m.keywords, m.source_session_id, m.channel_id, m.superseded_by, m.created_at
             FROM tock_memory_fts f
             JOIN tock_memory_items m ON m.id = f.id
             WHERE tock_memory_fts MATCH ? AND m.superseded_by IS NULL
             ORDER BY bm25(tock_memory_fts) ASC, m.created_at DESC
             LIMIT ?`,
            fts,
            limit,
          )
          .toArray();
    return rows.map((r) => this.mapMemoryItem(r));
  }

  async searchHybrid(query: string, limit = 6, channelId?: string | null): Promise<MemoryItem[]> {
    const trimmed = query.trim();
    if (!trimmed) return this.recent(limit, channelId);
    const candidateLimit = Math.max(limit * 3, 20);
    const ftsHits = this.search(trimmed, candidateLimit, channelId);
    if (!this.embed) {
      return ftsHits.slice(0, limit);
    }

    const [queryVec] = await this.embed([trimmed]);
    if (!queryVec || queryVec.length === 0) {
      throw new Error("embedding_empty_query_vector");
    }

    const rows = channelId
      ? this.sql
          .exec(
            `SELECT id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at, embedding
             FROM tock_memory_items
             WHERE superseded_by IS NULL AND embedding IS NOT NULL
               AND (channel_id IS NULL OR channel_id = ?)
             ORDER BY created_at DESC
             LIMIT 500`,
            channelId,
          )
          .toArray()
      : this.sql
          .exec(
            `SELECT id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at, embedding
             FROM tock_memory_items
             WHERE superseded_by IS NULL AND embedding IS NOT NULL
             ORDER BY created_at DESC
             LIMIT 500`,
          )
          .toArray();

    const vectorScored: Array<{ id: string; item: MemoryItem; score: number }> = [];
    for (const r of rows) {
      const vec = decodeEmbedding(r.embedding);
      if (!vec) continue;
      const score = cosineSimilarity(queryVec, vec);
      if (score > 0) {
        const item = this.mapMemoryItem(r);
        vectorScored.push({ id: item.id, item, score });
      }
    }
    vectorScored.sort((a, b) => b.score - a.score);
    const vectorRanking = vectorScored.slice(0, candidateLimit).map(({ id, item }) => ({ id, item }));
    const ftsRanking = ftsHits.map((item) => ({ id: item.id, item }));

    if (vectorRanking.length === 0) {
      return ftsHits.slice(0, limit);
    }
    return reciprocalRankFusion([ftsRanking, vectorRanking]).slice(0, limit);
  }

  reset(channelId?: string | null): MemoryResetResult {
    const now = Date.now();
    let clearedCore = false;
    let clearedChannels = 0;
    let clearedItems = 0;

    this.storage.transactionSync(() => {
      if (channelId) {
        const itemRows = this.sql
          .exec<{ id: string }>(`SELECT id FROM tock_memory_items WHERE channel_id = ?`, channelId)
          .toArray();
        clearedItems = itemRows.length;
        for (const r of itemRows) {
          this.sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, r.id);
        }
        this.sql.exec(`DELETE FROM tock_memory_items WHERE channel_id = ?`, channelId);
        const chRows = this.sql
          .exec<{ channel_id: string }>(
            `SELECT channel_id FROM tock_channel_memory WHERE channel_id = ?`,
            channelId,
          )
          .toArray();
        clearedChannels = chRows.length;
        this.sql.exec(`DELETE FROM tock_channel_memory WHERE channel_id = ?`, channelId);
        this.sql.exec(`DELETE FROM tock_channel_memory_revisions WHERE channel_id = ?`, channelId);
        this.channelCoreCache.delete(channelId);
        return;
      }

      const itemCount = this.sql
        .exec<{ c: number }>(`SELECT COUNT(*) AS c FROM tock_memory_items`)
        .one();
      clearedItems = Number(itemCount.c ?? 0);
      const chCount = this.sql
        .exec<{ c: number }>(`SELECT COUNT(*) AS c FROM tock_channel_memory`)
        .one();
      clearedChannels = Number(chCount.c ?? 0);

      this.sql.exec(`UPDATE tock_memory_core SET content = '', version = 1, updated_at = ? WHERE id = 1`, now);
      this.sql.exec(`DELETE FROM tock_memory_revisions`);
      this.sql.exec(`DELETE FROM tock_channel_memory`);
      this.sql.exec(`DELETE FROM tock_channel_memory_revisions`);
      this.sql.exec(`DELETE FROM tock_memory_items`);
      this.sql.exec(`DELETE FROM tock_memory_fts`);
      clearedCore = true;
      this.coreCache = { content: "", version: 1, updatedAt: now };
      this.channelCoreCache.clear();
    });

    return { clearedCore, clearedChannels, clearedItems };
  }

  recordConsolidationFailure(sessionId: string, error: string): void {
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_memory_failures (session_id, error, created_at) VALUES (?, ?, ?)`,
      sessionId,
      error.slice(0, 1000),
      now,
    );
    const cutoff = this.sql
      .exec<{ id: number }>(
        `SELECT id FROM tock_memory_failures ORDER BY id DESC LIMIT 1 OFFSET ?`,
        MAX_CONSOLIDATION_FAILURES - 1,
      )
      .toArray()[0]?.id;
    if (cutoff !== undefined) {
      this.sql.exec(`DELETE FROM tock_memory_failures WHERE id < ?`, cutoff);
    }
  }

  listConsolidationFailures(limit = 20): MemoryConsolidationFailure[] {
    return this.sql
      .exec<{ id: number; session_id: string; error: string; created_at: number }>(
        `SELECT id, session_id, error, created_at FROM tock_memory_failures ORDER BY id DESC LIMIT ?`,
        limit,
      )
      .toArray()
      .map((r) => ({
        id: Number(r.id),
        sessionId: String(r.session_id),
        error: String(r.error),
        createdAt: Number(r.created_at),
      }));
  }

  async applyBatchWithEmbeddings(
    batch: MemoryBatchInput,
  ): Promise<{ addedIds: string[] }> {
    const items = batch.addItems ?? [];
    if (!this.embed || items.length === 0) {
      return this.applyBatch(batch);
    }
    const missingIndexes: number[] = [];
    const texts: string[] = [];
    for (let i = 0; i < items.length; i++) {
      if (!items[i]!.embedding) {
        missingIndexes.push(i);
        texts.push(items[i]!.content);
      }
    }
    if (texts.length === 0) {
      return this.applyBatch(batch);
    }
    const vectors = await this.embed(texts);
    const enriched = items.map((item) => ({ ...item }));
    for (let j = 0; j < missingIndexes.length; j++) {
      const idx = missingIndexes[j]!;
      enriched[idx]!.embedding = vectors[j];
    }
    return this.applyBatch({ ...batch, addItems: enriched });
  }

  recent(limit = 8, channelId?: string | null): MemoryItem[] {
    const rows = channelId
      ? this.sql
          .exec(
            `SELECT id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at
             FROM tock_memory_items
             WHERE superseded_by IS NULL AND (channel_id IS NULL OR channel_id = ?)
             ORDER BY CASE WHEN channel_id = ? THEN 0 ELSE 1 END, created_at DESC LIMIT ?`,
            channelId,
            channelId,
            limit,
          )
          .toArray()
      : this.sql
          .exec(
            `SELECT id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at
             FROM tock_memory_items WHERE superseded_by IS NULL ORDER BY created_at DESC LIMIT ?`,
            limit,
          )
          .toArray();
    return rows.map((r) => this.mapMemoryItem(r));
  }

  listTopics(channelId?: string | null): Array<{ topic: MemoryTopic; count: number; items: MemoryItem[] }> {
    const rows = channelId
      ? this.sql
          .exec(
            `SELECT id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at
             FROM tock_memory_items
             WHERE superseded_by IS NULL AND (channel_id IS NULL OR channel_id = ?)
             ORDER BY topic ASC, created_at DESC LIMIT 100`,
            channelId,
          )
          .toArray()
      : this.sql
          .exec(
            `SELECT id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at
             FROM tock_memory_items WHERE superseded_by IS NULL ORDER BY topic ASC, created_at DESC LIMIT 100`,
          )
          .toArray();
    const groups = new Map<MemoryTopic, MemoryItem[]>();
    for (const r of rows) {
      const item = this.mapMemoryItem(r);
      const t = (item.topic ?? "other") as MemoryTopic;
      const list = groups.get(t) ?? [];
      list.push(item);
      groups.set(t, list);
    }
    return [...groups.entries()].map(([topic, items]) => ({ topic, count: items.length, items }));
  }

  deleteTopic(topic: MemoryTopic, channelId?: string | null): number {
    const rows = channelId
      ? this.sql
          .exec<{ id: string }>(
            `SELECT id FROM tock_memory_items WHERE topic = ? AND superseded_by IS NULL AND channel_id = ?`,
            topic,
            channelId,
          )
          .toArray()
      : this.sql
          .exec<{ id: string }>(
            `SELECT id FROM tock_memory_items WHERE topic = ? AND superseded_by IS NULL`,
            topic,
          )
          .toArray();
    if (rows.length === 0) return 0;
    this.storage.transactionSync(() => {
      for (const r of rows) {
        this.sql.exec(`UPDATE tock_memory_items SET superseded_by = 'deleted' WHERE id = ?`, r.id);
        this.sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, r.id);
      }
    });
    return rows.length;
  }

  private mapMemoryItem(r: Record<string, SqlStorageValue>): MemoryItem {
    const t = String(r.topic ?? "other");
    const topic: MemoryTopic =
      t === "role" ||
      t === "people" ||
      t === "preferences" ||
      t === "projects" ||
      t === "channel_rules"
        ? t
        : "other";
    return {
      id: String(r.id),
      kind: (String(r.kind) as MemoryItem["kind"]) || "fact",
      topic,
      content: String(r.content),
      keywords: r.keywords ? String(r.keywords) : "",
      sourceSessionId: r.source_session_id ? String(r.source_session_id) : null,
      channelId: r.channel_id ? String(r.channel_id) : null,
      supersededBy: r.superseded_by ? String(r.superseded_by) : null,
      createdAt: Number(r.created_at),
    };
  }

  private insertMemoryItem(
    item: NonNullable<MemoryBatchInput["addItems"]>[number],
    now: number,
  ): string {
    const id = crypto.randomUUID();
    const itemChannelId = item.channelId ?? null;
    const supersedesId = item.supersedesId?.trim() || undefined;
    const keywords = (item.keywords ?? "").trim();
    const embeddingBlob = item.embedding ? encodeEmbedding(item.embedding) : null;
    this.sql.exec(
      `INSERT INTO tock_memory_items (id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, created_at, embedding)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      id,
      item.kind,
      item.topic ?? "other",
      item.content,
      keywords,
      item.sourceSessionId ?? null,
      itemChannelId,
      now,
      embeddingBlob,
    );
    this.sql.exec(
      `INSERT INTO tock_memory_fts (id, content, keywords) VALUES (?, ?, ?)`,
      id,
      item.content,
      keywords,
    );
    if (supersedesId) {
      this.sql.exec(
        `UPDATE tock_memory_items SET superseded_by = ? WHERE id = ?`,
        id,
        supersedesId,
      );
      this.sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, supersedesId);
    }
    return id;
  }

  applyBatch(batch: MemoryBatchInput): { addedIds: string[] } {
    const now = Date.now();
    const addedIds: string[] = [];

    this.storage.transactionSync(() => {
      if (typeof batch.coreContent === "string") {
        const current = this.getCore();
        if (batch.coreContent !== current.content) {
          const nextVersion = current.version + 1;
          this.sql.exec(
            `UPDATE tock_memory_core SET content = ?, version = ?, updated_at = ? WHERE id = 1`,
            batch.coreContent,
            nextVersion,
            now,
          );
          this.sql.exec(
            `INSERT INTO tock_memory_revisions (version, source, content, created_at) VALUES (?, ?, ?, ?)`,
            nextVersion,
            batch.coreSource ?? "write",
            batch.coreContent,
            now,
          );
          if (nextVersion % 64 === 0) {
            const cutoff = this.sql
              .exec<{ id: number }>(
                `SELECT id FROM tock_memory_revisions ORDER BY id DESC LIMIT 1 OFFSET ?`,
                MAX_REVISIONS,
              )
              .toArray()[0];
            if (cutoff !== undefined) {
              this.sql.exec(`DELETE FROM tock_memory_revisions WHERE id <= ?`, cutoff.id);
            }
          }
          this.coreCache = { content: batch.coreContent, version: nextVersion, updatedAt: now };
        }
      }

      if (batch.channelId && typeof batch.channelContent === "string") {
        const current = this.getChannelMemory(batch.channelId);
        if (batch.channelContent !== current.content) {
          const nextVersion = current.version + 1;
          this.sql.exec(
            `INSERT INTO tock_channel_memory (channel_id, content, version, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(channel_id) DO UPDATE SET
               content = excluded.content,
               version = excluded.version,
               updated_at = excluded.updated_at`,
            batch.channelId,
            batch.channelContent,
            nextVersion,
            now,
          );
          this.sql.exec(
            `INSERT INTO tock_channel_memory_revisions (channel_id, version, source, content, created_at)
             VALUES (?, ?, ?, ?, ?)`,
            batch.channelId,
            nextVersion,
            batch.coreSource ?? "write",
            batch.channelContent,
            now,
          );
          if (nextVersion % 64 === 0) {
            const cutoff = this.sql
              .exec<{ id: number }>(
                `SELECT id FROM tock_channel_memory_revisions WHERE channel_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?`,
                batch.channelId,
                MAX_REVISIONS,
              )
              .toArray()[0];
            if (cutoff !== undefined) {
              this.sql.exec(
                `DELETE FROM tock_channel_memory_revisions WHERE channel_id = ? AND id <= ?`,
                batch.channelId,
                cutoff.id,
              );
            }
          }
          this.channelCoreCache.set(batch.channelId, {
            channelId: batch.channelId,
            content: batch.channelContent,
            version: nextVersion,
            updatedAt: now,
          });
        }
      }

      if ((batch.addItems?.length ?? 0) > 0) {
        const existingNorm = new Set(
          this.sql
            .exec<{ content: string; channel_id: string | null }>(
              `SELECT content, channel_id FROM tock_memory_items WHERE superseded_by IS NULL ORDER BY created_at DESC LIMIT 250`,
            )
            .toArray()
            .map((r) => `${r.channel_id ?? ""}:${normalizeFact(String(r.content))}`),
        );
        for (const item of batch.addItems ?? []) {
          const itemChannelId = item.channelId ?? null;
          const supersedesId = item.supersedesId?.trim() || undefined;
          const normKey = `${itemChannelId ?? ""}:${normalizeFact(item.content)}`;
          if (!supersedesId && existingNorm.has(normKey)) continue;
          existingNorm.add(normKey);
          addedIds.push(this.insertMemoryItem(item, now));
        }
      }
    });

    return { addedIds };
  }

  renderStableContext(channelId?: string | null): string {
    const parts: string[] = [];
    const core = this.getCore();
    if (core.content.trim()) {
      parts.push(`## Core Memory\n${core.content.trim()}`);
    }
    if (channelId) {
      const ch = this.getChannelMemory(channelId);
      if (ch.content.trim()) {
        parts.push(`## Channel Memory\n${ch.content.trim()}`);
      }
    }
    return parts.join("\n\n");
  }

  private formatRecallHits(hits: readonly MemoryItem[]): string {
    if (hits.length === 0) return "";
    const lines = hits.map((h) => {
      const scope = h.channelId ? "channel" : "global";
      return `- (${h.kind}, ${scope}) ${h.content}`;
    });
    return `## Relevant Memory\n${lines.join("\n")}`;
  }

  renderQueryRecall(queryText: string, limit = 6, channelId?: string | null): string {
    const trimmed = queryText.trim();
    if (!trimmed) return "";
    return this.formatRecallHits(this.search(trimmed, limit, channelId));
  }

  async renderQueryRecallHybrid(
    queryText: string,
    limit = 6,
    channelId?: string | null,
  ): Promise<string> {
    const trimmed = queryText.trim();
    if (!trimmed) return "";
    const hits = await this.searchHybrid(trimmed, limit, channelId);
    return this.formatRecallHits(hits);
  }

  renderAutoContext(queryText: string, channelId?: string | null): string {
    const parts: string[] = [];
    const stable = this.renderStableContext(channelId);
    if (stable) parts.push(stable);
    const recall = this.renderQueryRecall(queryText, 6, channelId);
    if (recall) parts.push(recall);
    return parts.join("\n\n");
  }

  private topActiveForConsolidation(transcriptText: string, channelId?: string | null): MemoryItem[] {
    const relevant = this.search(transcriptText.slice(-2000), 15, channelId);
    const recent = this.recent(15, channelId);
    const seen = new Map<string, MemoryItem>();
    for (const item of [...relevant, ...recent]) {
      if (!seen.has(item.id)) {
        seen.set(item.id, item);
        if (seen.size >= 15) break;
      }
    }
    return [...seen.values()];
  }

  async consolidateWithModel(
    models: Models,
    model: Model<Api>,
    sessionId: string,
    transcriptText: string,
    redact?: (text: string) => Promise<string>,
    channelId?: string | null,
  ): Promise<{ updated: boolean; addedFacts: number }> {
    const scrubbedTranscript = redact ? await redact(transcriptText) : transcriptText;
    const currentCore = this.getCore().content;
    const currentChannel = channelId ? this.getChannelMemory(channelId).content : "";
    const existingActive = this.topActiveForConsolidation(scrubbedTranscript, channelId);
    const activeFactsBlock =
      existingActive.length > 0
        ? existingActive
            .map((item) => {
              const scope = item.channelId ? "channel" : "global";
              const kw = item.keywords ? ` | keywords: ${item.keywords}` : "";
              return `- [id:${item.id}] (${item.kind}, ${item.topic ?? "other"}, ${scope}) ${item.content}${kw}`;
            })
            .join("\n")
        : "(none)";

    const systemPrompt = [
      "You consolidate personal agent memory across channels. Return strict JSON only with shape:",
      '{"coreContent":"optional updated compact global owner dossier under 1200 words","channelContent":"optional updated compact channel-specific summary under 600 words","addItems":[{"kind":"fact|decision|summary|preference","topic":"role|people|preferences|projects|channel_rules|other","content":"...","keywords":"comma-separated conceptual synonyms/aliases for search recall","scope":"global|channel","supersedesId":"optional exact id from Existing Active Memory when replacing a stale or contradicted fact"}]}',
      "Put owner-wide facts/preferences in global scope and project/channel-specific details in channel scope.",
      'Include conceptual keywords/aliases on each added item so conceptual queries match full-text search (e.g. "coffee, oat milk, drink order, usual").',
      "When a new fact updates or contradicts an item in Existing Active Memory, set supersedesId to that item's exact id instead of duplicating contradictions.",
      "Never store secrets or tokens. Omit unchanged fields.",
    ].join("\n");

    const userPrompt = [
      `Current Global Core Memory:\n${currentCore || "(empty)"}`,
      ...(channelId ? [`Current Channel Memory (${channelId}):\n${currentChannel || "(empty)"}`] : []),
      `Existing Active Memory (top 15):\n${activeFactsBlock}`,
      `Recent Transcript (session ${sessionId}):\n${scrubbedTranscript.slice(-8000)}`,
    ].join("\n\n");

    const msg = await models.completeSimple(
      model,
      { systemPrompt, messages: [{ role: "user", content: userPrompt, timestamp: Date.now() }] },
      { sessionId: `tock-mem-${sessionId}` },
    );
    const raw = contentText(msg.content).trim();
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("consolidation_no_json_object");
    }

    let rawParsed: unknown;
    try {
      rawParsed = JSON.parse(jsonMatch[0]);
    } catch (err) {
      throw new Error(
        `consolidation_invalid_json:${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const validated = consolidationValidator.validate(rawParsed);
    if (!validated.ok) {
      throw new Error("consolidation_schema_invalid");
    }
    const parsed = validated.value;

    const coreContent =
      typeof parsed.coreContent === "string" && parsed.coreContent.trim()
        ? redact
          ? await redact(parsed.coreContent.trim())
          : parsed.coreContent.trim()
        : undefined;

    const channelContent =
      channelId && typeof parsed.channelContent === "string" && parsed.channelContent.trim()
        ? redact
          ? await redact(parsed.channelContent.trim())
          : parsed.channelContent.trim()
        : undefined;

    const addItems = await Promise.all(
      (parsed.addItems ?? []).map(async (i) => ({
        kind: i.kind,
        topic: i.topic ?? ("other" as const),
        content: redact ? await redact(i.content) : i.content,
        keywords: i.keywords
          ? redact
            ? await redact(i.keywords.trim())
            : i.keywords.trim()
          : "",
        supersedesId: i.supersedesId?.trim() || undefined,
        sourceSessionId: sessionId,
        channelId: i.scope === "channel" && channelId ? channelId : null,
      })),
    );

    const res = await this.applyBatchWithEmbeddings({
      coreContent,
      channelId,
      channelContent,
      coreSource: `consolidate:${sessionId}`,
      addItems,
    });
    return {
      updated: true,
      addedFacts: res.addedIds.length,
    };
  }
}
