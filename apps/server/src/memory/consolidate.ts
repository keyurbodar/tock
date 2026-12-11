import { contentText, type Api, type Model, type Models } from "@earendil-works/pi-ai";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MEMORY_TOPICS, type MemoryTopic } from "@kiko/protocol";
import { pruneByCutoff } from "../lib/sql.js";
import type { MemoryItem } from "../types.js";

const MAX_CONSOLIDATION_FAILURES = 30;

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

export interface MemoryConsolidationFailure {
  readonly id: number;
  readonly sessionId: string;
  readonly error: string;
  readonly createdAt: number;
}

export function recordConsolidationFailureRow(
  sql: SqlStorage,
  sessionId: string,
  error: string,
  now: number,
): void {
  sql.exec(
    `INSERT INTO tock_memory_failures (session_id, error, created_at) VALUES (?, ?, ?)`,
    sessionId,
    error.slice(0, 1000),
    now,
  );
  pruneByCutoff(sql, {
    table: "tock_memory_failures",
    orderColumn: "id",
    keep: MAX_CONSOLIDATION_FAILURES,
  });
}

export function listConsolidationFailureRows(
  sql: SqlStorage,
  limit = 20,
): MemoryConsolidationFailure[] {
  return sql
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

/** What the consolidation model must return; anything else is a failed consolidation, not a partial write. */
const ConsolidationReply = Schema.Struct({
  coreContent: Schema.optional(Schema.String),
  channelContent: Schema.optional(Schema.String),
  addItems: Schema.optional(
    Schema.Array(
      Schema.Struct({
        kind: Schema.Literals(["fact", "decision", "summary", "preference"]),
        topic: Schema.optional(
          Schema.Literals(["role", "people", "preferences", "projects", "channel_rules", "other"]),
        ),
        content: Schema.String.check(Schema.isMinLength(1)),
        keywords: Schema.optional(Schema.String),
        scope: Schema.optional(Schema.Literals(["global", "channel"])),
        supersedesId: Schema.optional(Schema.String),
      }),
    ),
  ),
});
const decodeReply = Schema.decodeUnknownOption(Schema.fromJsonString(ConsolidationReply));

export class ConsolidationFailed extends Schema.TaggedError<ConsolidationFailed>()(
  "ConsolidationFailed",
  {
    reason: Schema.Literals(["no_json_object", "schema_invalid"]),
  },
) {
  override get message(): string {
    return this.reason === "no_json_object"
      ? "consolidation_no_json_object"
      : "consolidation_schema_invalid";
  }
}

const TOPIC_LIST_TEXT = MEMORY_TOPICS.join("|");

export interface ConsolidationStore<E> {
  readonly getCore: () => Effect.Effect<{ content: string; version: number; updatedAt: number }>;
  readonly getChannelMemory: (
    channelId: string,
  ) => Effect.Effect<{ content: string; version: number; updatedAt: number }>;
  readonly search: (
    query: string,
    limit?: number,
    channelId?: string | null,
  ) => Effect.Effect<MemoryItem[]>;
  readonly recent: (limit?: number, channelId?: string | null) => Effect.Effect<MemoryItem[]>;
  readonly applyBatchWithEmbeddings: (
    batch: MemoryBatchInput,
  ) => Effect.Effect<{ addedIds: string[] }, E>;
}

/** Extracts the first balanced {...} JSON object (string/escape aware). */
function extractBalancedJsonObject(raw: string): string | null {
  const start = raw.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

const topActiveForConsolidation = Effect.fnUntraced(function* <E>(
  store: ConsolidationStore<E>,
  transcriptText: string,
  channelId?: string | null,
) {
  const relevant = yield* store.search(transcriptText.slice(-2000), 15, channelId);
  const recent = yield* store.recent(15, channelId);
  const seen = new Map<string, MemoryItem>();
  for (const item of [...relevant, ...recent]) {
    if (!seen.has(item.id)) {
      seen.set(item.id, item);
      if (seen.size >= 15) break;
    }
  }
  return [...seen.values()];
});

/** Folds a transcript into core, channel and item memory through one model call. */
export const consolidateMemoryWithModel = Effect.fn("Memory.consolidate")(function* <E, R>(
  store: ConsolidationStore<E>,
  models: Models,
  model: Model<Api>,
  sessionId: string,
  transcriptText: string,
  redact: ((text: string) => Effect.Effect<string, R>) | undefined,
  channelId?: string | null,
) {
  const scrub = (text: string) => (redact ? redact(text) : Effect.succeed(text));
  const scrubbedTranscript = yield* scrub(transcriptText);
  const currentCore = (yield* store.getCore()).content;
  const currentChannel = channelId ? (yield* store.getChannelMemory(channelId)).content : "";
  const existingActive = yield* topActiveForConsolidation(store, scrubbedTranscript, channelId);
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
    `{"coreContent":"optional updated compact global owner dossier under 1200 words","channelContent":"optional updated compact channel-specific summary under 600 words","addItems":[{"kind":"fact|decision|summary|preference","topic":"${TOPIC_LIST_TEXT}","content":"...","keywords":"comma-separated conceptual synonyms/aliases for search recall","scope":"global|channel","supersedesId":"optional exact id from Existing Active Memory when replacing a stale or contradicted fact"}]}`,
    "Put owner-wide facts/preferences in global scope and project/channel-specific details in channel scope.",
    'Include conceptual keywords/aliases on each added item so conceptual queries match full-text search (e.g. "coffee, oat milk, drink order, usual").',
    "When a new fact updates or contradicts an item in Existing Active Memory, set supersedesId to that item's exact id instead of duplicating contradictions.",
    "Never store secrets or tokens. Omit unchanged fields.",
  ].join("\n");

  const userPrompt = [
    `Current Global Core Memory:\n${currentCore || "(empty)"}`,
    ...(channelId
      ? [`Current Channel Memory (${channelId}):\n${currentChannel || "(empty)"}`]
      : []),
    `Existing Active Memory (top 15):\n${activeFactsBlock}`,
    `Recent Transcript (session ${sessionId}):\n${scrubbedTranscript.slice(-8000)}`,
  ].join("\n\n");

  const now = yield* Clock.currentTimeMillis;
  const msg = yield* Effect.promise(() =>
    models.completeSimple(
      model,
      { systemPrompt, messages: [{ role: "user", content: userPrompt, timestamp: now }] },
      { sessionId: `kiko-mem-${sessionId}` },
    ),
  );
  const raw = contentText(msg.content).trim();
  const jsonText = extractBalancedJsonObject(raw);
  if (!jsonText) return yield* new ConsolidationFailed({ reason: "no_json_object" });
  const reply = decodeReply(jsonText);
  if (Option.isNone(reply)) return yield* new ConsolidationFailed({ reason: "schema_invalid" });
  const parsed = reply.value;

  const coreContent = parsed.coreContent?.trim()
    ? yield* scrub(parsed.coreContent.trim())
    : undefined;
  const channelContent =
    channelId && parsed.channelContent?.trim()
      ? yield* scrub(parsed.channelContent.trim())
      : undefined;

  const activeById = new Map(existingActive.map((item) => [item.id, item]));
  const addItems = yield* Effect.forEach(parsed.addItems ?? [], (i) =>
    Effect.gen(function* () {
      const itemChannelId = i.scope === "channel" && channelId ? channelId : null;
      const candidateId = i.supersedesId?.trim() || undefined;
      const target = candidateId ? activeById.get(candidateId) : undefined;
      // Only honor supersedesId values that reference an active item in the same scope.
      const supersedesId =
        target && (target.channelId ?? null) === itemChannelId ? candidateId : undefined;
      return {
        kind: i.kind,
        topic: (i.topic ?? "other") as MemoryTopic,
        content: yield* scrub(i.content),
        keywords: i.keywords ? yield* scrub(i.keywords.trim()) : "",
        supersedesId,
        sourceSessionId: sessionId,
        channelId: itemChannelId,
      };
    }),
  );

  const res = yield* store.applyBatchWithEmbeddings({
    coreContent,
    channelId,
    channelContent,
    coreSource: `consolidate:${sessionId}`,
    addItems,
  });
  return { updated: true, addedFacts: res.addedIds.length };
});
