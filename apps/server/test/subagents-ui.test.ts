import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { ThreadIds } from "../src/channels/threads.js";
import { AGENT_HUES, SubagentPool } from "../src/runtime/subagents.js";
import type { SettingsStore } from "../src/storage/settings.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { connect } from "./support/rpc.js";

const testEnv = env as unknown as Env;

interface DOInternals {
  subagents: SubagentPool;
  settingsStore: SettingsStore;
  threads: ThreadIds;
}

describe("subagents persistence, lineage, live progress, and stop RPCs", () => {
  it("persists subagent records with monotonic launchIndex and immutable hue without deleting on release", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("subagent-persist@test"));
    await runInDurableObject(stub, async (instance, state) => {
      const doInst = instance as unknown as DOInternals;
      const updates: Array<{ taskId: string; status: string; progress: string | null }> = [];
      const pool = new SubagentPool(
        state.storage.sql,
        doInst.settingsStore,
        undefined,
        (rec) => updates.push({ taskId: rec.taskId, status: rec.status, progress: rec.progress }),
      );

      const parentId = "11111111-1111-4111-8111-111111111111";
      const r0 = await pool.acquire({
        taskId: "t-0",
        callId: "call-0",
        conversationId: "101",
        parentThreadId: parentId,
        childThreadId: "22222222-2222-4222-8222-222222222200",
        title: "Audit auth",
        prompt: "Check auth routes",
        model: "anthropic/claude-sonnet-4-5",
        thinkingLevel: "high",
      });
      const r1 = await pool.acquire({
        taskId: "t-1",
        callId: "call-1",
        conversationId: "102",
        parentThreadId: parentId,
        childThreadId: "22222222-2222-4222-8222-222222222201",
        title: "Check tests",
        prompt: "Run unit tests",
      });

      expect(r0.launchIndex).toBe(0);
      expect(r0.hue).toBe(AGENT_HUES[0]);
      expect(r1.launchIndex).toBe(1);
      expect(r1.hue).toBe(AGENT_HUES[1]);

      // Live progress throttling: same kind within 400ms is throttled, kind switch bypasses throttle
      const now = Date.now();
      expect(pool.updateProgress("t-0", "Searching memory", "tool", now)).toBeDefined();
      expect(pool.updateProgress("t-0", "Reading file", "tool", now + 100)).toBeUndefined();
      expect(pool.updateProgress("t-0", "Thinking", "thinking", now + 150)).toBeDefined();
      expect(pool.updateProgress("t-0", "Drafting reply", "text", now + 200)).toBeDefined();
      expect(pool.updateProgress("t-0", "Finalizing", "text", now + 650)).toBeDefined();

      // Releasing persists completed status & result instead of deleting
      pool.release("t-0", { status: "completed", summary: "Auth looks solid" });
      expect(pool.runningCount).toBe(1);
      expect(pool.getSlot("t-0")).toBeUndefined();

      const persisted = pool.getByTaskId("t-0");
      expect(persisted).toBeDefined();
      expect(persisted?.status).toBe("completed");
      expect(persisted?.result).toBe("Auth looks solid");
      expect(persisted?.endedAt).not.toBeNull();
      expect(persisted?.hue).toBe(AGENT_HUES[0]);

      // Subsequent spawn on the same parent keeps advancing launchIndex monotonically
      const r2 = await pool.acquire({
        taskId: "t-2",
        callId: "call-2",
        conversationId: "103",
        parentThreadId: parentId,
        childThreadId: "22222222-2222-4222-8222-222222222202",
        title: "Verify deploy",
        prompt: "Check wrangler config",
      });
      expect(r2.launchIndex).toBe(2);
      expect(r2.hue).toBe(AGENT_HUES[2]);

      const all = pool.listByParent(parentId);
      expect(all.map((s) => s.taskId)).toEqual(["t-0", "t-1", "t-2"]);
      expect(updates.some((u) => u.taskId === "t-0" && u.status === "completed")).toBe(true);
    });
  });

  it("hides subagent threads from session.list/search, attaches ThreadRow.subagents badges, and handles subagent.list/stop/stopAll over RPC", async () => {
    const kiko = await connect("subagent-rpc@test");
    try {
      const parent = await kiko.call("session.create", { title: "Main Research" });
      const parentId = parent.id;
      const child1Id = crypto.randomUUID();
      const child2Id = crypto.randomUUID();

      await runInDurableObject(kiko.stub, async (instance) => {
        const doInst = instance as unknown as DOInternals;
        doInst.threads.bindSubagent(child1Id, "901", parentId, "Worker One");
        doInst.threads.bindSubagent(child2Id, "902", parentId, "Worker Two");

        await doInst.subagents.acquire({
          taskId: "sub-rpc-1",
          callId: "call-rpc-1",
          conversationId: "901",
          parentThreadId: parentId,
          childThreadId: child1Id,
          title: "Worker One",
          prompt: "Investigate schema",
          model: "anthropic/claude-sonnet-4-5",
        });
        await doInst.subagents.acquire({
          taskId: "sub-rpc-2",
          callId: "call-rpc-2",
          conversationId: "902",
          parentThreadId: parentId,
          childThreadId: child2Id,
          title: "Worker Two",
          prompt: "Investigate rpc",
        });
      });

      // subagent.updated AppEvent should be emitted over WebSocket
      const updatedEv = await kiko.until(
        () =>
          kiko.events.find(
            (ev) => ev.event === "subagent.updated" && ev.payload.taskId === "sub-rpc-1",
          ),
        "subagent.updated event",
      );
      expect(updatedEv.event).toBe("subagent.updated");

      // session.list hides subagent child threads and populates parent's subagents badges
      const listed = await kiko.call("session.list", {});
      const ids = listed.threads.map((t) => t.id);
      expect(ids).toContain(parentId);
      expect(ids).not.toContain(child1Id);
      expect(ids).not.toContain(child2Id);

      const parentRow = listed.threads.find((t) => t.id === parentId);
      expect(parentRow?.subagents?.map((b) => b.taskId)).toEqual(["sub-rpc-1", "sub-rpc-2"]);
      expect(parentRow?.subagents?.[0]?.hue).toBe(AGENT_HUES[0]);
      expect(parentRow?.subagents?.[1]?.hue).toBe(AGENT_HUES[1]);

      // session.search also excludes subagent child threads
      const searchRes = await kiko.call("session.search", { query: "Worker" });
      expect(searchRes.threads.map((t) => t.id)).not.toContain(child1Id);

      // subagent.list by parentThreadId
      const byParent = await kiko.call("subagent.list", { parentThreadId: parentId });
      expect(byParent.subagents).toHaveLength(2);
      expect(byParent.subagents[0]?.childThreadId).toBe(child1Id);

      // subagent.list by childThreadId resolves parent metadata + sibling list
      const byChild = await kiko.call("subagent.list", { childThreadId: child1Id });
      expect(byChild.parent).toEqual({ id: parentId, title: "Main Research" });
      expect(byChild.subagents).toHaveLength(2);

      // subagent.stop stops a single running subagent
      const stopOne = await kiko.call("subagent.stop", { taskId: "sub-rpc-1" });
      expect(stopOne).toEqual({ stopped: true, taskId: "sub-rpc-1" });

      // Stopping an already stopped subagent returns stopped: false
      const stopAgain = await kiko.call("subagent.stop", { taskId: "sub-rpc-1" });
      expect(stopAgain).toEqual({ stopped: false, taskId: "sub-rpc-1" });

      // subagent.stopAll stops remaining active subagents for parent
      const stopAll = await kiko.call("subagent.stopAll", { parentThreadId: parentId });
      expect(stopAll).toEqual({ stoppedIds: ["sub-rpc-2"] });

      // Both subagents remain persisted with status === "cancelled"
      const afterStop = await kiko.call("subagent.list", { parentThreadId: parentId });
      expect(afterStop.subagents.map((s) => s.status)).toEqual(["cancelled", "cancelled"]);
    } finally {
      kiko.close();
    }
  });
});
