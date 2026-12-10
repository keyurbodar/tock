import type { Credential, CredentialStore } from "@earendil-works/pi-ai";
import { arr, compile, num, obj, opt } from "@earendil-works/pi-schema";
import type { Env } from "../env.js";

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
    }).map((vec, idx, all) => {
      if (idx > 0 && vec.length !== all[0]!.length) {
        console.warn("embedding_dimension_mismatch", {
          expectedDimension: all[0]!.length,
          actualDimension: vec.length,
          index: idx,
        });
      }
      return vec;
    });
  };
}

export function encodeEmbedding(vec: Float32Array | readonly number[]): Uint8Array {
  const f32 = vec instanceof Float32Array ? vec : new Float32Array(vec);
  return new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength).slice();
}

function decodeEmbedding(blob: unknown): Float32Array | null {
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

/** Scores raw SQLite embedding rows, slices top `limit`, and hydrates winners only. */
export function rankEmbeddedRows<Row extends { readonly embedding?: unknown }, Item extends { readonly id: string }>(
  rows: readonly Row[],
  queryVec: Float32Array,
  limit: number,
  hydrate: (row: Row) => Item,
): Array<{ readonly id: string; readonly item: Item }> {
  const scored: Array<{ row: Row; score: number }> = [];
  for (const row of rows) {
    const vec = decodeEmbedding(row.embedding);
    if (!vec) continue;
    if (vec.length !== queryVec.length) {
      console.warn("embedding_dimension_mismatch", {
        queryDimension: queryVec.length,
        storedDimension: vec.length,
      });
      continue;
    }
    const score = cosineSimilarity(queryVec, vec);
    if (score > 0) scored.push({ row, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ row }) => {
    const item = hydrate(row);
    return { id: item.id, item };
  });
}
