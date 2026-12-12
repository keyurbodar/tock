import { pruneByCutoff } from "../lib/sql.js";
import {
  ROUTINE_OVERLAP_TIMEOUT_MS,
  type RoutineRunOutcome,
  type RoutineRunRecord,
  type RoutineRunStats,
  type RoutineRunStatus,
} from "./routine-records.js";

/** SQL over `tock_routine_runs`, the ledger of routine runs. Every read first expires runs stuck in `running`. */

const asRunStatus = (value: unknown): RoutineRunStatus | null =>
  value === "running" || value === "done" || value === "skipped" || value === "failed" ? value : null;

const RUN_COLUMNS = "id, routine_id, status, started_at, ended_at, changed, woke_model, error, summary, session_id, operation_id";

function mapRunRow(r: Record<string, SqlStorageValue>): RoutineRunRecord {
  return {
    id: String(r.id),
    routineId: String(r.routine_id),
    status: asRunStatus(r.status) ?? "running",
    startedAt: Number(r.started_at),
    endedAt: r.ended_at === null ? null : Number(r.ended_at),
    changed: Number(r.changed) === 1,
    wokeModel: Number(r.woke_model) === 1,
    error: r.error === null ? null : String(r.error),
    summary: r.summary === null ? null : String(r.summary),
    sessionId: r.session_id ? String(r.session_id) : null,
    operationId: r.operation_id ? String(r.operation_id) : null,
  };
}

function expireStaleRuns(sql: SqlStorage, now: number): void {
  sql.exec(
    `UPDATE tock_routine_runs
     SET status = 'failed', ended_at = ?, error = COALESCE(error, 'stale_running_expired')
     WHERE status = 'running' AND started_at <= ?`,
    now,
    now - ROUTINE_OVERLAP_TIMEOUT_MS,
  );
}

/**
 * Run count, last status and error, and whether a run is active (started after `activeAt` minus the overlap
 * timeout), per routine in one query.
 */
export function loadRunStats(
  sql: SqlStorage,
  now: number,
  activeAt: number,
  routineId?: string,
): Map<string, RoutineRunStats> {
  expireStaleRuns(sql, now);
  const cutoff = activeAt - ROUTINE_OVERLAP_TIMEOUT_MS;
  const select = `SELECT
       r.routine_id AS routine_id,
       COUNT(*) AS run_count,
       MAX(CASE WHEN r.status = 'running' AND r.started_at > ? THEN 1 ELSE 0 END) AS has_active_run,
       (SELECT r2.status FROM tock_routine_runs r2 WHERE r2.routine_id = r.routine_id ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1) AS last_status,
       (SELECT r2.error FROM tock_routine_runs r2 WHERE r2.routine_id = r.routine_id ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1) AS last_error
     FROM tock_routine_runs r`;
  const rows = (
    routineId
      ? sql.exec(`${select} WHERE r.routine_id = ? GROUP BY r.routine_id`, cutoff, routineId)
      : sql.exec(`${select} GROUP BY r.routine_id`, cutoff)
  ).toArray();
  const out = new Map<string, RoutineRunStats>();
  for (const row of rows) {
    out.set(String(row.routine_id), {
      runCount: Number(row.run_count ?? 0),
      lastRunStatus: asRunStatus(row.last_status),
      lastRunError: row.last_error === null || row.last_error === undefined ? null : String(row.last_error),
      hasActiveRun: Number(row.has_active_run ?? 0) === 1,
    });
  }
  return out;
}

export function hasActiveRun(sql: SqlStorage, routineId: string, now: number): boolean {
  expireStaleRuns(sql, now);
  const row = sql
    .exec<{ id: string }>(
      `SELECT id FROM tock_routine_runs WHERE routine_id = ? AND status = 'running' AND started_at > ? LIMIT 1`,
      routineId,
      now - ROUTINE_OVERLAP_TIMEOUT_MS,
    )
    .toArray()[0];
  return Boolean(row);
}

export function getActiveRun(
  sql: SqlStorage,
  routineId: string,
  runId: string | undefined,
  now: number,
): RoutineRunRecord | null {
  expireStaleRuns(sql, now);
  const row = runId
    ? sql
        .exec(
          `SELECT ${RUN_COLUMNS} FROM tock_routine_runs WHERE routine_id = ? AND id = ? AND status = 'running' LIMIT 1`,
          routineId,
          runId,
        )
        .toArray()[0]
    : sql
        .exec(
          `SELECT ${RUN_COLUMNS} FROM tock_routine_runs WHERE routine_id = ? AND status = 'running' ORDER BY started_at DESC, rowid DESC LIMIT 1`,
          routineId,
        )
        .toArray()[0];
  return row ? mapRunRow(row) : null;
}

export function insertRun(sql: SqlStorage, id: string, routineId: string, now: number, prune: boolean): void {
  expireStaleRuns(sql, now);
  sql.exec(
    `INSERT INTO tock_routine_runs (id, routine_id, status, started_at, ended_at, changed, woke_model, error, summary)
     VALUES (?, ?, 'running', ?, NULL, 0, 0, NULL, NULL)`,
    id,
    routineId,
    now,
  );
  if (prune) {
    pruneByCutoff(sql, {
      table: "tock_routine_runs",
      orderColumn: "started_at",
      keep: 40,
      where: "routine_id = ?",
      params: [routineId],
    });
  }
}

export function attachOperation(sql: SqlStorage, runId: string, sessionId: string, operationId: string): void {
  sql.exec(
    `UPDATE tock_routine_runs
     SET session_id = ?, operation_id = ?, changed = 1, woke_model = 1
     WHERE id = ? AND status = 'running'`,
    sessionId,
    operationId,
    runId,
  );
}

export function finishRun(sql: SqlStorage, runId: string, outcome: RoutineRunOutcome, now: number): void {
  sql.exec(
    `UPDATE tock_routine_runs
     SET status = ?, ended_at = ?, changed = ?, woke_model = ?, error = ?, summary = ?
     WHERE id = ? AND status = 'running'`,
    outcome.status,
    now,
    outcome.changed ? 1 : 0,
    outcome.wokeModel ? 1 : 0,
    outcome.error ? outcome.error.slice(0, 500) : null,
    outcome.summary ? outcome.summary.slice(0, 500) : null,
    runId,
  );
}

/**
 * Settles the running run a turn belongs to: by operation id when there is one (a miss settles nothing, so another
 * routine's run on the same session is never touched), else the session's latest running run.
 */
export function settleRun(
  sql: SqlStorage,
  operationId: string | null | undefined,
  sessionId: string,
  outcome: { status: "done" | "failed"; error?: string | null; summary?: string | null },
  now: number,
): RoutineRunRecord | null {
  expireStaleRuns(sql, now);
  const row = operationId
    ? sql
        .exec<{ id: string }>(
          `SELECT id FROM tock_routine_runs WHERE operation_id = ? AND status = 'running' ORDER BY started_at DESC LIMIT 1`,
          operationId,
        )
        .toArray()[0]
    : sql
        .exec<{ id: string }>(
          `SELECT id FROM tock_routine_runs WHERE session_id = ? AND status = 'running' ORDER BY started_at DESC LIMIT 1`,
          sessionId,
        )
        .toArray()[0];
  if (!row) return null;
  finishRun(
    sql,
    row.id,
    { status: outcome.status, changed: true, wokeModel: true, error: outcome.error ?? null, summary: outcome.summary ?? null },
    now,
  );
  const updated = sql.exec(`SELECT ${RUN_COLUMNS} FROM tock_routine_runs WHERE id = ?`, row.id).toArray()[0];
  return updated ? mapRunRow(updated) : null;
}

export function listRuns(sql: SqlStorage, routineId: string | undefined, limit: number, now: number): RoutineRunRecord[] {
  expireStaleRuns(sql, now);
  const rows = routineId
    ? sql
        .exec(`SELECT ${RUN_COLUMNS} FROM tock_routine_runs WHERE routine_id = ? ORDER BY started_at DESC LIMIT ?`, routineId, limit)
        .toArray()
    : sql.exec(`SELECT ${RUN_COLUMNS} FROM tock_routine_runs ORDER BY started_at DESC LIMIT ?`, limit).toArray();
  return rows.map(mapRunRow);
}
