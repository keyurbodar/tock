import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { Backup } from "../src/files/Backup.js";
import { truncateR2KeySegment } from "../src/files/file-model.js";
import { normalizeXlsxSheets, sanitizeZipEntryName } from "../src/files/writers/spec.js";
import * as Bytes from "effect/Bytes";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { Skills } from "../src/memory/Skills.js";
import { makeDomainRuntime } from "./support/domain.js";
import { unzipFiltered } from "../src/files/zip.js";
import { runtimeFor, testSeed } from "./support/domain.js";

const testEnv = env as unknown as Env;

const manifest = JSON.stringify({
  version: 1,
  exportedAt: "2026-12-11T00:00:00.000Z",
  counts: { memoryItems: 0, channelMemories: 0, skills: 0, workspaceFiles: 1, routines: 0, tasks: 0, webhooks: 0 },
});

describe("file names", () => {
  it("makes a file name safe for a storage key, keeping its extension within 200 bytes", () => {
    expect(truncateR2KeySegment("Q4 report (final).pdf")).toBe("Q4_report__final_.pdf");
    const long = truncateR2KeySegment(`${"a".repeat(300)}.pdf`);
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.endsWith(".pdf")).toBe(true);
  });

  it("normalises ZIP entry names and refuses traversal or line breaks", () => {
    expect(sanitizeZipEntryName("reports\\\\2026//q4.csv")).toBe("reports/2026/q4.csv");
    expect(() => sanitizeZipEntryName("reports/../secrets.txt")).toThrow("invalid_zip_entry_name");
    expect(() => sanitizeZipEntryName("report\nname.csv")).toThrow("invalid_zip_entry_name");
  });

  it("writes row arrays as one sheet, keeping scalars and serialising anything else", () => {
    expect(normalizeXlsxSheets({ rows: [[1, "a", true, { x: 1 }], "not a row"] } as never)).toEqual([
      { name: "Sheet 1", rows: [[1, "a", true, '{"x":1}']] },
    ]);
  });
});

describe("restoring a backup", () => {
  it("replaces only imported search rows and clears stale vectors when content changes", async () => {
    await runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("backup-replace@test")), async (_instance, state) => {
      const domain = runtimeFor(state);
      await domain.runPromise(Backup.use((backup) => backup.exportZip()));
      const sql = state.storage.sql;
      for (const id of ["a", "b", "c"]) {
        sql.exec("INSERT INTO tock_memory_items(id, kind, content, created_at, embedding) VALUES (?, 'fact', ?, 1, x'01')", id, id);
        sql.exec("INSERT INTO tock_memory_fts(id, content, keywords) VALUES (?, ?, '')", id, id);
      }
      sql.exec("INSERT INTO tock_memory_fts(id, content, keywords) VALUES ('a', 'duplicate', '')");
      const items = [["a", "first"], ["b", "b"], ["a", "final"]].map(([id, content]) =>
        JSON.stringify({ id, content, kind: "fact", createdAt: 2 }),
      );
      const zip = await Effect.runPromise(
        Stream.make(Zip.file("manifest.json", manifest), Zip.file("memory/items.jsonl", items.join("\n")))
          .pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.runCollect, Effect.map((chunks) => Bytes.concat(chunks))),
      );
      const restored = await domain.runPromise(Backup.use((backup) => backup.importZip(zip)));
      expect(restored.restored.memoryItems).toBe(3);
      expect(sql.exec("SELECT id, content FROM tock_memory_fts ORDER BY id").toArray()).toEqual([
        { id: "a", content: "final" }, { id: "b", content: "b" }, { id: "c", content: "c" },
      ]);
      expect(sql.exec("SELECT id FROM tock_memory_items WHERE embedding IS NULL").toArray()).toEqual([{ id: "a" }]);
    });
  });

  it("restores an archive whose ZIP tool also stored folder entries", async () => {
    await runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("backup-folders@test")), async (_instance, state) => {
      const zip = await Effect.runPromise(
        Stream.make(
          Zip.file("manifest.json", manifest),
          Zip.directory("workspace"),
          Zip.directory("workspace/notes"),
          Zip.file("workspace/notes/plan.md", "# Plan"),
        ).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.runCollect, Effect.map((chunks) => Bytes.concat(chunks))),
      );
      const restored = await runtimeFor(state).runPromise(Backup.use((backup) => backup.importZip(zip)));
      expect(restored.restored).toMatchObject({ workspaceFiles: 1 });
    });
  });
});

describe("exporting a backup", () => {
  it("exports every readable row, lists an unreadable one in the manifest, and tells the owner", async () => {
    await runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("backup-export-skipped@test")), async (_instance, state) => {
      const notices: Array<{ title: string; body: string }> = [];
      const domain = makeDomainRuntime(
        testSeed({
          ctx: state,
          env: testEnv,
          sessions: {
            notifyOwner: async (title, body, urgency = "normal") => {
              notices.push({ title, body });
              return { delivered: true, queued: false, urgency };
            },
          },
        }),
      );
      await domain.runPromise(Skills.use((skills) => skills.upsert({ name: "deal-review", bodyMd: "# Review" })));
      await domain.runPromise(Skills.use((skills) => skills.upsert({ name: "broken", bodyMd: "# Broken" })));
      state.storage.sql.exec("UPDATE tock_skills SET files_json = ? WHERE name = ?", "{not json", "broken");

      const zip = await domain.runPromise(Backup.use((backup) => backup.exportZip()));
      const entries = await Effect.runPromise(unzipFiltered(zip, { maxTotalBytes: 10_000_000 }));
      const read = (name: string) => new TextDecoder().decode(entries[name]);
      expect(Object.keys(entries).filter((name) => name.startsWith("skills/"))).toEqual(["skills/deal-review.md"]);
      expect(JSON.parse(read("manifest.json"))).toMatchObject({
        counts: { skills: 1 },
        skipped: [{ table: "tock_skills", key: "broken", reason: "files_json_unreadable" }],
      });
      expect(notices).toEqual([{ title: "Backup left out 1 unreadable row", body: "manifest.json in the backup lists them: tock_skills broken." }]);

      const restored = await domain.runPromise(Backup.use((backup) => backup.importZip(zip)));
      expect(restored.restored).toMatchObject({ skills: 1 });
    });
  });

  it("tells the owner nothing when every row was readable", async () => {
    await runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("backup-export-clean@test")), async (_instance, state) => {
      const notices: string[] = [];
      const domain = makeDomainRuntime(
        testSeed({
          ctx: state,
          env: testEnv,
          sessions: {
            notifyOwner: async (title, _body, urgency = "normal") => {
              notices.push(title);
              return { delivered: true, queued: false, urgency };
            },
          },
        }),
      );
      await domain.runPromise(Skills.use((skills) => skills.upsert({ name: "deal-review", bodyMd: "# Review" })));
      const zip = await domain.runPromise(Backup.use((backup) => backup.exportZip()));
      const entries = await Effect.runPromise(unzipFiltered(zip, { maxTotalBytes: 10_000_000 }));
      expect(JSON.parse(new TextDecoder().decode(entries["manifest.json"]))).not.toHaveProperty("skipped");
      expect(notices).toEqual([]);
    });
  });
});
