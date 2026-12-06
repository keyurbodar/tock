export interface GuardBudget {
  readonly maxConsecutiveIdentical: number;
  readonly maxSubrequestsPerSlice: number;
}

export const DEFAULT_GUARD_BUDGET: GuardBudget = {
  maxConsecutiveIdentical: 3,
  maxSubrequestsPerSlice: 35,
};

export const UPDATE_AFTER_MS = 60_000;
export const WRAP_UP_AFTER_MS = 3 * 60_000;
export const STOP_AFTER_MS = 5 * 60_000;
export const MAX_TOOL_RESULT_CHARS = 12_000;

export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "memory_search",
  "task_list",
  "file_read",
  "skill_read",
  "mcp_discover",
  "read_history",
  "html_preview",
]);

export type BudgetStopAction = { readonly kind: "stop"; readonly note: string };
export type BudgetNudgeAction =
  | { readonly kind: "update"; readonly note: string }
  | { readonly kind: "wrap_up"; readonly note: string };
export type BudgetAction = BudgetNudgeAction | BudgetStopAction;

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
  #given = new Set<BudgetAction["kind"]>();

  start(now = Date.now()): void {
    this.#startedAt = now;
    this.#lastUpdateAt = now;
    this.#given.clear();
  }

  spoke(now = Date.now()): void {
    this.#lastUpdateAt = now;
    this.#given.delete("update");
  }

  reset(): void {
    this.#startedAt = null;
    this.#lastUpdateAt = 0;
    this.#given.clear();
  }

  checkStop(now = Date.now()): BudgetStopAction | null {
    if (this.#startedAt === null) return null;
    const worked = now - this.#startedAt;
    if (worked >= STOP_AFTER_MS && !this.#given.has("stop")) {
      const minutes = Math.max(1, Math.round(worked / 60_000));
      this.#given.add("stop");
      return {
        kind: "stop",
        note: `turn_budget_stop: You have worked ${minutes} minutes on this turn. Stop calling tools and reply now with what you have so far, what blocked you, and the next step.`,
      };
    }
    return null;
  }

  checkNudge(now = Date.now()): BudgetNudgeAction | null {
    if (this.#startedAt === null) return null;
    const worked = now - this.#startedAt;
    if (worked >= WRAP_UP_AFTER_MS && !this.#given.has("wrap_up")) {
      const minutes = Math.max(1, Math.round(worked / 60_000));
      this.#given.add("wrap_up");
      return {
        kind: "wrap_up",
        note: `turn_budget_wrap_up: You have worked ${minutes} minutes. Do not start new explorations; finish with at most one or two calls and report back.`,
      };
    }
    if (now - this.#lastUpdateAt >= UPDATE_AFTER_MS && !this.#given.has("update")) {
      this.#given.add("update");
      return {
        kind: "update",
        note: "turn_budget_update: Over a minute has passed without a status update. Briefly tell the owner what you found so far and what you are trying next.",
      };
    }
    return null;
  }

  check(now = Date.now()): BudgetAction | null {
    return this.checkStop(now) ?? this.checkNudge(now);
  }
}

export class ExecutionGuards {
  private readonly budget: GuardBudget;
  private readonly lastCallBySession = new Map<string, { sig: string; count: number }>();
  private readonly turnBudgets = new Map<string, TurnBudget>();
  private sliceSubrequests = 0;

  constructor(budget: GuardBudget = DEFAULT_GUARD_BUDGET) {
    this.budget = budget;
  }

  resetSlice(): void {
    this.sliceSubrequests = 0;
  }

  recordSubrequest(n = 1): { allowed: boolean; used: number; limit: number } {
    this.sliceSubrequests += n;
    return {
      allowed: this.sliceSubrequests <= this.budget.maxSubrequestsPerSlice,
      used: this.sliceSubrequests,
      limit: this.budget.maxSubrequestsPerSlice,
    };
  }

  startTurn(sessionId: string, now = Date.now()): void {
    let tb = this.turnBudgets.get(sessionId);
    if (!tb) {
      tb = new TurnBudget();
      this.turnBudgets.set(sessionId, tb);
    }
    tb.start(now);
  }

  noteSpoke(sessionId: string, now = Date.now()): void {
    this.turnBudgets.get(sessionId)?.spoke(now);
  }

  checkTurnStop(sessionId: string, now = Date.now()): BudgetStopAction | null {
    return this.turnBudgets.get(sessionId)?.checkStop(now) ?? null;
  }

  checkTurnNudge(sessionId: string, now = Date.now()): BudgetNudgeAction | null {
    return this.turnBudgets.get(sessionId)?.checkNudge(now) ?? null;
  }

  checkTurnBudget(sessionId: string, now = Date.now()): BudgetAction | null {
    return this.turnBudgets.get(sessionId)?.check(now) ?? null;
  }

  checkLoop(
    sessionId: string,
    toolName: string,
    args: unknown,
  ): { blocked: boolean; count: number } {
    const sig = `${toolName}:${stableJson(args ?? null)}`;
    const prev = this.lastCallBySession.get(sessionId);
    const count = prev && prev.sig === sig ? prev.count + 1 : 1;
    this.lastCallBySession.set(sessionId, { sig, count });
    return { blocked: count > this.budget.maxConsecutiveIdentical, count };
  }

  clearSession(sessionId: string): void {
    this.lastCallBySession.delete(sessionId);
    this.turnBudgets.delete(sessionId);
  }
}
