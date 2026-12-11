import type { Workspace } from "../src/files/Workspace.js";
import type { Settings } from "../src/storage/Settings.js";
import type { DomainRuntime } from "../src/platform/DomainRuntime.js";
import type { Tasks } from "../src/storage/Tasks.js";
import type { Skills } from "../src/memory/Skills.js";
import type { Deliverables } from "../src/storage/Deliverables.js";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { AppEvent, DomainChangedPayload } from "@kiko/protocol";
import type { TockDO } from "../src/do/index.js";
import { connect } from "./support/rpc.js";

function domainChanges(events: readonly AppEvent[]): DomainChangedPayload[] {
  return events
    .filter((ev): ev is Extract<AppEvent, { event: "domain.changed" }> => ev.event === "domain.changed")
    .map((ev) => ev.payload);
}

describe("store-owned domain.changed live sync", () => {
  it("broadcasts domain.changed to sibling tabs across workspace, files, routines, threads, tasks, deliverables, skills, and settings", async () => {
    const owner = "domain-sync-multitab@test";
    const tabA = await connect(owner);
    const tabB = await connect(owner);
    // Ensure tabB's events.subscribe frame has been registered on the DO before tabA mutates.
    await tabB.until(
      async () =>
        runInDurableObject(tabB.stub, (instance: TockDO) => {
          const ctx = (instance as unknown as { ctx: DurableObjectState }).ctx;
          return ctx.getWebSockets().length >= 2 ? true : undefined;
        }),
      "both WebSockets connected",
    );
    await tabB.call("session.list");

    try {
      // 1. Thread create + delete over RPC -> Tab B sees threads upsert & delete.
      const threadId = crypto.randomUUID();
      await tabA.call("session.create", { threadId, title: "Live Sync Channel" });
      await tabB.until(
        () =>
          domainChanges(tabB.events).find(
            (ev) => ev.domain === "threads" && ev.action === "upsert" && ev.id === threadId,
          ),
        "threads upsert on session.create",
      );

      // 2. Routine upsert + delete over RPC -> Tab B sees schedules upsert & delete.
      const createdRoutine = await tabA.call("routine.upsert", {
        routine: {
          name: "Hourly Check",
          schedule: "3600",
          scheduleType: "interval",
          prompt: "Check status",
          checkScript: null,
          quietIfUnchanged: false,
          enabled: false,
          channelId: threadId,
        },
      });
      const routineId = (createdRoutine as { id: string }).id;
      await tabB.until(
        () =>
          domainChanges(tabB.events).find(
            (ev) => ev.domain === "schedules" && ev.action === "upsert" && ev.id === routineId,
          ),
        "schedules upsert on routine.upsert",
      );

      await tabA.call("routine.delete", { routineId });
      await tabB.until(
        () =>
          domainChanges(tabB.events).find(
            (ev) => ev.domain === "schedules" && ev.action === "delete" && ev.id === routineId,
          ),
        "schedules delete on routine.delete",
      );

      // 3. Direct store writes (matching codemode, Pi tools, HTTP uploads, webhooks) -> Tab B sees every domain!
      const ids = await runInDurableObject(tabA.stub, async (instance: TockDO) => {
        const inner = instance as unknown as {
          workspace: Workspace["Service"];
          files: {
            put(name: string, mime: string, bytes: Uint8Array, sessionId?: string | null): Promise<{ id: string }>;
            delete(id: string): Promise<boolean>;
          };
          tasks: Tasks["Service"];
          deliverables: Deliverables["Service"];
          skills: Skills["Service"];
          settingsStore: Settings["Service"];
          domain: DomainRuntime;
        };

        // Scratch writes must stay silent; real workspace writes must broadcast.
        inner.domain.runSync(inner.workspace.write("/workspace/.scratch/internal-tmp.txt", "scratch"));
        inner.domain.runSync(inner.workspace.write("/workspace/notes/roadmap.md", "# Roadmap\nLive!"));
        inner.domain.runSync(inner.workspace.delete("/workspace/notes/roadmap.md"));

        const uploaded = await inner.files.put(
          "report.txt",
          "text/plain",
          new TextEncoder().encode("hello file"),
          threadId,
        );
        await inner.files.delete(uploaded.id);

        const task = inner.domain.runSync(inner.tasks.propose({ title: "Verify live sync", channelId: threadId }));
        inner.domain.runSync(inner.tasks.delete(task.id));

        const deliv = inner.domain.runSync(inner.deliverables.publish({
          kind: "workspace",
          refId: "/workspace/notes/roadmap.md",
          title: "Roadmap Doc",
          channelId: threadId,
        }));
        inner.domain.runSync(inner.deliverables.delete(deliv.id));

        inner.domain.runSync(inner.skills.upsert({ name: "sync-skill", bodyMd: "# Skill" }));
        inner.domain.runSync(inner.skills.delete("sync-skill"));

        inner.domain.runSync(inner.settingsStore.update({ timezone: "America/Los_Angeles" }));

        return { fileId: uploaded.id, taskId: task.id, deliverableId: deliv.id };
      });

      await tabB.until(
        () =>
          domainChanges(tabB.events).find(
            (ev) => ev.domain === "settings" && ev.action === "upsert",
          ),
        "settings upsert delivered to Tab B",
      );

      const seen = domainChanges(tabB.events);
      expect(seen.some((ev) => ev.domain === "workspace" && ev.id === "/workspace/.scratch/internal-tmp.txt")).toBe(false);
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "workspace", action: "upsert", id: "/workspace/notes/roadmap.md" }),
      );
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "workspace", action: "delete", id: "/workspace/notes/roadmap.md" }),
      );
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "files", action: "upsert", id: ids.fileId }),
      );
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "files", action: "delete", id: ids.fileId }),
      );
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "tasks", action: "upsert", id: ids.taskId }),
      );
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "tasks", action: "delete", id: ids.taskId }),
      );
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "deliverables", action: "upsert", id: ids.deliverableId }),
      );
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "deliverables", action: "delete", id: ids.deliverableId }),
      );
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "skills", action: "upsert", id: "sync-skill" }),
      );
      expect(seen).toContainEqual(
        expect.objectContaining({ domain: "skills", action: "delete", id: "sync-skill" }),
      );

      // 4. Thread delete over RPC -> Tab B sees threads delete.
      await tabA.call("thread.delete", { threadId });
      await tabB.until(
        () =>
          domainChanges(tabB.events).find(
            (ev) => ev.domain === "threads" && ev.action === "delete" && ev.id === threadId,
          ),
        "threads delete on thread.delete",
      );
    } finally {
      tabA.close();
      tabB.close();
    }
  }, 30_000);
});
