import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { Workspace } from "../src/files/Workspace.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { routinesWith } from "./support/domain.js";

const testEnv = env as unknown as Env;

const watch = {
  schedule: "0 * * * *",
  scheduleType: "cron",
  prompt: "Report the change",
  checkScript: null,
  quietIfUnchanged: true,
  enabled: true,
} as const;

describe("routine watches", () => {
  it("runs a workspace watch script and wakes the model only once its output changes", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("routine-script-watch@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      let observed = "pending";
      const ranScripts: string[] = [];
      const woke: string[] = [];
      const { domain, routines } = routinesWith(state, {
        sessions: {
          wake: async (opts) => {
            woke.push(opts.text);
            return { operationId: `op-${woke.length}` } as never;
          },
        },
        automation: {
          runCheckScript: async (source) => {
            ranScripts.push(source);
            return { ok: true, valueJson: JSON.stringify(observed) };
          },
        },
      });
      const workspace = domain.runSync(Workspace);
      domain.runSync(workspace.write("/workspace/scripts/job-state.ts", "return kiko.fsRead('/workspace/job.txt');"));
      const routine = await routines.upsert({ ...watch, name: "Job watcher", watchKind: "script", watchTarget: "job-state" });

      expect(await routines.execute(routine.id)).toMatchObject({ ran: true, skippedUnchanged: true, wokeModel: false });
      expect(await routines.execute(routine.id)).toMatchObject({ ran: true, skippedUnchanged: true, wokeModel: false });
      observed = "done";
      expect(await routines.execute(routine.id)).toMatchObject({ ran: true, skippedUnchanged: false, wokeModel: true });

      expect(ranScripts).toEqual(Array(3).fill("return kiko.fsRead('/workspace/job.txt');"));
      expect(woke).toHaveLength(1);
      expect(woke[0]).toContain('Check output: "done"');
      expect(routines.listRuns(routine.id).map((r) => r.status).sort()).toEqual(["running", "skipped", "skipped"]);

      const missing = await routines.upsert({ ...watch, name: "Gone", watchKind: "script", watchTarget: "nope" });
      await routines.execute(missing.id);
      expect(routines.listRuns(missing.id)[0]).toMatchObject({ status: "failed", error: "watch_script_missing:nope" });
    });
  });

  it("wakes with a watched URL's body and records an HTTP failure as the run's error", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/down")
        ? new Response("unavailable", { status: 503 })
        : new Response("x".repeat(40_000), { status: 200 }),
    );
    try {
      const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("routine-url-watch@test"));
      await runInDurableObject(stub, async (_instance, state) => {
        const woke: string[] = [];
        const { routines } = routinesWith(state, {
          sessions: {
            wake: async (opts) => {
              woke.push(opts.text);
              return { operationId: "op-url" } as never;
            },
          },
        });
        const status = await routines.upsert({
          ...watch,
          quietIfUnchanged: false,
          name: "Status page",
          watchKind: "url",
          watchTarget: "https://status.example.com/feed",
        });
        expect(await routines.execute(status.id)).toMatchObject({ ran: true, wokeModel: true });
        const checkOutput = /Check output: (x*)/.exec(woke[0] ?? "")?.[1] ?? "";
        expect(checkOutput.length).toBe(3000);

        const down = await routines.upsert({ ...watch, name: "Down", watchKind: "url", watchTarget: "https://status.example.com/down" });
        expect(await routines.execute(down.id, true)).toMatchObject({ ran: true, wokeModel: false });
        expect(routines.listRuns(down.id)[0]).toMatchObject({ status: "failed", error: "watch_url_http_503" });
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
