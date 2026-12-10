import {
  newAgentId,
  newChatId,
  type SubagentRecord,
  type SubagentStatus as ProtocolSubagentStatus,
  type ThreadSubagentBadge,
} from "@kiko/protocol";
import type { SettingsStore } from "../storage/settings.js";

const STALE_SLOT_MS = 15 * 60_000;
const PROGRESS_THROTTLE_MS = 400;
const BADGE_RECENCY_MS = 30 * 60_000;
const MAX_BADGES_PER_THREAD = 5;

export const AGENT_HUES = [
  "#A78BFA",
  "#F59E0B",
  "#F472B6",
  "#38BDF8",
  "#2DD4BF",
  "#A3E635",
  "#FB7185",
  "#818CF8",
] as const;

function agentHue(launchIndex: number): string {
  const idx = ((Math.trunc(launchIndex) % AGENT_HUES.length) + AGENT_HUES.length) % AGENT_HUES.length;
  return AGENT_HUES[idx]!;
}

export interface SubagentSlot {
  readonly taskId: string;
  readonly conversationId: string;
  readonly startedAt: number;
}

export type SubagentStatus = "started" | "completed" | "cancelled" | "failed";

export interface SubagentStatusEvent {
  readonly taskId: string;
  readonly conversationId: string;
  readonly status: SubagentStatus;
  readonly summary?: string;
}

export type SubagentStatusListener = (event: SubagentStatusEvent) => void;
export type SubagentUpdatedListener = (record: SubagentRecord) => void;

export interface SubagentAcquireInput {
  readonly taskId: string;
  readonly conversationId: string;
  readonly callId?: string;
  readonly parentThreadId?: string;
  readonly childThreadId?: string;
  readonly title?: string;
  readonly prompt?: string;
  readonly model?: string | null;
  readonly thinkingLevel?: string | null;
}

export interface SubagentRecordWithConversation extends SubagentRecord {
  readonly conversationId: string;
}

type SubagentRow = {
  task_id: string;
  conversation_id: string;
  started_at: number;
  parent_thread_id: string;
  child_thread_id: string;
  call_id: string;
  title: string;
  prompt: string;
  launch_index: number;
  hue: string;
  model: string | null;
  thinking_level: string | null;
  status: string;
  progress: string | null;
  result: string | null;
  ended_at: number | null;
  updated_at: number;
};

const SELECT_COLUMNS = `task_id, conversation_id, started_at, parent_thread_id, child_thread_id, call_id, title, prompt, launch_index, hue, model, thinking_level, status, progress, result, ended_at, updated_at`;

const VALID_STATUSES = new Set<string>(["queued", "running", "completed", "failed", "cancelled"]);

function toProtocolStatus(raw: string): ProtocolSubagentStatus {
  return VALID_STATUSES.has(raw) ? (raw as ProtocolSubagentStatus) : "running";
}

function rowToRecord(row: SubagentRow): SubagentRecord {
  return {
    taskId: String(row.task_id),
    callId: String(row.call_id ?? ""),
    parentThreadId: String(row.parent_thread_id ?? ""),
    childThreadId: String(row.child_thread_id ?? ""),
    title: String(row.title ?? ""),
    prompt: String(row.prompt ?? ""),
    launchIndex: Number(row.launch_index ?? 0),
    hue: String(row.hue || AGENT_HUES[0]),
    model: row.model === null || row.model === undefined ? null : String(row.model),
    thinkingLevel:
      row.thinking_level === null || row.thinking_level === undefined
        ? null
        : String(row.thinking_level),
    status: toProtocolStatus(String(row.status ?? "running")),
    progress: row.progress === null || row.progress === undefined ? null : String(row.progress),
    result: row.result === null || row.result === undefined ? null : String(row.result),
    startedAt: Number(row.started_at),
    endedAt: row.ended_at === null || row.ended_at === undefined ? null : Number(row.ended_at),
    updatedAt: Number(row.updated_at || row.started_at),
  };
}

function rowToRecordWithConversation(row: SubagentRow): SubagentRecordWithConversation {
  return {
    ...rowToRecord(row),
    conversationId: String(row.conversation_id),
  };
}

export class SubagentPool {
  private readonly sql: SqlStorage;
  private readonly settings: SettingsStore;
  private readonly onStatus?: SubagentStatusListener;
  private readonly onUpdated?: SubagentUpdatedListener;
  private readonly waiters: Array<() => void> = [];
  private readonly lastProgressAt = new Map<string, { at: number; kind: string }>();

  constructor(
    sql: SqlStorage,
    settings: SettingsStore,
    onStatus?: SubagentStatusListener,
    onUpdated?: SubagentUpdatedListener,
  ) {
    this.sql = sql;
    this.settings = settings;
    this.onStatus = onStatus;
    this.onUpdated = onUpdated;
  }

  emitStatus(event: SubagentStatusEvent): void {
    this.onStatus?.(event);
  }

  get limit(): number {
    return this.settings.get().maxSubagents;
  }

  private pruneStale(): void {
    const now = Date.now();
    const cutoff = now - STALE_SLOT_MS;
    this.sql.exec(
      `UPDATE tock_subagents
       SET status = 'failed', ended_at = ?, updated_at = ?
       WHERE status = 'running' AND started_at < ?`,
      now,
      now,
      cutoff,
    );
  }

  private countActive(): number {
    const row = this.sql
      .exec<{ c: number }>(`SELECT COUNT(*) AS c FROM tock_subagents WHERE status IN ('queued', 'running')`)
      .one();
    return Number(row.c ?? 0);
  }

  get runningCount(): number {
    this.pruneStale();
    return this.countActive();
  }

  get queuedCount(): number {
    return this.waiters.length;
  }

  listActive(): SubagentSlot[] {
    this.pruneStale();
    return this.sql
      .exec<{ task_id: string; conversation_id: string; started_at: number }>(
        `SELECT task_id, conversation_id, started_at
         FROM tock_subagents
         WHERE status IN ('queued', 'running')
         ORDER BY started_at ASC`,
      )
      .toArray()
      .map((r) => ({
        taskId: String(r.task_id),
        conversationId: String(r.conversation_id),
        startedAt: Number(r.started_at),
      }));
  }

  listByParent(parentThreadId: string): SubagentRecord[] {
    this.pruneStale();
    return this.sql
      .exec<SubagentRow>(
        `SELECT ${SELECT_COLUMNS}
         FROM tock_subagents
         WHERE parent_thread_id = ?
         ORDER BY launch_index ASC, started_at ASC`,
        parentThreadId,
      )
      .toArray()
      .map(rowToRecord);
  }

  listActiveByParent(parentThreadId: string): SubagentRecordWithConversation[] {
    this.pruneStale();
    return this.sql
      .exec<SubagentRow>(
        `SELECT ${SELECT_COLUMNS}
         FROM tock_subagents
         WHERE parent_thread_id = ? AND status IN ('queued', 'running')
         ORDER BY launch_index ASC, started_at ASC`,
        parentThreadId,
      )
      .toArray()
      .map(rowToRecordWithConversation);
  }

  getByTaskId(taskId: string): SubagentRecordWithConversation | undefined {
    this.pruneStale();
    const row = this.sql
      .exec<SubagentRow>(`SELECT ${SELECT_COLUMNS} FROM tock_subagents WHERE task_id = ? LIMIT 1`, taskId)
      .toArray()[0];
    return row ? rowToRecordWithConversation(row) : undefined;
  }

  getByChildThreadId(childThreadId: string): SubagentRecordWithConversation | undefined {
    this.pruneStale();
    const row = this.sql
      .exec<SubagentRow>(
        `SELECT ${SELECT_COLUMNS} FROM tock_subagents WHERE child_thread_id = ? LIMIT 1`,
        childThreadId,
      )
      .toArray()[0];
    return row ? rowToRecordWithConversation(row) : undefined;
  }

  getByConversationId(conversationId: string): SubagentRecordWithConversation | undefined {
    const row = this.sql
      .exec<SubagentRow>(
        `SELECT ${SELECT_COLUMNS} FROM tock_subagents WHERE conversation_id = ? LIMIT 1`,
        conversationId,
      )
      .toArray()[0];
    return row ? rowToRecordWithConversation(row) : undefined;
  }

  getSlot(taskId: string): SubagentSlot | undefined {
    this.pruneStale();
    const row = this.sql
      .exec<{ task_id: string; conversation_id: string; started_at: number }>(
        `SELECT task_id, conversation_id, started_at
         FROM tock_subagents
         WHERE task_id = ? AND status IN ('queued', 'running')
         LIMIT 1`,
        taskId,
      )
      .toArray()[0];
    if (!row) return undefined;
    return {
      taskId: String(row.task_id),
      conversationId: String(row.conversation_id),
      startedAt: Number(row.started_at),
    };
  }

  isSubagentConversation(conversationId: string): boolean {
    const row = this.sql
      .exec<{ task_id: string }>(
        `SELECT task_id FROM tock_subagents WHERE conversation_id = ? LIMIT 1`,
        conversationId,
      )
      .toArray()[0];
    return Boolean(row);
  }

  listBadgesByParent(
    recencyWindowMs = BADGE_RECENCY_MS,
    now = Date.now(),
  ): Map<string, ThreadSubagentBadge[]> {
    this.pruneStale();
    const cutoff = now - recencyWindowMs;
    const rows = this.sql
      .exec<{
        task_id: string;
        parent_thread_id: string;
        child_thread_id: string;
        title: string;
        launch_index: number;
        hue: string;
        status: string;
      }>(
        `SELECT task_id, parent_thread_id, child_thread_id, title, launch_index, hue, status
         FROM tock_subagents
         WHERE parent_thread_id != ''
           AND (status IN ('queued', 'running') OR ended_at > ?)
         ORDER BY launch_index ASC`,
        cutoff,
      )
      .toArray();
    const grouped = new Map<string, ThreadSubagentBadge[]>();
    for (const r of rows) {
      const parentId = String(r.parent_thread_id);
      let list = grouped.get(parentId);
      if (!list) {
        list = [];
        grouped.set(parentId, list);
      }
      list.push({
        taskId: String(r.task_id),
        childThreadId: String(r.child_thread_id),
        title: String(r.title),
        launchIndex: Number(r.launch_index),
        hue: String(r.hue || AGENT_HUES[0]),
        status: toProtocolStatus(String(r.status)),
      });
    }
    for (const [parentId, list] of grouped) {
      list.sort((a, b) => {
        const aActive = a.status === "queued" || a.status === "running" ? 0 : 1;
        const bActive = b.status === "queued" || b.status === "running" ? 0 : 1;
        if (aActive !== bActive) return aActive - bActive;
        return a.launchIndex - b.launchIndex;
      });
      if (list.length > MAX_BADGES_PER_THREAD) {
        grouped.set(parentId, list.slice(0, MAX_BADGES_PER_THREAD));
      }
    }
    return grouped;
  }

  async acquire(input: SubagentAcquireInput, signal?: AbortSignal): Promise<SubagentRecord>;
  async acquire(taskId: string, conversationId: string, signal?: AbortSignal): Promise<SubagentRecord>;
  async acquire(
    inputOrTaskId: SubagentAcquireInput | string,
    convOrSignal?: string | AbortSignal,
    maybeSignal?: AbortSignal,
  ): Promise<SubagentRecord> {
    const input: SubagentAcquireInput =
      typeof inputOrTaskId === "string"
        ? { taskId: inputOrTaskId, conversationId: String(convOrSignal ?? "") }
        : inputOrTaskId;
    const signal: AbortSignal | undefined =
      typeof inputOrTaskId === "string" ? maybeSignal : (convOrSignal as AbortSignal | undefined);

    // Preserve caller-supplied (incl. legacy) IDs verbatim; mint canonical prefixed
    // ULIDs only when the caller supplied no usable subagent ID.
    const taskId =
      typeof input.taskId === "string" && input.taskId.trim() ? input.taskId : newAgentId();

    this.pruneStale();
    const existing = this.sql
      .exec<SubagentRow>(`SELECT ${SELECT_COLUMNS} FROM tock_subagents WHERE task_id = ? LIMIT 1`, taskId)
      .toArray()[0];
    if (existing && (existing.status === "queued" || existing.status === "running")) {
      return rowToRecord(existing);
    }

    let running = this.countActive();
    while (running >= this.limit) {
      if (signal?.aborted) {
        throw new Error("subagent_acquire_aborted");
      }
      await new Promise<void>((resolve, reject) => {
        const onRelease = () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        };
        const onAbort = () => {
          const idx = this.waiters.indexOf(onRelease);
          if (idx >= 0) this.waiters.splice(idx, 1);
          reject(new Error("subagent_acquire_aborted"));
        };
        this.waiters.push(onRelease);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
      running = this.runningCount;
    }

    const parentThreadId = input.parentThreadId ?? "";
    const launchIndex = parentThreadId
      ? Number(
          this.sql
            .exec<{ next_idx: number }>(
              `SELECT COALESCE(MAX(launch_index) + 1, 0) AS next_idx
               FROM tock_subagents
               WHERE parent_thread_id = ?`,
              parentThreadId,
            )
            .one().next_idx ?? 0,
        )
      : 0;
    const hue = agentHue(launchIndex);
    const now = Date.now();
    const childThreadId =
      typeof input.childThreadId === "string" && input.childThreadId.trim()
        ? input.childThreadId
        : newChatId();
    const callId = input.callId ?? "";
    const title = input.title ?? "";
    const prompt = input.prompt ?? "";
    const model = input.model ?? null;
    const thinkingLevel = input.thinkingLevel ?? null;

    this.sql.exec(
      `INSERT OR REPLACE INTO tock_subagents (
         task_id, conversation_id, started_at, parent_thread_id, child_thread_id,
         call_id, title, prompt, launch_index, hue, model, thinking_level,
         status, progress, result, ended_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', NULL, NULL, NULL, ?)`,
      taskId,
      input.conversationId,
      now,
      parentThreadId,
      childThreadId,
      callId,
      title,
      prompt,
      launchIndex,
      hue,
      model,
      thinkingLevel,
      now,
    );

    const record: SubagentRecord = {
      taskId,
      callId,
      parentThreadId,
      childThreadId,
      title,
      prompt,
      launchIndex,
      hue,
      model,
      thinkingLevel,
      status: "running",
      progress: null,
      result: null,
      startedAt: now,
      endedAt: null,
      updatedAt: now,
    };

    this.emitStatus({
      taskId,
      conversationId: input.conversationId,
      status: "started",
    });
    this.onUpdated?.(record);
    return record;
  }

  updateProgress(
    taskId: string,
    progress: string | null,
    kind = "text",
    now = Date.now(),
  ): SubagentRecord | undefined {
    const existing = this.sql
      .exec<SubagentRow>(
        `SELECT ${SELECT_COLUMNS}
         FROM tock_subagents
         WHERE task_id = ? AND status IN ('queued', 'running')
         LIMIT 1`,
        taskId,
      )
      .toArray()[0];
    if (!existing) return undefined;
    const nextProgress = progress?.trim() || null;
    if (existing.progress === nextProgress) return undefined;

    const prev = this.lastProgressAt.get(taskId);
    if (prev && prev.kind === kind && now - prev.at < PROGRESS_THROTTLE_MS) {
      return undefined;
    }
    this.lastProgressAt.set(taskId, { at: now, kind });

    this.sql.exec(
      `UPDATE tock_subagents SET progress = ?, updated_at = ? WHERE task_id = ?`,
      nextProgress,
      now,
      taskId,
    );
    const updated: SubagentRecord = {
      ...rowToRecord(existing),
      progress: nextProgress,
      updatedAt: now,
    };
    this.onUpdated?.(updated);
    return updated;
  }

  release(
    taskId: string,
    outcome?: { readonly status?: Exclude<SubagentStatus, "started">; readonly summary?: string },
  ): void {
    const existing = this.sql
      .exec<SubagentRow>(
        `SELECT ${SELECT_COLUMNS}
         FROM tock_subagents
         WHERE task_id = ? AND status IN ('queued', 'running')
         LIMIT 1`,
        taskId,
      )
      .toArray()[0];
    if (!existing) return;
    const now = Date.now();
    const status = outcome?.status ?? "completed";
    const result = outcome?.summary ?? null;
    this.sql.exec(
      `UPDATE tock_subagents
       SET status = ?, result = ?, ended_at = ?, updated_at = ?
       WHERE task_id = ?`,
      status,
      result,
      now,
      now,
      taskId,
    );
    this.lastProgressAt.delete(taskId);

    this.emitStatus({
      taskId,
      conversationId: String(existing.conversation_id),
      status,
      ...(outcome?.summary !== undefined ? { summary: outcome.summary } : {}),
    });
    const updated: SubagentRecord = {
      ...rowToRecord(existing),
      status,
      result,
      endedAt: now,
      updatedAt: now,
    };
    this.onUpdated?.(updated);

    if (this.waiters.length === 0) return;
    let available = this.limit - this.runningCount;
    while (available > 0 && this.waiters.length > 0) {
      available -= 1;
      const next = this.waiters.shift();
      next?.();
    }
  }
}

