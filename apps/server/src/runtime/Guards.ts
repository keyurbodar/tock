import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

interface GuardBudget {
  readonly maxConsecutiveIdentical: number;
  readonly maxSubrequestsPerSlice: number;
}

const DEFAULT_GUARD_BUDGET: GuardBudget = {
  maxConsecutiveIdentical: 3,
  maxSubrequestsPerSlice: 35,
};

export const UPDATE_AFTER_MS = 60_000;
const MAX_TOOL_RESULT_CHARS = 12_000;

export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "memory_search",
  "task_list",
  "file_read",
  "skill_read",
  "mcp_discover",
  "read_history",
  "html_preview",
  "web_fetch",
]);

export type BudgetNudgeAction = { readonly kind: "update"; readonly note: string };

export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
}

export function clipToolResult(text: string, maxChars = MAX_TOOL_RESULT_CHARS): string {
  if (text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n...[truncated ${omitted} chars]`;
}

export class TurnBudget {
  #startedAt: number | null = null;
  #lastUpdateAt = 0;
  #nudged = false;

  start(now = Date.now()): void {
    this.#startedAt = now;
    this.#lastUpdateAt = now;
    this.#nudged = false;
  }

  spoke(now = Date.now()): void {
    this.#lastUpdateAt = now;
    this.#nudged = false;
  }

  reset(): void {
    this.#startedAt = null;
    this.#lastUpdateAt = 0;
    this.#nudged = false;
  }

  checkNudge(now = Date.now()): BudgetNudgeAction | null {
    if (this.#startedAt === null) return null;
    if (now - this.#lastUpdateAt >= UPDATE_AFTER_MS && !this.#nudged) {
      this.#nudged = true;
      return {
        kind: "update",
        note: "turn_budget_update: Over a minute has passed without a status update. Briefly tell the owner what you found so far and what you are trying next.",
      };
    }
    return null;
  }
}

/** The slice already made as many outbound subrequests as its budget allows. */
export class SubrequestBudgetError extends Schema.TaggedError<SubrequestBudgetError>()("SubrequestBudgetError", {
  limit: Schema.Number,
}) {
  override get message(): string {
    return `subrequest_budget_exceeded_${this.limit}`;
  }
}

const MAX_GUARD_TRACKED_SESSIONS = 1024;

/** Bounds a FIFO map (oldest inserted evicted first). */
const boundFifo = <K, V>(map: Map<K, V>): void => {
  while (map.size > MAX_GUARD_TRACKED_SESSIONS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
};

/** Per-DO execution guards: the subrequest budget of one alarm/request slice, turn nudges and the identical-call loop guard. */
export class Guards extends Context.Service<
  Guards,
  {
    readonly resetSlice: () => Effect.Effect<void>;
    readonly recordSubrequest: (
      n?: number,
    ) => Effect.Effect<{ allowed: boolean; used: number; limit: number }>;
    readonly startTurn: (sessionId: string, now?: number) => Effect.Effect<void>;
    readonly noteSpoke: (sessionId: string, now?: number) => Effect.Effect<void>;
    readonly checkTurnNudge: (
      sessionId: string,
      now?: number,
    ) => Effect.Effect<BudgetNudgeAction | null>;
    readonly checkLoop: (
      sessionId: string,
      toolName: string,
      args: unknown,
    ) => Effect.Effect<{ blocked: boolean; count: number }>;
  }
>()("@kiko/server/runtime/Guards") {}

export const layerWith = (budget: GuardBudget) =>
  Layer.sync(Guards, () => {
    const lastCallBySession = new Map<string, { sig: string; count: number }>();
    const turnBudgets = new Map<string, TurnBudget>();
    let sliceSubrequests = 0;
    const at = (now: number | undefined) =>
      now === undefined ? Clock.currentTimeMillis : Effect.succeed(now);

    return Guards.of({
      resetSlice: Effect.fn("Guards.resetSlice")(() =>
        Effect.sync(() => {
          sliceSubrequests = 0;
        }),
      ),
      recordSubrequest: Effect.fn("Guards.recordSubrequest")((n: number = 1) =>
        Effect.sync(() => {
          sliceSubrequests += n;
          return {
            allowed: sliceSubrequests <= budget.maxSubrequestsPerSlice,
            used: sliceSubrequests,
            limit: budget.maxSubrequestsPerSlice,
          };
        }),
      ),
      startTurn: Effect.fn("Guards.startTurn")(function* (sessionId: string, now?: number) {
        const time = yield* at(now);
        let tb = turnBudgets.get(sessionId);
        if (!tb) {
          tb = new TurnBudget();
          turnBudgets.set(sessionId, tb);
          boundFifo(turnBudgets);
        }
        tb.start(time);
      }),
      noteSpoke: Effect.fn("Guards.noteSpoke")(function* (sessionId: string, now?: number) {
        const time = yield* at(now);
        turnBudgets.get(sessionId)?.spoke(time);
      }),
      checkTurnNudge: Effect.fn("Guards.checkTurnNudge")(function* (
        sessionId: string,
        now?: number,
      ) {
        const time = yield* at(now);
        return turnBudgets.get(sessionId)?.checkNudge(time) ?? null;
      }),
      checkLoop: Effect.fn("Guards.checkLoop")(
        (sessionId: string, toolName: string, args: unknown) =>
          Effect.sync(() => {
            const sig = `${toolName}:${stableJson(args ?? null)}`;
            const prev = lastCallBySession.get(sessionId);
            const count = prev && prev.sig === sig ? prev.count + 1 : 1;
            // Refresh insertion order so eviction is FIFO by last activity.
            lastCallBySession.delete(sessionId);
            lastCallBySession.set(sessionId, { sig, count });
            boundFifo(lastCallBySession);
            return { blocked: count > budget.maxConsecutiveIdentical, count };
          }),
      ),
    });
  });

export const layer = layerWith(DEFAULT_GUARD_BUDGET);
