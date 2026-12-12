/** Local SQLite microbenchmark of the two sidebar read paths changed since be5c6e73. No network or user data. */
import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import {
  LIST_THREADS,
  MISSING_THREADS,
  SESSION_BATCH,
  SETTLED_CUT,
} from "../apps/server/src/channels/sidebar-sql";
import { COLUMNS } from "../apps/server/src/channels/thread-row";

const schema = await Bun.file(
  new URL("../apps/server/src/storage/Schema.ts", import.meta.url),
).text();
const table = schema.match(/CREATE TABLE IF NOT EXISTS tock_threads \([\s\S]*?\) STRICT/)?.[0];
assert(table);
const db = new Database(":memory:");
db.exec(table);
db.exec(`
  CREATE TABLE tock_meta(key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE tock_subagents(task_id TEXT, conversation_id TEXT);
  CREATE INDEX idx_subagents_conv ON tock_subagents(conversation_id);
`);
const archived = process.argv.includes("--active") ? 0 : 1;
console.log(archived ? "All archived" : "All active");
const insert = db.query(
  "INSERT INTO tock_threads(id, session, created_at, archived, settled_at, preview) VALUES (?, ?, 1, ?, ?, ?)",
);
const heartbeat = db.query("SELECT value FROM tock_meta WHERE key = ?");
const child = db.query("SELECT task_id FROM tock_subagents WHERE conversation_id = ? LIMIT 1");
const bound = db.query("SELECT id FROM tock_threads WHERE session = ? AND deleted = 0");
const times = db.query<{ t: number }, []>(
  "SELECT settled_at AS t FROM tock_threads WHERE deleted = 0 AND thread_kind = 'channel' AND archived = 1 AND id != 'main' ORDER BY COALESCE(settled_at, 0) DESC",
);
const all = db.query<{ id: string; settled_at: number | null }, []>(
  `SELECT ${COLUMNS} FROM tock_threads WHERE deleted = 0 AND thread_kind = 'channel' AND id != 'main'`,
);
const missing = db.query(MISSING_THREADS);
const cut = db.query<{ cutoff: number | null; older: number }, [string, number]>(SETTLED_CUT);
const list = db.query<{ id: string }, [string, number | null]>(LIST_THREADS);

if (process.argv.includes("--explain")) {
  for (const sql of [MISSING_THREADS, SETTLED_CUT, LIST_THREADS]) {
    const plan = db.query("EXPLAIN QUERY PLAN " + sql);
    console.log(plan.all(...(sql === MISSING_THREADS ? ["[]"] : ["main", 25])));
  }
}

for (const n of [100, 1000, 10000]) {
  db.exec("DELETE FROM tock_threads");
  const ids = Array.from({ length: n }, (_, i) => `session-${i}`);
  db.transaction(() =>
    ids.forEach((id, i) =>
      insert.run(String(i), id, archived, archived ? i : null, "x".repeat(128)),
    ),
  )();
  const before = (warm: boolean) => {
    for (const id of ids) {
      heartbeat.get("heartbeat_session_id");
      child.get(id);
      if (!warm) bound.get(id);
    }
    const dates = times.all();
    const cutoff = dates[24]?.t ?? 0;
    return {
      older: dates.filter(({ t }) => t < cutoff).length,
      ids: all
        .all()
        .filter((r) => (r.settled_at ?? 0) >= cutoff)
        .map((r) => r.id),
    };
  };
  const after = () => {
    heartbeat.get("heartbeat_session_id");
    for (let i = 0; i < n; i += SESSION_BATCH) {
      assert.equal(missing.all(JSON.stringify(ids.slice(i, i + SESSION_BATCH))).length, 0);
    }
    const { older, cutoff } = cut.get("main", 25)!;
    return { older, ids: list.all("main", cutoff).map((r) => r.id) };
  };
  assert.deepEqual(before(false), after());
  const elapsed = (run: () => unknown) => {
    const start = performance.now();
    run();
    return performance.now() - start;
  };
  const cold: number[] = [],
    warm: number[] = [],
    batch: number[] = [];
  const cases = [
    () => cold.push(elapsed(() => before(false))),
    () => warm.push(elapsed(() => before(true))),
    () => batch.push(elapsed(after)),
  ];
  for (let i = 0; i < 15; i++) {
    for (const run of cases) run();
    cases.push(cases.shift()!);
  }
  const median = (samples: number[]) => samples.sort((x, y) => x - y)[7]!;
  console.log(
    `${n} sessions, median ms: cold ${median(cold).toFixed(3)}, warm ${median(warm).toFixed(3)}, batched ${median(batch).toFixed(3)}`,
  );
}
db.close();
