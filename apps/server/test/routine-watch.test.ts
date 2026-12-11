import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { Workspace } from "../src/files/Workspace.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { Mcp } from "../src/mcp/Mcp.js";
import * as Guards from "../src/runtime/Guards.js";
import { memoryScheduler, routinesWith } from "./support/domain.js";
import { remote } from "./support/mcp-remote.js";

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
      const woke: string[] = [];
      const { domain, routines } = routinesWith(state, {
        sessions: {
          wake: async (opts) => {
            woke.push(opts.text);
            return { operationId: `op-${woke.length}` } as never;
          },
        },
      });
      const workspace = domain.runSync(Workspace);
      domain.runSync(workspace.write("/workspace/scripts/job-state.ts", "return kiko.fsRead('/workspace/job.txt');"));
      domain.runSync(workspace.write("/workspace/job.txt", "pending"));
      const routine = await routines.upsert({ ...watch, name: "Job watcher", watchKind: "script", watchTarget: "job-state" });

      expect(await routines.execute(routine.id)).toMatchObject({ ran: true, skippedUnchanged: true, wokeModel: false });
      expect(await routines.execute(routine.id)).toMatchObject({ ran: true, skippedUnchanged: true, wokeModel: false });
      domain.runSync(workspace.write("/workspace/job.txt", "done"));
      expect(await routines.execute(routine.id)).toMatchObject({ ran: true, skippedUnchanged: false, wokeModel: true });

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

describe("MCP routine watches", () => {
  const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
    runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));

  const deals = { ...watch, quietIfUnchanged: false, name: "Deals", watchKind: "mcp", watchTarget: "crm:lookup" } as const;

  const crmWatch = async (
    state: DurableObjectState,
    options: {
      readonly answer?: () => Promise<unknown>;
      readonly env?: { readonly VAULT_MASTER_KEY: string };
      readonly busySlice?: boolean;
    } = {},
  ) => {
    const woke: string[] = [];
    const server = remote(state, ["lookup"], options.answer);
    const scheduler = memoryScheduler();
    const spendSlice = () => domain.runSync(Guards.Guards.use((guards) => guards.recordSubrequest(35)));
    const { domain, routines } = routinesWith(state, {
      mcp: server.manager,
      env: options.env,
      scheduler: options.busySlice
        ? {
            ...scheduler,
            set: (when, callback, payload) => {
              spendSlice();
              return scheduler.set(when, callback, payload);
            },
          }
        : scheduler,
      sessions: {
        wake: async (opts) => {
          woke.push(opts.text);
          return { operationId: "op-mcp" } as never;
        },
      },
    });
    const addServer = () =>
      domain.runPromise(Mcp.use((mcp) => mcp.upsertServer("crm", "https://crm.example/mcp", {}, "headers")));
    return { woke, server, routines, addServer };
  };

  it("wakes the model with the watched tool's output", () =>
    inDO("routine-mcp-watch@test", async (state) => {
      const { woke, routines, addServer } = await crmWatch(state, { answer: async () => ({ stage: "won" }) });
      await addServer();
      const routine = await routines.upsert(deals);

      expect(await routines.execute(routine.id, true)).toMatchObject({ ran: true, wokeModel: true });
      expect(woke[0]).toContain('Check output: {"stage":"won"}');
    }));

  it("fails the run, without waking the model, when the watched server is not registered", () =>
    inDO("routine-mcp-unknown@test", async (state) => {
      const { woke, routines } = await crmWatch(state);
      const routine = await routines.upsert(deals);

      expect(await routines.execute(routine.id, true)).toMatchObject({ ran: true, wokeModel: false });
      expect(routines.listRuns(routine.id)[0]).toMatchObject({ status: "failed" });
      expect(woke).toEqual([]);
    }));

  it("fails the run, without waking the model, when the watched tool call fails", () =>
    inDO("routine-mcp-call-failed@test", async (state) => {
      const { woke, server, routines, addServer } = await crmWatch(state, {
        answer: () => Promise.reject(new Error("503 Service Unavailable")),
      });
      await addServer();
      const routine = await routines.upsert(deals);

      expect(await routines.execute(routine.id, true)).toMatchObject({ ran: true, wokeModel: false });
      expect(routines.listRuns(routine.id)[0]).toMatchObject({ status: "failed" });
      expect(server.called).toEqual(["lookup"]);
      expect(woke).toEqual([]);
    }));

  it("fails the run, without waking the model, when the tool's output cannot be checked for secrets", () =>
    inDO("routine-mcp-keyless@test", async (state) => {
      const { woke, routines, addServer } = await crmWatch(state, { env: { VAULT_MASTER_KEY: "" } });
      await addServer();
      const routine = await routines.upsert(deals);

      expect(await routines.execute(routine.id, true)).toMatchObject({ ran: true, wokeModel: false });
      expect(routines.listRuns(routine.id)[0]).toMatchObject({ status: "failed" });
      expect(woke).toEqual([]);
    }));

  it("fails the run, without calling the tool, when other work has spent the slice's subrequests", () =>
    inDO("routine-mcp-busy-slice@test", async (state) => {
      const { woke, server, routines, addServer } = await crmWatch(state, { busySlice: true });
      await addServer();
      const routine = await routines.upsert(deals);

      expect(await routines.execute(routine.id, true)).toMatchObject({ ran: true, wokeModel: false });
      expect(routines.listRuns(routine.id)[0]).toMatchObject({ status: "failed" });
      expect(server.called).toEqual([]);
      expect(woke).toEqual([]);
    }));

  it("fails the run, without waking the model, when the watch script's path leaves the workspace", () =>
    inDO("routine-script-outside@test", async (state) => {
      const { woke, routines } = await crmWatch(state);
      const routine = await routines.upsert({ ...watch, quietIfUnchanged: false, name: "Escape", watchKind: "script", watchTarget: "../../etc/passwd" });

      expect(await routines.execute(routine.id, true)).toMatchObject({ ran: true, wokeModel: false });
      expect(routines.listRuns(routine.id)[0]).toMatchObject({ status: "failed" });
      expect(woke).toEqual([]);
    }));
});
