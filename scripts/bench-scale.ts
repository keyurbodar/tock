/** Run with bun run bench:scale. Isolated synthetic fixtures, no deployed data or DDL. */
import { Database } from "bun:sqlite";
import { grepRows } from "../apps/server/src/files/workspace-text";
import assert from "node:assert/strict";
import { COLUMNS } from "../apps/server/src/channels/thread-row";
import { publicEntries, publicWindow, publicEntryById } from "../apps/server/src/do/stream-diff";
import { encodeChunk } from "../apps/server/src/do/ws-codec";
import { entryWindow } from "../packages/protocol/src/window";

const ddl = (
  await Promise.all(
    ["Schema", "conversation-schema"].map((file) =>
      Bun.file(new URL(`../apps/server/src/storage/${file}.ts`, import.meta.url)).text(),
    ),
  )
).flatMap((s) => s.split("`"));
const db = new Database(":memory:");
function schema(...names: string[]) {
  for (const name of names) {
    const statement = ddl.find((s) => s.startsWith("CREATE ") && s.split(/\s+/).includes(name));
    assert(statement, name);
    db.exec(statement);
  }
}
const series = (first: number, last: number) =>
  `WITH RECURSIVE n(i) AS (VALUES(${first}) UNION ALL SELECT i+1 FROM n WHERE i<${last}) `;
const time = (work: () => void) => {
  const start = performance.now();
  work();
  return performance.now() - start;
};
function median(work: () => void, batch = 1, reset?: () => void) {
  const samples = [];
  for (let i = 0; i < 10; i++) {
    if (reset) db.exec("SAVEPOINT sample");
    const ms =
      time(() => {
        for (let j = 0; j < batch; j++) work();
      }) / batch;
    if (reset) {
      reset();
      db.exec("ROLLBACK TO sample; RELEASE sample");
    }
    if (i > 0) samples.push(ms);
  }
  return samples.sort((a, b) => a - b)[4]!;
}
function compare(label: string, before: number, after: number, unit = "ms") {
  console.log(
    label,
    before.toFixed(6),
    "->",
    after.toFixed(6),
    unit,
    (before / after).toFixed(2) + "x",
  );
}
const size = () =>
  Number(
    db
      .query<{ bytes: number }, []>(
        "SELECT (page_count - freelist_count) * page_size AS bytes FROM pragma_page_count, pragma_page_size, pragma_freelist_count",
      )
      .get()!.bytes,
  );
type Probe = [string, string, (string | number)[], number, number?];
function indexTrial(seed: string, index: string, probes: Probe[]) {
  db.exec(series(1, 100000) + seed);
  const append = () => db.exec(series(100001, 110000) + seed);
  const measure = (indexed: boolean) =>
    probes.map(([, query, args, repeats, baselineRepeats = 1]) => {
      const stmt = db.prepare(query);
      const rows = stmt.all(...args);
      if (process.argv.includes("--explain"))
        console.log(db.prepare("EXPLAIN QUERY PLAN " + query).all(...args));
      const ms = median(() => stmt.all(...args), indexed ? repeats : baselineRepeats);
      stmt.finalize();
      return { rows, ms };
    });
  const before = measure(false);
  const writes = median(append, 1, () => {});
  const start = size();
  const build = time(() => db.exec(index));
  console.log(index, "build ms", build.toFixed(2), "extra bytes", size() - start);
  const after = measure(true);
  probes.forEach(([label], i) => {
    assert.deepStrictEqual(before[i]!.rows, after[i]!.rows);
    compare(label, before[i]!.ms, after[i]!.ms);
  });
  compare(
    "append 10k",
    writes,
    median(append, 1, () => {}),
  );
}
console.log("Bun", Bun.version, db.query("SELECT sqlite_version() AS sqlite").get());
schema("pi_entries", "idx_pi_entries_head");
const entry = "SELECT commit_seq, record FROM pi_entries WHERE id = ? LIMIT 1";
indexTrial(
  "INSERT INTO pi_entries SELECT (i-1)%1000+1, i, i, NULL, zeroblob(512) FROM n",
  "CREATE INDEX idx_pi_entries_id ON pi_entries(id)",
  [
    ["entry 50500", entry, [50500], 1000],
    ["entry miss", entry, [-1], 1000],
    ["conflict miss", "SELECT id FROM pi_entries WHERE id = ? LIMIT 1", [110001], 1000],
    [
      "scoped control",
      "SELECT commit_seq, record FROM pi_entries WHERE conversation_id = ? AND id = ?",
      [500, 50500],
      1000,
      1000,
    ],
  ],
);
schema("tock_files", "idx_files_created");
const files =
  "SELECT id, name, mime, size, storage_kind, session_id, created_at FROM tock_files WHERE session_id = ? ORDER BY created_at DESC LIMIT 50";
indexTrial(
  `INSERT INTO tock_files(id,name,mime,size,storage_kind,session_id,created_at)
  SELECT 'file-'||i,'report.pdf','application/pdf',2048,'r2',CASE WHEN i%2=0 THEN 'busy' ELSE 's-'||i END,i FROM n`,
  "CREATE INDEX idx_files_session_created ON tock_files(session_id, created_at DESC)",
  [
    ["files sparse", files, ["s-1"], 1000],
    ["files empty", files, ["none"], 1000],
    ["files busy", files, ["busy"], 50, 50],
  ],
);
schema("tock_threads", "idx_threads_parent");
const threads = `INSERT INTO tock_threads(id,session,created_at,settled_at,archived,email_alias)
  SELECT 't-'||i,'s-'||i,i,i,1,CASE WHEN i%100=0 THEN 'alias-'||i END FROM n`;
const alias = "SELECT id, session FROM tock_threads WHERE deleted = 0 AND email_alias = ? LIMIT 1";
indexTrial(
  threads,
  "CREATE INDEX idx_alias ON tock_threads(email_alias) WHERE deleted = 0 AND email_alias IS NOT NULL",
  [
    ["email hit", alias, ["alias-50000"], 1000],
    ["email miss", alias, ["missing"], 1000],
  ],
);
db.exec("DELETE FROM tock_threads");
indexTrial(
  threads,
  `CREATE INDEX idx_archive ON tock_threads(COALESCE(settled_at, 0) DESC, id ASC)
  WHERE deleted = 0 AND thread_kind = 'channel' AND archived = 1`,
  [
    [
      "archive page",
      `SELECT ${COLUMNS} FROM tock_threads WHERE deleted = 0 AND thread_kind = 'channel' AND archived = 1 AND id != ?
    AND COALESCE(settled_at, 0) < ? ORDER BY COALESCE(settled_at, 0) DESC, id ASC LIMIT ?`,
      ["main", 50001, 25],
      20,
    ],
  ],
);

schema(
  "tock_memory_items",
  "tock_memory_fts",
  "idx_memory_items_active",
  "idx_memory_items_channel",
  "idx_memory_items_topic",
);
db.exec(
  series(1, 5000) +
    `INSERT INTO tock_memory_items(id,kind,channel_id,content,created_at)
 SELECT 'm-'||i,'fact',CASE WHEN i%10=0 THEN 'x' ELSE 'y' END,'some sentence number '||i,i FROM n`,
);
db.exec("INSERT INTO tock_memory_fts SELECT id, content, keywords FROM tock_memory_items");
const check = () => {
  assert.deepEqual(db.query("SELECT count(*) AS n FROM tock_memory_fts").get(), { n: 4500 });
  assert.deepEqual(
    db
      .query(
        "SELECT id FROM tock_memory_fts EXCEPT SELECT id FROM tock_memory_items WHERE channel_id='y'",
      )
      .all(),
    [],
  );
};
const ids = db.query<{ id: string }, [string]>(
  "SELECT id FROM tock_memory_items WHERE channel_id = ?",
);
const del = db.query("DELETE FROM tock_memory_fts WHERE id = ?");
const remove = db.query("DELETE FROM tock_memory_items WHERE channel_id = ?");
const count = db.query("SELECT COUNT(*) AS n FROM tock_memory_items WHERE channel_id = ?");
const bulk = db.query(
  "DELETE FROM tock_memory_fts WHERE id IN (SELECT id FROM tock_memory_items WHERE channel_id = ?)",
);
compare(
  "reset 500/5000",
  median(
    () => {
      for (const r of ids.all("x")) del.run(r.id);
      remove.run("x");
    },
    1,
    check,
  ),
  median(
    () => {
      count.get("x");
      bulk.run("x");
      remove.run("x");
    },
    1,
    check,
  ),
);

// Only the search index maintenance portion of a restore. Metadata writes and ZIP work are excluded.
const replacements = ids.all("x").map(({ id }) => ({ id, content: "replacement " + id }));
const replaceFts = db.query("INSERT INTO tock_memory_fts VALUES(?, ?, '')");
const rowids = db.query<{ rowid: number; id: string }, []>("SELECT rowid,id FROM tock_memory_fts");
const byRowid = db.query("DELETE FROM tock_memory_fts WHERE rowid = ?");
const checkRestore = () => {
  assert.deepEqual(
    db.query("SELECT COUNT(*) AS n, COUNT(DISTINCT id) AS d FROM tock_memory_fts").get(),
    { n: 5000, d: 5000 },
  );
  assert.deepEqual(
    db
      .query("SELECT COUNT(*) AS n FROM tock_memory_fts WHERE tock_memory_fts MATCH 'replacement'")
      .get(),
    { n: 500 },
  );
};
compare(
  "restore FTS 500/5000",
  median(
    () => {
      for (const item of replacements) {
        del.run(item.id);
        replaceFts.run(item.id, item.content);
      }
    },
    1,
    checkRestore,
  ),
  median(
    () => {
      const incoming = new Map<string, (typeof replacements)[number]>();
      for (const item of replacements) {
        incoming.delete(item.id);
        incoming.set(item.id, item);
      }
      const replaced = [];
      for (const row of rowids.iterate()) if (incoming.has(row.id)) replaced.push(row.rowid);
      for (const id of replaced) byRowid.run(id);
      for (const item of incoming.values()) replaceFts.run(item.id, item.content);
    },
    1,
    checkRestore,
  ),
);

schema("tock_mcp_tools", "tock_mcp_tools_fts");
db.exec(
  series(1, 2000) +
    `INSERT INTO tock_mcp_tools(server_name,tool_name,updated_at)
 SELECT 'server-'||(i%4),'tool-'||i,i FROM n`,
);
db.exec(
  "INSERT INTO tock_mcp_tools_fts SELECT server_name,tool_name,description FROM tock_mcp_tools",
);
const denied = Array.from({ length: 250 }, (_, i) => "tool-" + (i + 1) * 4);
const dropTool = db.query("DELETE FROM tock_mcp_tools WHERE server_name=? AND tool_name=?");
const dropFts = db.query("DELETE FROM tock_mcp_tools_fts WHERE server_name=? AND tool_name=?");
const clean = db.query(`DELETE FROM tock_mcp_tools_fts WHERE server_name = ?1 AND tool_name NOT IN
           (SELECT tool_name FROM tock_mcp_tools WHERE server_name = ?1)`);
const checkTools = () => {
  assert.deepEqual(db.query("SELECT count(*) AS n FROM tock_mcp_tools_fts").get(), { n: 1750 });
  assert.deepEqual(
    db
      .query(
        "SELECT server_name,tool_name FROM tock_mcp_tools EXCEPT SELECT server_name,tool_name FROM tock_mcp_tools_fts",
      )
      .all(),
    [],
  );
};
compare(
  "tool pruning 250/2000",
  median(
    () => {
      for (const name of denied) {
        dropTool.run("server-0", name);
        dropFts.run("server-0", name);
      }
    },
    1,
    checkTools,
  ),
  median(
    () => {
      for (const name of denied) dropTool.run("server-0", name);
      clean.run("server-0");
    },
    1,
    checkTools,
  ),
);

for (const length of [64, 4096]) {
  const { entries, ...window } = entryWindow(
    Array.from({ length: 100 }, (_, i) => ({
      id: String(i),
      kind: "message",
      data: "a".repeat(length),
    })),
  );
  const synced = { type: "synced", seq: 100 } as const;
  const snapshot = {
    type: "snapshot",
    streamId: "session-v1",
    seq: 100,
    entries,
    window,
    live: null,
    streaming: null,
    rev: 0,
    steps: [],
    queued: [],
    placed: [],
  } as const;
  compare(
    `idle replay ${entries.length} x ${length}`,
    Buffer.byteLength(encodeChunk("42", [snapshot, synced])),
    Buffer.byteLength(encodeChunk("42", [synced])),
    "bytes",
  );
}
schema("tock_files_fts");
db.exec(
  series(1, 100000) +
    `INSERT INTO tock_files_fts SELECT 'file-'||i,'note','text/plain','sample note '||i,i FROM n`,
);
const clear = db.query("DELETE FROM tock_files_fts WHERE file_id = ?");
const write = db.query(
  "INSERT INTO tock_files_fts(file_id,name,mime,text,created_at) VALUES (?, 'note', 'text/plain', 'another note', '100001')",
);
const verify = () =>
  assert.deepEqual(
    db.query("SELECT file_id FROM tock_files_fts WHERE tock_files_fts MATCH 'another'").all(),
    [{ file_id: "new" }],
  );
compare(
  "fresh FTS insert",
  median(
    () => {
      clear.run("new");
      write.run("new");
    },
    1,
    verify,
  ),
  median(() => write.run("new"), 1, verify),
);

const raw = Array.from({ length: 100000 }, (_, i) => ({
  id: i,
  kind: i % 10 === 0 ? "pi.system" : "pi.user",
  data: "example " + i,
}));
const short = raw.slice(0, 60);
compare(
  "project snapshot 60",
  median(() => entryWindow(publicEntries(short)), 100),
  median(() => publicWindow(short), 100),
);
const oldWindow = () => entryWindow(publicEntries(raw));
const newWindow = () => publicWindow(raw);
assert.deepEqual(oldWindow(), newWindow());
compare("project snapshot 100k", median(oldWindow), median(newWindow, 100));
for (const id of ["101", "99999", "missing"]) {
  const findAll = () => publicEntries(raw).find((e) => e.id === id);
  const findOne = () => publicEntryById(raw, id);
  assert.deepEqual(findAll(), findOne());
  compare("public entry " + id, median(findAll), median(findOne, id === "101" ? 1000 : 1));
}

for (const n of [60, 10000]) {
  const entries = raw.slice(0, n);
  const cursor = { streamId: "abc", seq: n };
  const full = { kind: "appendEntries", sessionId: "x", entries, options: { stream: cursor } };
  const delta = {
    ...full,
    entries: entries.slice(-2),
    options: { stream: cursor, startSeq: n - 2 },
  };
  compare(
    "clone only " + n,
    median(() => structuredClone(full), n === 60 ? 100 : 1),
    median(() => structuredClone(delta), 100),
  );
}

schema("tock_workspace_files");
db.exec(
  series(1, 500) +
    `INSERT INTO tock_workspace_files
  SELECT printf('/workspace/docs/%04d',i),'needle'||char(10)||printf('%065529d',i),65536,i FROM n`,
);
type FileRow = { path: string; content: string };
const folder = ["/workspace/docs", "/workspace/docs/", "/workspace/docs0"] as const;
const original = db.query<
  FileRow,
  [string, string, string]
>(`SELECT path, content FROM tock_workspace_files
  WHERE path = ? OR (path >= ? AND path < ?) ORDER BY path ASC`);
const incremental = db.query<
  FileRow,
  [string, string, string]
>(`SELECT path, content FROM tock_workspace_files WHERE path = ?
  UNION ALL SELECT path, content FROM tock_workspace_files WHERE path >= ? AND path < ? ORDER BY path ASC`);
for (const pattern of [/needle/, /absent/]) {
  const before = () => {
    const hits = [];
    for (const row of original.all(...folder)) {
      const lines = row.content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (pattern.test(line)) {
          hits.push({ path: row.path, line: i + 1, text: line.slice(0, 300) });
          if (hits.length === 1) return hits;
        }
      }
    }
    return hits;
  };
  const after = () => grepRows(incremental.iterate(...folder), pattern, 1);
  assert.deepEqual(before(), after());
  compare(
    "grep 500 x 64 KiB " + pattern.source,
    median(before),
    median(after, pattern.source === "needle" ? 100 : 1),
  );
}
db.close();
