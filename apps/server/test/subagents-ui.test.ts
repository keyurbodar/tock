import { newChatId } from "@kiko/protocol";
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Threads } from "../src/channels/Threads.js";
import { AGENT_HUES, SubagentPool } from "../src/runtime/subagents.js";
import { createCoreTools } from "../src/runtime/tools/core.js";
import type { KikoToolsDeps } from "../src/runtime/tools/helpers.js";
import type { Settings } from "../src/storage/Settings.js";
import type { DomainRuntime } from "../src/platform/DomainRuntime.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { connect } from "./support/rpc.js";

const CHAT_A = newChatId();
const CHAT_B = newChatId();
const CHAT_C = newChatId();
const CHAT_D = newChatId();

const testEnv = env as unknown as Env;

interface DOInternals {
  subagents: SubagentPool;
  settingsStore: Settings["Service"];
  domain: DomainRuntime;
  threads: Threads["Service"];
}

describe("subagents persistence, lineage, live progress, and stop RPCs", () => {
  it("persists subagent records with monotonic launchIndex and immutable hue without deleting on release", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("subagent-persist@test"));
    await runInDurableObject(stub, async (instance, state) => {
      const doInst = instance as unknown as DOInternals;
      const updates: Array<{ taskId: string; status: string; progress: string | null }> = [];
      const pool = new SubagentPool(
        state.storage.sql,
        () => doInst.domain.runSync(doInst.settingsStore.get()).maxSubagents,
        undefined,
        (rec) => updates.push({ taskId: rec.taskId, status: rec.status, progress: rec.progress }),
      );

      const parentId = CHAT_A;
      const r0 = await pool.acquire({
        taskId: "t-0",
        callId: "call-0",
        conversationId: "101",
        parentThreadId: parentId,
        childThreadId: CHAT_B,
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
        childThreadId: CHAT_C,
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
        childThreadId: CHAT_D,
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
        doInst.domain.runSync(doInst.threads.bindSubagent(child1Id, "901", parentId, "Worker One"));
        doInst.domain.runSync(doInst.threads.bindSubagent(child2Id, "902", parentId, "Worker Two"));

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

  it("handles SubmissionSettled done/unanswered shapes and syncs model on foreground spawn", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("subagent-settled@test"));
    await runInDurableObject(stub, async (instance, state) => {
      const doInst = instance as unknown as DOInternals;
      const pool = new SubagentPool(state.storage.sql, () => doInst.domain.runSync(doInst.settingsStore.get()).maxSubagents);
      const modelCalls: Array<{ childConvId: string; parentConvId: string; background: boolean }> = [];
      const readCalls: Array<{ childConvId: string; answerEntryId: unknown }> = [];

      const tools = createCoreTools({
        subagents: pool,
        domain: doInst.domain,
        settings: doInst.settingsStore,
        getChannelForSession: () => undefined,
        configureSubagentModel: async (
          childConvId: string,
          parentConvId: string,
          background: boolean,
        ) => {
          modelCalls.push({ childConvId, parentConvId, background });
        },
        readSubagentAnswer: async (childConvId: string, answerEntryId?: unknown) => {
          readCalls.push({ childConvId, answerEntryId });
          return "The auth middleware validates JWT signatures correctly.";
        },
      } as unknown as KikoToolsDeps);

      const spawnTool = tools.find((t) => t.name === "spawn_subagent")!;
      const abortSignal = new AbortController().signal;
      const submittedPrompts: string[] = [];

      // 1. Initial foreground spawn configures child model even when background is omitted
      //    and prepends the worker identity header to the submitted prompt
      const sleepRes = await spawnTool.execute(
        { task: "Check auth middleware", title: "Audit auth" } as never,
        {
          taskId: "sub-done-1",
          conversationId: "parent-conv-1",
          readSignal: async () => undefined,
          commit: async () => 701,
          conversation: async () => ({
            submit: async (payload: { content: string }) => {
              submittedPrompts.push(payload.content);
              return {};
            },
          }),
        } as never,
        { abortSignal } as never,
      );
      expect(sleepRes).toMatchObject({ kind: "sleep" });
      expect(modelCalls).toEqual([
        { childConvId: "701", parentConvId: "parent-conv-1", background: false },
      ]);
      expect(submittedPrompts).toHaveLength(1);
      expect(submittedPrompts[0]).toContain("[Subagent worker: Audit auth]");
      expect(submittedPrompts[0]).toContain("isolated child subagent spawned by the parent assistant");
      expect(submittedPrompts[0]).toContain("Check auth middleware");

      // 2. Resuming with SubmissionSettled { status: "done", conversationId, answer }
      //    marks the slot "completed" and returns the child's actual assistant text
      const doneRes = (await spawnTool.execute(
        { task: "Check auth middleware", title: "Audit auth" } as never,
        {
          taskId: "sub-done-1",
          conversationId: "parent-conv-1",
          readSignal: async () => ({
            kind: "value",
            value: {
              id: 1,
              conversationId: 701,
              type: "input",
              status: "done",
              entry: 10,
              answer: 11,
            },
          }),
        } as never,
        { abortSignal } as never,
      )) as { output: Array<{ type: string; text: string }> };

      expect(readCalls).toEqual([{ childConvId: "701", answerEntryId: 11 }]);
      expect(doneRes.output[0]?.text).toBe("The auth middleware validates JWT signatures correctly.");
      const completedRec = pool.getByTaskId("sub-done-1");
      expect(completedRec?.status).toBe("completed");
      expect(completedRec?.result).toBe("The auth middleware validates JWT signatures correctly.");

      // 3. Resuming with SubmissionSettled { status: "unanswered", reason: "aborted" }
      //    marks the slot "cancelled"
      await pool.acquire({
        taskId: "sub-abort-1",
        callId: "call-abort-1",
        conversationId: "702",
        parentThreadId: "parent-thread-1",
        childThreadId: "child-thread-2",
        title: "Cancelled worker",
        prompt: "Long task",
      });
      const abortedRes = (await spawnTool.execute(
        { task: "Long task", title: "Cancelled worker" } as never,
        {
          taskId: "sub-abort-1",
          conversationId: "parent-conv-1",
          readSignal: async () => ({
            kind: "value",
            value: {
              id: 2,
              conversationId: 702,
              type: "input",
              status: "unanswered",
              reason: "aborted",
            },
          }),
        } as never,
        { abortSignal } as never,
      )) as { output: Array<{ type: string; text: string }> };

      expect(abortedRes.output[0]?.text).toBe("subagent_aborted");
      expect(pool.getByTaskId("sub-abort-1")?.status).toBe("cancelled");
    });
  });
});
