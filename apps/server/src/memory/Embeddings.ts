import type { Credential } from "@earendil-works/pi-ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import type { Env } from "../env.js";
import { DoEnv } from "../platform/DoEnv.js";
import { CREDENTIAL_PREFIX, decodeVaultCredential } from "../runtime/credentials.js";
import { Vault } from "../storage/Vault.js";

const DEFAULT_OPENAI_EMBEDDING_MODEL = "text-embedding-3-small";
const OPENAI_EMBEDDINGS_URL = "https://api.openai.com/v1/embeddings";
const RRF_K = 60;

/** Why an embedding call failed. The message keeps the code the memory tools and logs have always shown. */
export class EmbeddingFailed extends Schema.TaggedError<EmbeddingFailed>()("EmbeddingFailed", {
  reason: Schema.Literals([
    "config",
    "credential_missing",
    "http",
    "transport",
    "invalid_response",
    "mismatch",
    "vector_invalid",
  ]),
  provider: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    switch (this.reason) {
      case "config":
        return this.detail;
      case "credential_missing":
        return `embedding_credential_missing:${this.provider}`;
      case "http":
        return `embedding_http_${this.detail}`;
      case "transport":
        return `embedding_transport:${this.detail}`;
      case "invalid_response":
        return "embedding_response_invalid";
      case "mismatch":
        return `embedding_response_mismatch:expected_${this.detail}`;
      case "vector_invalid":
        return "embedding_vector_invalid";
    }
  }
}

const isEmbeddingFailed = Schema.is(EmbeddingFailed);

const EmbeddingResponse = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      index: Schema.optional(Schema.Number),
      embedding: Schema.Array(Schema.Number),
    }),
  ),
});

type Target = { readonly provider: string; readonly model: string; readonly url: string };

/** EMBEDDING_MODEL (`provider/model` or a bare OpenAI model) and EMBEDDING_URL; neither set means embeddings are off. */
const parseTarget = (
  env: Pick<Env, "EMBEDDING_MODEL" | "EMBEDDING_URL">,
): Target | EmbeddingFailed | null => {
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
        return new EmbeddingFailed({
          reason: "config",
          provider,
          detail: `invalid_embedding_model:${configuredModel}`,
        });
      }
    } else {
      model = configuredModel;
    }
  }
  const url = configuredUrl || (provider === "openai" ? OPENAI_EMBEDDINGS_URL : "");
  if (!url)
    return new EmbeddingFailed({
      reason: "config",
      provider,
      detail: `embedding_url_required_for_provider:${provider}`,
    });
  return { provider, model, url };
};

const bearerToken = (credential: Credential | undefined): string | null => {
  if (!credential) return null;
  return credential.type === "api_key"
    ? credential.key?.trim() || null
    : credential.access.trim() || null;
};

/** Text embeddings from the configured provider, authorised by the owner's credential in the vault. */
export class Embeddings extends Context.Service<
  Embeddings,
  {
    readonly configured: boolean;
    readonly embed: (
      texts: readonly string[],
    ) => Effect.Effect<readonly Float32Array[], EmbeddingFailed>;
  }
>()("@kiko/server/memory/Embeddings") {}

const make = Effect.gen(function* () {
  const env = yield* DoEnv;
  const vault = yield* Vault;
  const http = yield* HttpClient.HttpClient;
  const target = parseTarget(env);

  const embed = Effect.fn("Embeddings.embed")(function* (texts: readonly string[]) {
    if (texts.length === 0) return [];
    if (target === null)
      return yield* new EmbeddingFailed({
        reason: "config",
        provider: "",
        detail: "embedding_not_configured",
      });
    if (isEmbeddingFailed(target)) return yield* target;
    const { provider } = target;
    const raw = yield* vault.resolve(`${CREDENTIAL_PREFIX}${provider}`).pipe(Effect.orDie);
    const token = bearerToken(raw ? decodeVaultCredential(raw) : undefined);
    if (!token)
      return yield* new EmbeddingFailed({ reason: "credential_missing", provider, detail: "" });

    const request = HttpClientRequest.post(target.url).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.bodyJsonUnsafe({ model: target.model, input: [...texts] }),
    );
    const response = yield* http
      .execute(request)
      .pipe(
        Effect.mapError(
          (cause) =>
            new EmbeddingFailed({
              reason: "transport",
              provider,
              detail: cause.message.slice(0, 300),
            }),
        ),
      );
    if (response.status < 200 || response.status >= 300) {
      const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
      return yield* new EmbeddingFailed({
        reason: "http",
        provider,
        detail: `${response.status}:${body.slice(0, 300)}`,
      });
    }
    const rows = (yield* HttpClientResponse.schemaBodyJson(EmbeddingResponse)(response).pipe(
      Effect.mapError(
        () => new EmbeddingFailed({ reason: "invalid_response", provider, detail: "" }),
      ),
    )).data;
    if (rows.length !== texts.length) {
      return yield* new EmbeddingFailed({
        reason: "mismatch",
        provider,
        detail: String(texts.length),
      });
    }
    const ordered = rows.every((row) => typeof row.index === "number")
      ? [...rows].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      : rows;
    if (
      ordered.some(
        (row) => row.embedding.length === 0 || row.embedding.some((n) => !Number.isFinite(n)),
      )
    ) {
      return yield* new EmbeddingFailed({ reason: "vector_invalid", provider, detail: "" });
    }
    return ordered.map((row) => new Float32Array(row.embedding));
  });

  return Embeddings.of({ configured: target !== null, embed });
});

export const layer = Layer.effect(Embeddings, make);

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
  return [...scores.values()].sort((a, b) => b.score - a.score).map((entry) => entry.item);
}

/** Scores raw SQLite embedding rows, slices top `limit`, and hydrates winners only. */
export function rankEmbeddedRows<
  Row extends { readonly embedding?: unknown },
  Item extends { readonly id: string },
>(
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
