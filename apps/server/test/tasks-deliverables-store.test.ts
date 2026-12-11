import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Deliverables } from "../src/storage/Deliverables.js";
import { Tasks } from "../src/storage/Tasks.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { runtimeFor } from "./support/domain.js";

const testEnv = env as unknown as Env;

const inDo = (name: string, body: (domain: ReturnType<typeof runtimeFor>) => void | Promise<void>) => {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)) as DurableObjectStub<TockDO>;
  return runInDurableObject(stub, async (_instance, state) => body(runtimeFor(state)));
};

const failureOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) ? exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error : undefined;

describe("Tasks store", () => {
  it("treats a re-proposed title that differs only in case, spacing or end punctuation as the same task", async () => {
    await inDo("tasks-dedupe", (domain) => {
      const tasks = domain.runSync(Tasks);
      const first = domain.runSync(tasks.propose({ title: "Ship the release notes.", channelId: "c1" }));
      const again = domain.runSync(tasks.propose({ title: "  ship   THE release notes! ", channelId: "c1" }));
      const elsewhere = domain.runSync(tasks.propose({ title: "Ship the release notes", channelId: "c2" }));
      expect(again.id).toBe(first.id);
      expect(elsewhere.id).not.toBe(first.id);
      expect(domain.runSync(tasks.list({ channelId: "c1" }))).toHaveLength(1);
    });
  });

  it("refuses a blank title", async () => {
    await inDo("tasks-blank", (domain) => {
      const tasks = domain.runSync(Tasks);
      const exit = domain.runSync(Effect.exit(tasks.propose({ title: "   " })));
      expect(failureOf(exit)).toMatchObject({ _tag: "TaskInvalid", reason: "title_required" });
      expect(domain.runSync(tasks.list({ status: "all" }))).toHaveLength(0);
    });
  });

  it("lists every active task unless asked for fewer", async () => {
    await inDo("tasks-limit", (domain) => {
      const tasks = domain.runSync(Tasks);
      const titles = ["Draft the brief", "Book the venue", "Send the invites", "Order the food", "Print the badges"];
      for (const title of titles) domain.runSync(tasks.propose({ title }));
      expect(domain.runSync(tasks.list()).map((task) => task.title).sort()).toEqual([...titles].sort());
      expect(domain.runSync(tasks.list({ limit: 2 }))).toHaveLength(2);
    });
  });

  it("refuses an agent update to a missing task, a task the owner completed, or a status only the owner sets", async () => {
    await inDo("tasks-agent-update", (domain) => {
      const tasks = domain.runSync(Tasks);
      const missing = domain.runSync(Effect.exit(tasks.updateByAgent("nope", { summary: "x" })));
      expect(failureOf(missing)).toMatchObject({ _tag: "TaskNotFound", id: "nope" });
      const task = domain.runSync(tasks.propose({ title: "Write the doc" }));
      const ownerOnly = domain.runSync(Effect.exit(tasks.updateByAgent(task.id, { status: "completed" as never })));
      expect(failureOf(ownerOnly)).toMatchObject({ _tag: "TaskForbidden", reason: "agent_status" });
      domain.runSync(tasks.decideByOwner(task.id, "completed"));
      const completed = domain.runSync(Effect.exit(tasks.updateByAgent(task.id, { summary: "more" })));
      expect(failureOf(completed)).toMatchObject({ _tag: "TaskForbidden", reason: "completed_by_owner" });
      expect(domain.runSync(tasks.get(task.id))?.summary).toBe("");
    });
  });
});

describe("Tasks store, agent and owner moves", () => {
  it("saves an agent's update, suggestion and move", async () => {
    await inDo("tasks-agent-moves", (domain) => {
      const tasks = domain.runSync(Tasks);
      const task = domain.runSync(tasks.propose({ title: "Plan the offsite", channelId: "c1" }));
      domain.runSync(tasks.updateByAgent(task.id, { status: "working", description: "  Book a venue  " }));
      expect(domain.runSync(tasks.get(task.id))).toMatchObject({ status: "working", description: "Book a venue" });
      domain.runSync(tasks.suggestDone(task.id, "Venue booked"));
      expect(domain.runSync(tasks.get(task.id))).toMatchObject({ status: "suggested_done", summary: "Venue booked" });
      domain.runSync(tasks.move(task.id, "c2"));
      expect(domain.runSync(tasks.get(task.id))?.channelId).toBe("c2");
      expect(domain.runSync(tasks.list({ channelId: "c2" })).map((t) => t.id)).toEqual([task.id]);
    });
  });

  it("refuses to suggest done or move a missing task or one the owner completed", async () => {
    await inDo("tasks-agent-refusals", (domain) => {
      const tasks = domain.runSync(Tasks);
      expect(failureOf(domain.runSync(Effect.exit(tasks.suggestDone("gone", "done"))))).toMatchObject({ _tag: "TaskNotFound" });
      expect(failureOf(domain.runSync(Effect.exit(tasks.move("gone", "c2"))))).toMatchObject({ _tag: "TaskNotFound" });
      const task = domain.runSync(tasks.propose({ title: "Send invoices" }));
      domain.runSync(tasks.decideByOwner(task.id, "completed"));
      expect(failureOf(domain.runSync(Effect.exit(tasks.suggestDone(task.id, "again"))))).toMatchObject({ _tag: "TaskForbidden", reason: "completed_by_owner" });
      expect(failureOf(domain.runSync(Effect.exit(tasks.move(task.id, "c9"))))).toMatchObject({ _tag: "TaskForbidden", reason: "completed_by_owner" });
      expect(domain.runSync(tasks.get(task.id))).toMatchObject({ status: "completed", channelId: null });
    });
  });

  it("lets the owner decide any status, stamping completion, and refuses an unknown status or task", async () => {
    await inDo("tasks-owner", (domain) => {
      const tasks = domain.runSync(Tasks);
      const task = domain.runSync(tasks.propose({ title: "Renew the domain" }));
      const done = domain.runSync(tasks.decideByOwner(task.id, "completed"));
      expect(done.completedAt).toBe(done.updatedAt);
      const reopened = domain.runSync(tasks.decideByOwner(task.id, "to_do"));
      expect(reopened).toMatchObject({ status: "to_do", completedAt: null });
      expect(domain.runSync(tasks.get(task.id))).toMatchObject({ status: "to_do", completedAt: null });
      expect(failureOf(domain.runSync(Effect.exit(tasks.decideByOwner(task.id, "archived" as never))))).toMatchObject({
        _tag: "TaskInvalid",
        reason: "status",
        value: "archived",
      });
      expect(failureOf(domain.runSync(Effect.exit(tasks.decideByOwner("gone", "completed"))))).toMatchObject({ _tag: "TaskNotFound", id: "gone" });
    });
  });
});

describe("Deliverables store", () => {
  it("keeps every field it was published with", async () => {
    await inDo("deliverables-fields", (domain) => {
      const deliverables = domain.runSync(Deliverables);
      const published = domain.runSync(
        deliverables.publish({
          taskId: "task-1",
          channelId: "c1",
          kind: "file",
          refId: "file-9",
          title: "Quarterly report",
          summary: "Numbers for Q3",
          sources: ["https://example.test/a", "/workspace/q3.csv"],
        }),
      );
      const read = domain.runSync(deliverables.get(published.id));
      expect(read).toMatchObject({
        id: published.id,
        taskId: "task-1",
        channelId: "c1",
        kind: "file",
        refId: "file-9",
        title: "Quarterly report",
        summary: "Numbers for Q3",
        sources: ["https://example.test/a", "/workspace/q3.csv"],
      });
    });
  });

  it("lists every deliverable unless asked for fewer", async () => {
    await inDo("deliverables-limit", (domain) => {
      const deliverables = domain.runSync(Deliverables);
      const titles = ["Brief", "Budget", "Schedule", "Guest list", "Menu"];
      for (const title of titles) domain.runSync(deliverables.publish({ kind: "workspace", refId: `/workspace/${title}.md`, title }));
      expect(domain.runSync(deliverables.list()).map((d) => d.title).sort()).toEqual([...titles].sort());
      expect(domain.runSync(deliverables.list({ limit: 2 }))).toHaveLength(2);
    });
  });
});
