import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { filesWith } from "./support/domain.js";

const testEnv = env as unknown as Env;
const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));
const text = (value: string) => new TextEncoder().encode(value);

const bucketWith = (objects: Record<string, string>) =>
  ({
    async put() {
      return null;
    },
    async get(key: string) {
      const value = objects[key];
      return value === undefined ? null : { arrayBuffer: async () => text(value).buffer };
    },
    async delete() {},
  }) as unknown as R2Bucket;

describe("stored files", () => {
  it("returns as many matches as asked, at least one and at most fifty", () =>
    inDO("files-search-limit@test", async (state) => {
      const files = filesWith(state);
      for (let i = 0; i < 55; i++) await files.put(`ledger-${i}.csv`, "text/csv", text(`row ${i}`));
      expect([files.searchStored("ledger", 3).length, files.searchStored("ledger", 0).length, files.searchStored("ledger", 500).length]).toEqual([
        3, 1, 50,
      ]);
    }));

  it("matches an underscore or percent sign in a name literally", () =>
    inDO("files-search-like@test", async (state) => {
      const files = filesWith(state);
      await files.put("q1_report.bin", "application/octet-stream", new Uint8Array([0, 1, 2]));
      await files.put("q1-report.bin", "application/octet-stream", new Uint8Array([0, 1, 2]));
      await files.put("tax%26.bin", "application/octet-stream", new Uint8Array([0, 1, 2]));
      expect(files.searchStored("q1_").map((file) => file.name)).toEqual(["q1_report.bin"]);
      expect(files.searchStored("%26").map((file) => file.name)).toEqual(["tax%26.bin"]);
    }));

  it("refuses a file too large for SQLite when there is no bucket", () =>
    inDO("files-too-large@test", async (state) => {
      const files = filesWith(state);
      await expect(files.put("big.bin", "application/octet-stream", new Uint8Array(5 * 1024 * 1024))).rejects.toMatchObject({
        _tag: "FileTooLarge",
      });
      expect(files.list()).toEqual([]);
    }));

  it("registers a file a browser uploaded to R2 straight away and reads it back from the bucket", () =>
    inDO("files-register-r2@test", async (state) => {
      const files = filesWith(state, bucketWith({ "uploads/notes.md": "# Meeting notes" }));
      const meta = await files.registerR2({ id: "", name: "notes.md", mime: "text/markdown", size: 15, r2Key: "uploads/notes.md", sessionId: "s1" });
      expect(meta).toMatchObject({ name: "notes.md", storageKind: "r2", sessionId: "s1" });
      expect(files.list("s1").map((file) => file.id)).toEqual([meta.id]);
      expect((await files.readText(meta.id))?.text).toBe("# Meeting notes");
    }));

  it("removes the uploaded object when the file row cannot be stored, even if that removal fails", () =>
    inDO("files-r2-orphan@test", async (state) => {
      const put: string[] = [];
      const deleted: string[] = [];
      const bucket = {
        async put(key: string) {
          put.push(key);
          return null;
        },
        async delete(key: string) {
          deleted.push(key);
          throw new Error("r2 unavailable");
        },
      } as unknown as R2Bucket;
      const files = filesWith(state, bucket);
      state.storage.sql.exec("DROP TABLE tock_files");

      await expect(files.put("notes.md", "text/markdown", text("# Notes"))).rejects.toThrow();
      expect(put).toHaveLength(1);
      expect(deleted).toEqual(put);
    }));
});
