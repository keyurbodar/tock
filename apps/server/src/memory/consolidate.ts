import { contentText, type Api, type Model, type Models } from "@earendil-works/pi-ai";
import { arr, compile, lit, obj, opt, str, union } from "@earendil-works/pi-schema";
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

export function recordConsolidationFailureRow(sql: SqlStorage, sessionId: string, error: string): void {
  sql.exec(
    `INSERT INTO tock_memory_failures (session_id, error, created_at) VALUES (?, ?, ?)`,
    sessionId,
    error.slice(0, 1000),
    Date.now(),
  );
  pruneByCutoff(sql, { table: "tock_memory_failures", orderColumn: "id", keep: MAX_CONSOLIDATION_FAILURES });
}

export function listConsolidationFailureRows(sql: SqlStorage, limit = 20): MemoryConsolidationFailure[] {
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

const TOPIC_LIST_TEXT = MEMORY_TOPICS.join("|");

export interface ConsolidationStoreLike {
  getCore(): { content: string; version: number; updatedAt: number };
  getChannelMemory(channelId: string): { content: string; version: number; updatedAt: number };
  search(query: string, limit?: number, channelId?: string | null): MemoryItem[];
  recent(limit?: number, channelId?: string | null): MemoryItem[];
  applyBatchWithEmbeddings(batch: MemoryBatchInput): Promise<{ addedIds: string[] }>;
}

/** Extracts the first balanced {...} JSON object (string/escape aware). */
export function extractBalancedJsonObject(raw: string): string | null {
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

function topActiveForConsolidation(
  store: ConsolidationStoreLike,
  transcriptText: string,
  channelId?: string | null,
): MemoryItem[] {
  const relevant = store.search(transcriptText.slice(-2000), 15, channelId);
  const recent = store.recent(15, channelId);
  const seen = new Map<string, MemoryItem>();
  for (const item of [...relevant, ...recent]) {
    if (!seen.has(item.id)) {
      seen.set(item.id, item);
      if (seen.size >= 15) break;
    }
  }
  return [...seen.values()];
}

export async function consolidateMemoryWithModel(
  store: ConsolidationStoreLike,
  models: Models,
  model: Model<Api>,
  sessionId: string,
  transcriptText: string,
  redact?: (text: string) => Promise<string>,
  channelId?: string | null,
): Promise<{ updated: boolean; addedFacts: number }> {
  const scrubbedTranscript = redact ? await redact(transcriptText) : transcriptText;
  const currentCore = store.getCore().content;
  const currentChannel = channelId ? store.getChannelMemory(channelId).content : "";
  const existingActive = topActiveForConsolidation(store, scrubbedTranscript, channelId);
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
    ...(channelId ? [`Current Channel Memory (${channelId}):\n${currentChannel || "(empty)"}`] : []),
    `Existing Active Memory (top 15):\n${activeFactsBlock}`,
    `Recent Transcript (session ${sessionId}):\n${scrubbedTranscript.slice(-8000)}`,
  ].join("\n\n");

  const msg = await models.completeSimple(
    model,
    { systemPrompt, messages: [{ role: "user", content: userPrompt, timestamp: Date.now() }] },
    { sessionId: `kiko-mem-${sessionId}` },
  );
  const raw = contentText(msg.content).trim();
  const jsonText = extractBalancedJsonObject(raw);
  if (!jsonText) {
    throw new Error("consolidation_no_json_object");
  }

  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(jsonText);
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

  const activeById = new Map(existingActive.map((item) => [item.id, item]));
  const addItems = await Promise.all(
    (parsed.addItems ?? []).map(async (i) => {
      const itemChannelId = i.scope === "channel" && channelId ? channelId : null;
      const candidateId = i.supersedesId?.trim() || undefined;
      const target = candidateId ? activeById.get(candidateId) : undefined;
      // Only honor supersedesId values that reference an active item in the same scope.
      const supersedesId =
        target && (target.channelId ?? null) === itemChannelId ? candidateId : undefined;
      return {
        kind: i.kind,
        topic: (i.topic ?? "other") as MemoryTopic,
        content: redact ? await redact(i.content) : i.content,
        keywords: i.keywords
          ? redact
            ? await redact(i.keywords.trim())
            : i.keywords.trim()
          : "",
        supersedesId,
        sourceSessionId: sessionId,
        channelId: itemChannelId,
      };
    }),
  );

  const res = await store.applyBatchWithEmbeddings({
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
