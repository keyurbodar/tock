import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Tasks } from "../src/storage/Tasks.js";
import type { Deliverables } from "../src/storage/Deliverables.js";
import type { Memory } from "../src/memory/Memory.js";
import type { Settings } from "../src/storage/Settings.js";
import type { DomainRuntime } from "../src/platform/DomainRuntime.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const testEnv = env as unknown as Env;

describe("Claude Duet architecture: tasks, deliverables, topics", () => {
  it("enforces owner-only task completion, deliverables, and memory topics", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("duet-arch@test"));
    await runInDurableObject(stub, async (instance) => {
      const { tasks, deliverables, memory, settingsStore, domain } = instance as unknown as {
        tasks: Tasks["Service"];
        deliverables: Deliverables["Service"];
        memory: Memory["Service"];
        settingsStore: Settings["Service"];
        domain: DomainRuntime;
      };

      const t1 = domain.runSync(tasks.propose({
        title: "Prepare Q4 invoice follow-ups",
        description: "Find unpaid invoices and draft reminders",
        channelId: "ch-finance",
      }));
      expect(t1.status).toBe("proposed");
      expect(domain.runSync(tasks.propose({ title: "prepare q4 invoice follow-ups!", channelId: "ch-finance" })).id).toBe(t1.id);

      const suggested = domain.runSync(tasks.suggestDone(t1.id, "Drafted 3 reminders in /workspace/drafts.md"));
      expect(suggested.status).toBe("suggested_done");
      expect(() =>
        domain.runSync(tasks.updateByAgent(t1.id, { status: "completed" as unknown as "working" })),
      ).toThrow("task_status_forbidden_for_agent");

      const closed = domain.runSync(tasks.decideByOwner(t1.id, "completed"));
      expect(closed.status).toBe("completed");
      expect(closed.completedAt).toBeTypeOf("number");
      expect(() => domain.runSync(tasks.updateByAgent(t1.id, { status: "working" }))).toThrow("task_already_completed_by_owner");

      const del = domain.runSync(deliverables.publish({
        taskId: t1.id,
        channelId: "ch-finance",
        kind: "workspace",
        refId: "/workspace/q4-brief.md",
        title: "Q4 Invoice Brief",
        summary: "3 unpaid invoices totaling $12,400",
        sources: ["stripe:inv_101", "email:msg_42"],
      }));
      expect(del.sources).toEqual(["stripe:inv_101", "email:msg_42"]);
      expect(domain.runSync(deliverables.list({ taskId: t1.id }))).toHaveLength(1);

      domain.runSync(memory.applyBatch({
        addItems: [
          { kind: "preference", topic: "preferences", content: "Prefers bullet summaries" },
          { kind: "fact", topic: "people", content: "Alex leads design" },
        ],
      }));
      const topics = domain.runSync(memory.listTopics());
      expect(topics.map((g) => g.topic)).toContain("preferences");
      expect(topics.map((g) => g.topic)).toContain("people");
      expect(domain.runSync(memory.deleteTopic("people"))).toBe(1);
      expect(domain.runSync(memory.listTopics()).map((g) => g.topic)).not.toContain("people");

      expect(domain.runSync(settingsStore.get()).memoryPaused).toBe(false);
      expect(domain.runSync(settingsStore.update({ memoryPaused: true })).memoryPaused).toBe(true);
    });
  });
});
