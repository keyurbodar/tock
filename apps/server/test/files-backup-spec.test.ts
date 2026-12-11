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
import { runtimeFor } from "./support/domain.js";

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
