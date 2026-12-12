import { runInDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { zipEntries } from "../src/files/zip.js";
import { connect } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

const backupWith = (routines: unknown[]) =>
  Effect.runPromise(
    zipEntries({
      "manifest.json": JSON.stringify({
        version: 1,
        exportedAt: new Date().toISOString(),
        counts: { memoryItems: 0, channelMemories: 0, skills: 0, workspaceFiles: 0, routines: routines.length, tasks: 0, webhooks: 0 },
      }),
      "routines.json": JSON.stringify(routines),
    }),
  );

const importInto = async (owner: string, body: Uint8Array) => {
  try {
    return (await SELF.fetch("https://kiko.local/api/import", { method: "POST", headers: { "x-kiko-owner": owner, "content-type": "application/zip" }, body })).status;
  } catch {
    return 500;
  }
};

const routine = (scheduleType: string, schedule: string) => ({ id: `r-${scheduleType}`, name: "Standup", schedule, scheduleType, prompt: "Summarise", enabled: true });

describe("POST /api/import of a backup it cannot finish restoring", () => {
  it("does not report success when a restored routine has an interval that is not a number", async () => {
    expect(await importInto("import-bad-interval@test", await backupWith([routine("interval", "soon")]))).toBeGreaterThanOrEqual(400);
  });

  it("does not report success when a restored routine has a cron it cannot parse", async () => {
    expect(await importInto("import-bad-cron@test", await backupWith([routine("cron", "every blue moon")]))).toBeGreaterThanOrEqual(400);
  });

  it("restores a backup whose routines schedule", async () => {
    expect(await importInto("import-good-cron@test", await backupWith([routine("cron", "0 9 * * 1")]))).toBe(200);
  });

  it("does not report success when the object cannot start", async () => {
    const owner = "import-no-start@test";
    const kiko = await connect(owner);
    kiko.close();
    await runInDurableObject(kiko.stub, (instance) => {
      vi.spyOn(instance.lifecycle, "start").mockRejectedValue(new Error("storage offline"));
    });
    expect(await importInto(owner, await backupWith([]))).toBeGreaterThanOrEqual(400);
  });
});
