import { subagentsWith } from "./support/domain.js";
import * as Effect from "effect/Effect";
import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { freshGuards } from "./support/domain.js";

import { isWithinQuietHours } from "../src/automation/schedule.js";
import {
  HEARTBEAT_ROUTINE_ID,
  MORNING_BRIEF_ROUTINE_ID,
} from "../src/automation/routine-records.js";
import { nextLocalOccurrence } from "../src/automation/schedule.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const testEnv = env as unknown as Env;

describe("kiko backend", () => {
  it("responds healthy on /api/health", async () => {
    const res = await SELF.fetch("https://kiko.local/api/v1/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      protocol: 4,
      capabilities: { headless: false },
    });
  });

  it("enforces fail-closed auth when DEV_ALLOW_ANON is off", async () => {
    const { authenticateRequest } = await import("../src/security/runtime.js");
    const lockedEnv = { ...testEnv, DEV_ALLOW_ANON: "0", ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" };
    const result = await authenticateRequest(
      new Request("https://kiko.local/api/status"),
      lockedEnv,
    );
    expect(result).toEqual({ ok: false, reason: "access_not_configured" });
  });

  it("persists owner settings including configurable maxSubagents", async () => {
    // Legacy x-tock-owner header: still accepted as fallback after the rename.
    const res1 = await SELF.fetch("https://kiko.local/api/status", {
      headers: { "x-tock-owner": "settings@test" },
    });
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as { settings: { maxSubagents: number } };
    expect(body1.settings.maxSubagents).toBe(3);

    const res2 = await SELF.fetch("https://kiko.local/api/settings", {
      method: "PATCH",
      headers: { "x-kiko-owner": "settings@test", "content-type": "application/json" },
      body: JSON.stringify({ maxSubagents: 6 }),
    });
    expect(res2.status).toBe(200);
    const updated = (await res2.json()) as { maxSubagents: number };
    expect(updated.maxSubagents).toBe(6);
  });

  it("changes model and reasoning level mid-session without resetting the thread", async () => {
    const res = await SELF.fetch("https://kiko.local/api/sessions/1", {
      method: "PATCH",
      headers: { "x-kiko-owner": "switch@test", "content-type": "application/json" },
      body: JSON.stringify({ model: "opencode-go/deepseek-v4.1-flash", thinkingLevel: "high" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      sessionId: "1",
      model: { provider: "opencode-go", id: "deepseek-v4.1-flash" },
      thinkingLevel: "high",
    });

    const res2 = await SELF.fetch("https://kiko.local/api/sessions/1", {
      method: "PATCH",
      headers: { "x-kiko-owner": "switch@test", "content-type": "application/json" },
      body: JSON.stringify({ thinkingLevel: "off" }),
    });
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({ sessionId: "1", thinkingLevel: "off" });
  });

  it("lists built-in opencode-go models dynamically with per-model reasoning capabilities", async () => {
    const res = await SELF.fetch("https://kiko.local/api/models?provider=opencode-go", {
      headers: { "x-kiko-owner": "models@test" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      models: Array<{ provider: string; id: string; reasoning: boolean; thinkingLevels: string[] }>;
    };
    expect(body.models.length).toBeGreaterThan(0);
    expect(
      body.models.every((m) => Array.isArray(m.thinkingLevels) && m.thinkingLevels.length >= 1),
    ).toBe(true);
  });

  it("encrypts secrets in AES-256-GCM vault and never leaks plaintext metadata", async () => {
    const saveRes = await SELF.fetch("https://kiko.local/api/secrets", {
      method: "POST",
      headers: { "x-kiko-owner": "vault@test", "content-type": "application/json" },
      body: JSON.stringify({
        name: "github_pat",
        value: "ghp_super_secret_value_999",
        description: "GitHub token",
        scopes: "repo",
      }),
    });
    expect(saveRes.status).toBe(200);

    const listRes = await SELF.fetch("https://kiko.local/api/secrets", {
      headers: { "x-kiko-owner": "vault@test" },
    });
    const listBody = (await listRes.json()) as {
      secrets: Array<{ name: string; description: string }>;
    };
    expect(listBody.secrets).toHaveLength(1);
    expect(listBody.secrets[0]?.name).toBe("github_pat");
    expect(JSON.stringify(listBody)).not.toContain("ghp_super_secret_value_999");
  });

  it("serves uploaded files whose names hold line breaks, quotes, or non-Latin characters", async () => {
    const name = 'line\nbreak "quoted" 日本語.txt';
    const upRes = await SELF.fetch("https://kiko.local/api/files", {
      method: "POST",
      headers: {
        "x-kiko-owner": "names@test",
        "content-type": "text/plain",
        "x-file-name": encodeURIComponent(name),
      },
      body: "named",
    });
    expect(upRes.status).toBe(201);
    const meta = (await upRes.json()) as { id: string; name: string };
    expect(meta.name).toBe(name);

    const dlRes = await SELF.fetch(`https://kiko.local/api/files/${meta.id}`, {
      headers: { "x-kiko-owner": "names@test" },
    });
    expect(dlRes.status).toBe(200);
    expect(await dlRes.text()).toBe("named");
    expect(dlRes.headers.get("content-disposition")).toBe(
      `inline; filename="line_break _quoted_ ___.txt"; filename*=UTF-8''${encodeURIComponent(name)}`,
    );
  });

  it("uploads, lists, and reads files with SQLite fallback when R2 is unbound and inside codemode", async () => {
    const upRes = await SELF.fetch("https://kiko.local/api/files?name=notes.txt", {
      method: "POST",
      headers: { "x-kiko-owner": "files@test", "content-type": "text/plain" },
      body: "Hub Block launch checklist: 1. Ship kiko.",
    });
    expect(upRes.status).toBe(201);
    const meta = (await upRes.json()) as { id: string; name: string; storageKind: string };
    expect(meta.name).toBe("notes.txt");
    expect(meta.storageKind).toBe("sqlite");

    const dlRes = await SELF.fetch(`https://kiko.local/api/files/${meta.id}`, {
      headers: { "x-kiko-owner": "files@test" },
    });
    expect(dlRes.status).toBe(200);
    expect(await dlRes.text()).toBe("Hub Block launch checklist: 1. Ship kiko.");

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("files@test"));
    const cm = await stub.runCodemode(
      `
      const f = await kiko.readFile(id);
      const saved = await kiko.writeFile("out.txt", f.text.toUpperCase(), "text/plain");
      return { orig: f.name, savedId: saved.id };
      `,
      { id: meta.id },
    );
    expect(cm.ok).toBe(true);
    const parsed = JSON.parse(cm.valueJson ?? "{}") as { orig: string; savedId: string };
    expect(parsed.orig).toBe("notes.txt");
    expect(parsed.savedId.length).toBeGreaterThan(10);
  });

  it("installs and lists skills via direct SKILL.md upsert", async () => {
    const res = await SELF.fetch("https://kiko.local/api/skills", {
      method: "POST",
      headers: { "x-kiko-owner": "skills@test", "content-type": "application/json" },
      body: JSON.stringify({
        bodyMd:
          "---\nname: linear-api\ndescription: Manage Linear issues over REST\n---\n# Linear API\nUse http_request.",
      }),
    });
    expect(res.status).toBe(201);
    const saved = (await res.json()) as { name: string; description: string };
    expect(saved.name).toBe("linear-api");
    expect(saved.description).toBe("Manage Linear issues over REST");

    const listRes = await SELF.fetch("https://kiko.local/api/skills", {
      headers: { "x-kiko-owner": "skills@test" },
    });
    const listBody = (await listRes.json()) as { skills: Array<{ name: string }> };
    expect(listBody.skills.map((s) => s.name)).toContain("linear-api");
  });

  it("filters webhooks deterministically via /workspace scripts and routes to target channel", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("hooks@test"));
    await stub.setSecret("webhook_gh", "hook-secret-123");
    await stub.runCodemode(
      `await kiko.fsWrite("/workspace/scripts/only-main-push.ts", 'return { pass: payload.ref === "refs/heads/main", summary: "Push to main by " + payload.pusher };');`,
    );

    const skipRes = await stub.handleWebhook(
      "gh",
      "hook-secret-123",
      { ref: "refs/heads/dev", pusher: "bot" },
      "only-main-push",
    );
    expect(skipRes).toEqual({ accepted: true, filtered: true });

    const passRes = await stub.handleWebhook(
      "gh",
      "hook-secret-123",
      { ref: "refs/heads/main", pusher: "keyur" },
      "only-main-push",
      "channel-finance",
    );
    expect(passRes).toEqual({ accepted: true, filtered: false, channelId: "channel-finance" });

    const missingFilterRes = await stub.handleWebhook(
      "gh",
      "hook-secret-123",
      { ref: "refs/heads/main" },
      "nonexistent-filter",
      "channel-finance",
    );
    expect(missingFilterRes).toEqual({
      accepted: true,
      filtered: true,
      error: "webhook_filter_not_found:nonexistent-filter",
    });
  });

  it("provides unified cross-thread FTS5 memory via batched writes", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("memory@test"));
    const write1 = await stub.writeMemory({
      coreContent: "User manages Hub Block content tasks every Tuesday.",
      addItems: [
        {
          kind: "fact",
          content: "Hub Block newsletter ships on Tuesdays with 3 founder spotlights",
        },
        { kind: "preference", content: "Prefer Bun and tsgo over npm and tsc" },
      ],
    });
    expect(write1.addedIds).toHaveLength(2);

    const hits = await stub.searchMemory("Hub Block newsletter", 5);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]?.content).toContain("Hub Block");

    const ctx = await stub.renderAutoContext("Hub Block");
    expect(ctx).toContain("Core Memory");
    expect(ctx).toContain("Relevant Memory");
  });

  it("runs zero-LLM djs watch routines and only wakes the model when state changes", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("watch@test"));
    const r1 = await stub.upsertRoutine({
      name: "repo-watch",
      schedule: "600",
      scheduleType: "interval",
      prompt: "Notify user about new commits",
      checkScript: `return { sha: "empty" };`,
      quietIfUnchanged: true,
      enabled: true,
    });

    const first = await stub.triggerRoutineNow(r1.id);
    expect(first).toMatchObject({ ran: true, skippedUnchanged: true, wokeModel: false });

    const second = await stub.triggerRoutineNow(r1.id);
    expect(second).toMatchObject({ ran: true, skippedUnchanged: true, wokeModel: false });

    const r2 = await stub.upsertRoutine({
      id: r1.id,
      name: "repo-watch",
      schedule: "600",
      scheduleType: "interval",
      prompt: "Notify user about new commits",
      checkScript: `return { sha: "9423388" };`,
      quietIfUnchanged: true,
      enabled: true,
    });

    const third = await stub.triggerRoutineNow(r1.id);
    expect(third).toMatchObject({ ran: true, skippedUnchanged: false, wokeModel: true });

    const scheduled = await runInDurableObject(stub, async (instance) =>
      (await instance.scheduler.list()).map((job) => job.id),
    );
    expect(scheduled).toContain(r2.schedulerJobId);
  });

  it("executes TypeScript codemode inside @earendil-works/djs WASM sandbox with memory access and fuel caps", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("djs@test"));
    await stub.writeMemory({
      addItems: [{ kind: "fact", content: "Project kiko runs on Cloudflare Workers Free Plan" }],
    });

    const okRun = await stub.runCodemode(
      `
      const items: Array<{ content: string }> = await kiko.memorySearch("Cloudflare Free Plan", 3);
      const count: number = items.length;
      console.log("found", count);
      return { count, first: items[0]?.content ?? null };
      `,
    );
    if (!okRun.ok) throw new Error("DJS_ERR: " + okRun.error);
    expect(okRun.ok).toBe(true);
    const parsed = JSON.parse(okRun.valueJson ?? "{}") as { count: number; first: string };
    expect(parsed.count).toBeGreaterThanOrEqual(1);
    expect(parsed.first).toContain("Cloudflare Workers Free Plan");
    expect(okRun.logs[0]).toBe("found 1");

    const fuelRun = await stub.runCodemode(`let x = 0; while (true) { x++; } return x;`);
    expect(fuelRun.ok).toBe(false);
    expect(fuelRun.error?.toLowerCase()).toContain("fuel");
  });

  it("enforces durable subagent concurrency limits and loop/subrequest guards", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("subagent@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { pool } = subagentsWith(state, 2);
      await pool.acquire({ taskId: "t1", conversationId: "c1" });
      await pool.acquire({ taskId: "t2", conversationId: "c2" });
      expect(pool.runningCount()).toBe(2);

      let t3Acquired = false;
      const p3 = pool.acquire({ taskId: "t3", conversationId: "c3" }).then(() => {
        t3Acquired = true;
      });
      await new Promise((r) => setTimeout(r, 10));
      expect(t3Acquired).toBe(false);

      pool.release("t1");
      await p3;
      expect(t3Acquired).toBe(true);
      expect(pool.runningCount()).toBe(2);

      const afterRestart = subagentsWith(state).pool;
      expect(afterRestart.runningCount()).toBe(2);
      afterRestart.release("t2");
      afterRestart.release("t3");
      expect(afterRestart.runningCount()).toBe(0);
    });

    const guards = freshGuards({ maxConsecutiveIdentical: 2, maxSubrequestsPerSlice: 3 });
    expect(Effect.runSync(guards.checkLoop("s1", "mcp_call", { a: 1 })).blocked).toBe(false);
    expect(Effect.runSync(guards.checkLoop("s1", "mcp_call", { a: 1 })).blocked).toBe(false);
    expect(Effect.runSync(guards.checkLoop("s1", "mcp_call", { a: 1 })).blocked).toBe(true);

    expect(Effect.runSync(guards.recordSubrequest(2)).allowed).toBe(true);
    expect(Effect.runSync(guards.recordSubrequest(2)).allowed).toBe(false);
  });

  it("evaluates quiet hours across timezones and computes DST-safe local morning brief times", () => {
    // 2026-11-25 18:00 UTC = 23:30 Asia/Kolkata
    const lateIst = new Date("2026-11-25T18:00:00Z");
    expect(isWithinQuietHours(lateIst, "Asia/Kolkata", "23:00", "07:30")).toBe(true);
    expect(isWithinQuietHours(lateIst, "UTC", "23:00", "07:30")).toBe(false);
    expect(isWithinQuietHours(lateIst, "UTC", "17:00", "19:00")).toBe(true);
    expect(isWithinQuietHours(lateIst, "UTC", null, null)).toBe(false);

    expect(nextLocalOccurrence("08:00", "Asia/Kolkata", lateIst).toISOString()).toBe(
      "2026-11-26T02:30:00.000Z",
    );
    expect(nextLocalOccurrence("08:00", "UTC", lateIst).toISOString()).toBe(
      "2026-11-26T08:00:00.000Z",
    );
  });

  it("gates notifications during quiet hours, lets urgent break through, and flushes digest", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("proactive-quiet@test"));
    // Set an always-active 23h59m quiet window around current UTC minute
    const now = new Date();
    const curMin = now.getUTCHours() * 60 + now.getUTCMinutes();
    const startMin = (curMin + 1430) % 1440; // 10 mins ago
    const endMin = (curMin + 60) % 1440; // 60 mins ahead
    const fmt = (m: number) =>
      `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    await stub.updateSettings({
      timezone: "UTC",
      quietHoursStart: fmt(startMin),
      quietHoursEnd: fmt(endMin),
    });

    const lowRes = await stub.notifyOwnerNow("FYI", "Non-urgent update", "low");
    expect(lowRes).toEqual({ delivered: false, queued: true, urgency: "low" });

    const normalRes = await stub.notifyOwnerNow("Summary", "Normal update", "normal");
    expect(normalRes).toEqual({ delivered: false, queued: true, urgency: "normal" });

    const urgentRes = await stub.notifyOwnerNow("Prod Down", "Immediate alert", "urgent");
    expect(urgentRes).toEqual({ delivered: true, queued: false, urgency: "urgent" });

    const queued = await stub.listQueuedNotifications();
    expect(queued.length).toBe(2);
    expect(queued[0]!.title).toBe("FYI");
    expect(queued[1]!.title).toBe("Summary");

    const flushed = await stub.flushQueuedNotifications();
    expect(flushed.flushed).toBe(2);
    expect((await stub.listQueuedNotifications()).length).toBe(0);
  });

  it("syncs built-in Ambient Heartbeat and Morning Brief routines with settings", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("proactive-builtins@test"));
    await stub.updateSettings({
      timezone: "Asia/Kolkata",
      proactiveHeartbeat: true,
      morningBriefTime: "08:00",
    });
    const synced = await stub.syncProactiveRoutines();
    expect(synced.heartbeat.id).toBe(HEARTBEAT_ROUTINE_ID);
    expect(synced.heartbeat.enabled).toBe(true);
    expect(synced.heartbeat.schedule).toBe("0 */3 * * *");
    expect(synced.heartbeat.schedulerJobId).toBeTruthy();

    expect(synced.morningBrief.id).toBe(MORNING_BRIEF_ROUTINE_ID);
    expect(synced.morningBrief.enabled).toBe(true);
    expect(synced.morningBrief.scheduleType).toBe("daily");
    expect(synced.morningBrief.schedule).toBe("08:00");
    expect(synced.morningBrief.schedulerJobId).toBeTruthy();

    const syncedAgain = await stub.syncProactiveRoutines();
    expect(syncedAgain.heartbeat.schedulerJobId).toBe(synced.heartbeat.schedulerJobId);
    expect(syncedAgain.morningBrief.schedulerJobId).toBe(synced.morningBrief.schedulerJobId);

    await stub.updateSettings({ proactiveHeartbeat: false });
    const paused = await stub.syncProactiveRoutines();
    expect(paused.heartbeat.enabled).toBe(false);
    expect(paused.heartbeat.schedulerJobId).toBeNull();
    expect(paused.morningBrief.enabled).toBe(false);
    expect(paused.morningBrief.schedulerJobId).toBeNull();
  });
});
