import { COLUMNS } from "./thread-row.js";

/** A soft-deleted thread still owns its session. Never recreate it during recovery. */
export const MISSING_THREADS = `SELECT ids.value AS session FROM json_each(?) AS ids
  WHERE NOT EXISTS (SELECT 1 FROM tock_threads WHERE session = ids.value)
    AND NOT EXISTS (SELECT 1 FROM tock_subagents WHERE conversation_id = ids.value)`;

export const SESSION_BATCH = 512;

/** Keep ties together so the next page can start strictly before the cutoff. */
export const SETTLED_CUT = `WITH newest AS (
    SELECT COALESCE(settled_at, 0) AS t FROM tock_threads
    WHERE deleted = 0 AND thread_kind = 'channel' AND archived = 1 AND id != ?1
    ORDER BY t DESC LIMIT ?2
  ), boundary AS (SELECT MIN(t) AS cutoff FROM newest)
  SELECT cutoff, (SELECT COUNT(*) FROM tock_threads
    WHERE deleted = 0 AND thread_kind = 'channel' AND archived = 1 AND id != ?1
      AND COALESCE(settled_at, 0) < cutoff) AS older
  FROM boundary`;

export const LIST_THREADS = `SELECT ${COLUMNS} FROM tock_threads
  WHERE deleted = 0 AND thread_kind = 'channel' AND id != ?1
    AND (?2 IS NULL OR archived != 1 OR COALESCE(settled_at, 0) >= ?2)`;
