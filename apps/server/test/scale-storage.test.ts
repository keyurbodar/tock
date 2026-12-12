import { grepRows } from "../src/files/workspace-text.js";
import { searchWorkspaceRows } from "../src/files/workspace-tree.js";
import { env, runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import type { WorkerEnv } from "../src/worker-env.js";
import { filesWith } from "./support/domain.js";

const namespace = (env as unknown as WorkerEnv).TOCK_DO;

it("bounds sparse session reads with the candidate index in an isolated database", async () => {
  await runInDurableObject(namespace.get(namespace.idFromName("session-plan@test")), (_, state) => {
    const sql = state.storage.sql;
    const seed =
      sql.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<10000)
      INSERT INTO tock_files(id,name,mime,size,storage_kind,session_id,created_at)
      SELECT 'f-'||i,'a.txt','text/plain',1,'r2','s-'||i,i FROM n`);
    const measure = () => {
      const cursor = sql.exec(
        "SELECT id, name, mime, size, storage_kind, session_id, created_at FROM tock_files WHERE session_id = ? ORDER BY created_at DESC LIMIT 50",
        "s-1",
      );
      const rows = cursor.toArray();
      return { rows, reads: cursor.rowsRead };
    };
    const before = measure();
    const build = sql.exec(
      "CREATE INDEX idx_files_session_created ON tock_files(session_id, created_at DESC)",
    );
    const after = measure();
    expect(after.rows).toEqual(before.rows);
    expect(after.rows).toHaveLength(1);
    expect(after.reads).toBeLessThanOrEqual(3);
    expect(build.rowsWritten).toBeGreaterThanOrEqual(10000);
    expect(seed.rowsWritten).toBeGreaterThanOrEqual(10000);
    console.log("session lookup rows", {
      before: before.reads,
      after: after.reads,
      seedWrites: seed.rowsWritten,
      buildWrites: build.rowsWritten,
    });
  });
});

it("does not recreate a file search row when deletion wins the race with extraction", async () => {
  await runInDurableObject(
    namespace.get(namespace.idFromName("file-index-race@test")),
    async (_, state) => {
      const sql = state.storage.sql;
      const store = filesWith(state, {
        async get() {
          sql.exec("DELETE FROM tock_files WHERE id = 'f'");
          return { arrayBuffer: async () => new TextEncoder().encode("orphaned file").buffer };
        },
      } as unknown as R2Bucket);
      sql.exec(`INSERT INTO tock_files(id,name,mime,size,storage_kind,r2_key,created_at)
      VALUES('f','a.txt','text/plain',13,'r2','f',1)`);
      expect(await store.readExtracted("f")).toBeNull();
      expect(sql.exec("SELECT file_id FROM tock_files_fts").toArray()).toEqual([]);
    },
  );
});

it("stops grep at its cap and preserves empty lines, CRLF and a lone CR", () => {
  function* files() {
    yield { path: "x", content: "one\r\n\nthree\r\nfour\r" };
    yield { path: "y", content: "five\n" };
    throw new Error("read past the match limit");
  }
  expect(grepRows(files(), /.*/, 6).map(({ line, text }) => [line, text])).toEqual([
    [1, "one"],
    [2, ""],
    [3, "three"],
    [4, "four\r"],
    [1, "five"],
    [2, ""],
  ]);
});

it("ranks the whole workspace by score and recency even when the best match is last", () => {
  const rows = [
    { path: "/work/a", content: "needle", updated_at: 10, size: 6 },
    { path: "/work/b", content: "needle", updated_at: 11, size: 6 },
    { path: "/work/needle", content: "first\nsecond", updated_at: 1, size: 12 },
  ];
  expect(searchWorkspaceRows(rows.values(), ["needle"], 2).map((r) => [r.path, r.snippet])).toEqual(
    [
      ["/work/needle", "first"],
      ["/work/b", "needle"],
    ],
  );
});
