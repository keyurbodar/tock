import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { isOutgoingTool, scanTier1Sensitive } from "../src/duet/safety.js";
import type { TaskStore } from "../src/duet/tasks.js";
import type { ApprovalQueue } from "../src/duet/approvals.js";
import type { DeliverableStore } from "../src/duet/deliverables.js";
import type { UnifiedMemory } from "../src/memory/memory.js";
import type { SettingsStore } from "../src/persistence/settings.js";
import type { Env } from "../src/types.js";

const testEnv = env as unknown as Env;

describe("Claude Duet architecture: tasks, non-blocking approvals, safety, deliverables, topics", () => {
  it("detects Tier-1 sensitive data deterministically and gates outgoing tools", () => {
    expect(isOutgoingTool("send_email", {})).toBe(true);
    expect(isOutgoingTool("http_request", { method: "GET" })).toBe(false);
    expect(isOutgoingTool("http_request", { method: "POST" })).toBe(true);
    expect(isOutgoingTool("memory_search", {})).toBe(false);

    expect(scanTier1Sensitive("Card 4532 0151 1283 0366").map((f) => f.kind)).toContain("credit_card");
    expect(scanTier1Sensitive("SSN 123-45-6789").map((f) => f.kind)).toContain("ssn");
    expect(scanTier1Sensitive("-----BEGIN PRIVATE KEY-----\nabc").map((f) => f.kind)).toContain("private_key");
    expect(scanTier1Sensitive("token ghp_1234567890abcdefghij1234").map((f) => f.kind)).toContain("api_token");
    expect(scanTier1Sensitive("Quarterly revenue grew 18% YoY.")).toEqual([]);
  });

  it("enforces owner-only task completion, non-blocking approvals, deliverables, and memory topics", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("duet-arch@test"));
    await runInDurableObject(stub, async (instance) => {
      const { tasks, approvals, deliverables, memory, settingsStore } = instance as unknown as {
        tasks: TaskStore;
        approvals: ApprovalQueue;
        deliverables: DeliverableStore;
        memory: UnifiedMemory;
        settingsStore: SettingsStore;
      };

      const t1 = tasks.propose({
        title: "Prepare Q4 invoice follow-ups",
        description: "Find unpaid invoices and draft reminders",
        channelId: "ch-finance",
      });
      expect(t1.status).toBe("proposed");
      expect(tasks.propose({ title: "prepare q4 invoice follow-ups!", channelId: "ch-finance" }).id).toBe(t1.id);

      const suggested = tasks.suggestDone(t1.id, "Drafted 3 reminders in /workspace/drafts.md");
      expect(suggested.status).toBe("suggested_done");
      expect(() =>
        tasks.updateByAgent(t1.id, { status: "completed" as unknown as "working" }),
      ).toThrow("task_status_forbidden_for_agent");

      const closed = tasks.decideByOwner(t1.id, "completed");
      expect(closed.status).toBe("completed");
      expect(closed.completedAt).toBeTypeOf("number");
      expect(() => tasks.updateByAgent(t1.id, { status: "working" })).toThrow("task_already_completed_by_owner");

      const action = approvals.propose({
        taskId: t1.id,
        channelId: "ch-finance",
        tool: "send_email",
        destination: "vendor@acme.example",
        recipients: ["vendor@acme.example"],
        summary: "Send Q4 reminder",
        args: { to: "vendor@acme.example", subject: "Reminder", body: "Please pay invoice #42" },
      });
      expect(approvals.list({ status: "pending" })).toHaveLength(1);
      const rejected = await instance.decidePendingAction(action.id, "reject");
      expect(rejected.status).toBe("rejected");
      expect(approvals.list({ status: "pending" })).toHaveLength(0);

      const del = deliverables.publish({
        taskId: t1.id,
        channelId: "ch-finance",
        kind: "workspace",
        refId: "/workspace/q4-brief.md",
        title: "Q4 Invoice Brief",
        summary: "3 unpaid invoices totaling $12,400",
        sources: ["stripe:inv_101", "email:msg_42"],
      });
      expect(del.sources).toEqual(["stripe:inv_101", "email:msg_42"]);
      expect(deliverables.list({ taskId: t1.id })).toHaveLength(1);

      memory.applyBatch({
        addItems: [
          { kind: "preference", topic: "preferences", content: "Prefers bullet summaries" },
          { kind: "fact", topic: "people", content: "Alex leads design" },
        ],
      });
      const topics = memory.listTopics();
      expect(topics.map((g) => g.topic)).toContain("preferences");
      expect(topics.map((g) => g.topic)).toContain("people");
      expect(memory.deleteTopic("people")).toBe(1);
      expect(memory.listTopics().map((g) => g.topic)).not.toContain("people");

      expect(settingsStore.get().memoryPaused).toBe(false);
      expect(settingsStore.update({ memoryPaused: true }).memoryPaused).toBe(true);
    });
  });
});
