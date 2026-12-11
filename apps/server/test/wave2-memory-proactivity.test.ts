import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { domainOf } from "./support/domain.js";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type MutableModels,
} from "@earendil-works/pi-ai";
import { ROOT_SESSION } from "agents/harness/pi";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import * as memoryModule from "../src/memory/store.js";
import { createProviderEmbedder, type UnifiedMemory } from "../src/memory/store.js";
import { createVaultCredentialStore } from "../src/runtime/models.js";
import type { Vault } from "../src/storage/Vault.js";
import { assembleMorningBriefSnapshot } from "../src/automation/routine-runner.js";
import { MORNING_BRIEF_ROUTINE_ID, type RoutineStore } from "../src/automation/routines.js";
import { resolveFollowupWhen } from "../src/automation/schedule.js";
import type { PushNotifier } from "../src/automation/push.js";
import type { Tasks } from "../src/storage/Tasks.js";
import type { DomainRuntime } from "../src/platform/DomainRuntime.js";
import type { EmailStore } from "../src/channels/email.js";
import type { WebhookStore } from "../src/automation/webhooks.js";
import type { TockDO } from "../src/do/index.js";

const testEnv = env as unknown as Env;

describe("Workstream W7: pi-ai Memory Intelligence, Smart Reminders & Zero-Noise Morning Brief", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("removes WorkersAiBinding and createWorkersAiEmbedder completely", () => {
    type EnvHasAiBinding = "AI" extends keyof Env ? true : false;
    const envHasAi: EnvHasAiBinding = false;
    expect(envHasAi).toBe(false);
    expect("createWorkersAiEmbedder" in memoryModule).toBe(false);
    expect("createProviderEmbedder" in memoryModule).toBe(true);
  });

  it("matches conceptual queries via pi-ai FTS5 keywords with zero embedder", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w7-piai-keywords@test"));
    await runInDurableObject(stub, async (instance) => {
      const { memory } = instance as unknown as { memory: UnifiedMemory };
      expect(memory.hasEmbedder()).toBe(false);

      const faux = fauxProvider();
      const models = createModels();
      models.setProvider(faux.provider);
      faux.setResponses([
        fauxAssistantMessage(
          JSON.stringify({
            addItems: [
              {
                kind: "preference",
                topic: "preferences",
                content: "Orders an oat milk cortado every morning",
                keywords: "coffee, usual, drink order, espresso, morning drink",
                scope: "global",
              },
              {
                kind: "fact",
                topic: "projects",
                content: "Deploys backend services on Cloudflare Workers",
                keywords: "hosting, edge runtime, serverless, cloud infra",
                scope: "global",
              },
            ],
          }),
        ),
      ]);

      const result = await memory.consolidateWithModel(
        models,
        faux.getModel(),
        "sess-kw",
        "User: My usual morning order is an oat milk cortado.",
      );
      expect(result.updated).toBe(true);
      expect(result.addedFacts).toBe(2);

      const coffeeHits = memory.search("my usual coffee", 5);
      expect(coffeeHits).toHaveLength(1);
      expect(coffeeHits[0]?.content).toBe("Orders an oat milk cortado every morning");
      expect(coffeeHits[0]?.keywords).toContain("drink order");

      const recallBlock = await memory.renderQueryRecallHybrid("serverless hosting", 5);
      expect(recallBlock).toContain("## Relevant Memory");
      expect(recallBlock).toContain("Deploys backend services on Cloudflare Workers");
    });
  });

  it("migrates legacy V1 memory tables to include keywords and rebuilds FTS5 cleanly", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w7-schema-v1-upgrade@test"));
    await runInDurableObject(stub, async (instance, state) => {
      const { memory } = instance as unknown as { memory: UnifiedMemory };
      const sql = state.storage.sql;

      sql.exec(`DROP TABLE IF EXISTS tock_memory_fts`);
      sql.exec(`DROP TABLE IF EXISTS tock_memory_items`);
      sql.exec(`
        CREATE TABLE tock_memory_items (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          topic TEXT NOT NULL DEFAULT 'other',
          content TEXT NOT NULL,
          source_session_id TEXT,
          channel_id TEXT,
          superseded_by TEXT,
          embedding BLOB,
          created_at INTEGER NOT NULL
        )
      `);
      sql.exec(`
        CREATE VIRTUAL TABLE tock_memory_fts USING fts5(
          id UNINDEXED,
          content,
          tokenize='porter unicode61'
        )
      `);
      sql.exec(
        `INSERT INTO tock_memory_items (id, kind, topic, content, source_session_id, channel_id, superseded_by, embedding, created_at)
         VALUES ('legacy-1', 'fact', 'projects', 'Legacy alpha note', NULL, NULL, NULL, NULL, 1000)`,
      );
      sql.exec(`INSERT INTO tock_memory_fts (id, content) VALUES ('legacy-1', 'Legacy alpha note')`);
      sql.exec(`UPDATE tock_meta SET value = '1' WHERE key = 'schema_version'`);


      const legacyHits = memory.search("Legacy alpha", 5);
      expect(legacyHits.map((item) => item.id)).toEqual(["legacy-1"]);

      memory.applyBatch({
        addItems: [
          {
            kind: "preference",
            topic: "preferences",
            content: "Prefers dark roast pour-over",
            keywords: "coffee, brew, caffeine",
          },
        ],
      });
      const kwHits = memory.search("caffeine brew", 5);
      expect(kwHits).toHaveLength(1);
      expect(kwHits[0]?.content).toBe("Prefers dark roast pour-over");
    });
  });

  it("passes existing active fact IDs into consolidation and supersedes contradicted facts", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w7-supersede@test"));
    await runInDurableObject(stub, async (instance, state) => {
      const { memory } = instance as unknown as { memory: UnifiedMemory };

      const initial = memory.applyBatch({
        addItems: [
          {
            kind: "fact",
            topic: "projects",
            content: "Project Helios deadline is Tuesday",
            keywords: "helios, deadline, launch date, schedule",
          },
          {
            kind: "fact",
            topic: "people",
            content: "Maya leads security review",
            keywords: "security, reviewer, appsec",
          },
        ],
      });
      const oldDeadlineId = initial.addedIds[0]!;
      const mayaId = initial.addedIds[1]!;

      const faux = fauxProvider();
      const models = createModels();
      models.setProvider(faux.provider);
      faux.setResponses([
        fauxAssistantMessage(
          JSON.stringify({
            addItems: [
              {
                kind: "fact",
                topic: "projects",
                content: "Project Helios deadline moved to Friday",
                keywords: "helios, deadline, launch date, schedule",
                scope: "global",
                supersedesId: oldDeadlineId,
              },
            ],
          }),
        ),
      ]);

      const spy = vi.spyOn(models, "completeSimple");
      const res = await memory.consolidateWithModel(
        models,
        faux.getModel(),
        "sess-helios",
        "User: Actually Project Helios deadline moved from Tuesday to Friday.",
      );
      expect(res.addedFacts).toBe(1);

      expect(spy).toHaveBeenCalledTimes(1);
      const sentContext = spy.mock.calls[0]?.[1];
      const userMessage = sentContext?.messages[0]?.content;
      const promptText = typeof userMessage === "string" ? userMessage : "";
      expect(promptText).toContain(`[id:${oldDeadlineId}]`);
      expect(promptText).toContain(`[id:${mayaId}]`);
      expect(promptText).toContain("Project Helios deadline is Tuesday");

      const hits = memory.search("helios deadline", 10);
      expect(hits).toHaveLength(1);
      expect(hits[0]?.content).toBe("Project Helios deadline moved to Friday");

      const oldRow = state.storage.sql
        .exec<{ superseded_by: string | null }>(
          `SELECT superseded_by FROM tock_memory_items WHERE id = ?`,
          oldDeadlineId,
        )
        .one();
      expect(oldRow.superseded_by).toBe(hits[0]?.id);
    });
  });

  it("creates Vault-backed provider embedder when configured and fails loudly on errors", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w7-provider-embedder@test"));
    await runInDurableObject(stub, async (instance) => {
      const { vault, memory } = instance as unknown as {
        vault: Vault["Service"];
        memory: UnifiedMemory;
      };
      const credentials = createVaultCredentialStore(domainOf(instance), vault);

      expect(createProviderEmbedder(credentials, {})).toBeNull();

      const missingKeyEmbedder = createProviderEmbedder(credentials, {
        EMBEDDING_MODEL: "text-embedding-3-small",
      });
      expect(missingKeyEmbedder).not.toBeNull();
      await expect(missingKeyEmbedder!(["hello"])).rejects.toThrow(
        "embedding_credential_missing:openai",
      );

      await domainOf(instance).runPromise(vault.set("llm:openai", "sk-vault-openai-embed", "OpenAI key", "llm"));

      const calls: Array<{ url: string; auth: string | null; body: unknown }> = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const headers = new Headers(init?.headers);
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
        calls.push({ url, auth: headers.get("authorization"), body });

        if (url.includes("fail.local")) {
          return new Response("upstream overloaded", { status: 503 });
        }
        const texts = (body as { input: string[] }).input;
        return Response.json({
          data: texts.map((t, index) => ({
            index,
            embedding: t.toLowerCase().includes("caffeine") || t.toLowerCase().includes("espresso")
              ? [1, 0, 0]
              : [0, 1, 0],
          })),
        });
      });

      const openaiEmbedder = createProviderEmbedder(credentials, {
        EMBEDDING_MODEL: "openai/text-embedding-3-small",
      })!;
      memory.setEmbedder(openaiEmbedder);
      expect(memory.hasEmbedder()).toBe(true);

      await memory.applyBatchWithEmbeddings({
        addItems: [
          { kind: "preference", topic: "preferences", content: "Pulls double espresso at 7am" },
          { kind: "fact", topic: "projects", content: "Monitors Postgres replica lag" },
        ],
      });

      const recall = await memory.renderQueryRecallHybrid("caffeine habit", 2);
      expect(recall).toContain("Pulls double espresso at 7am");
      expect(calls[0]?.url).toBe("https://api.openai.com/v1/embeddings");
      expect(calls[0]?.auth).toBe("Bearer sk-vault-openai-embed");
      expect(calls[0]?.body).toEqual({
        model: "text-embedding-3-small",
        input: ["Pulls double espresso at 7am", "Monitors Postgres replica lag"],
      });

      await domainOf(instance).runPromise(vault.set("llm:custom", "sk-custom-embed", "Custom key", "llm"));
      const failingEmbedder = createProviderEmbedder(credentials, {
        EMBEDDING_MODEL: "custom/bge-large",
        EMBEDDING_URL: "https://fail.local/v1/embeddings",
      })!;
      await expect(failingEmbedder(["ping"])).rejects.toThrow("embedding_http_503:upstream overloaded");
      memory.setEmbedder(null);
    });
  });

  it("resolves delaySeconds and timezone-aware runAt reminders and lists/cancels followups on TockDO", async () => {
    expect(resolveFollowupWhen({ delaySeconds: 120 }, "UTC")).toBe(120);
    expect(resolveFollowupWhen({ delaySeconds: 2 }, "UTC")).toBe(5);
    expect(resolveFollowupWhen({ delaySeconds: 100_000 }, "UTC")).toBe(86_400);
    expect(() => resolveFollowupWhen({ delaySeconds: 0 }, "UTC")).toThrow("invalid_followup_delay");
    expect(() => resolveFollowupWhen({}, "UTC")).toThrow("followup_schedule_required");
    expect(() =>
      resolveFollowupWhen({ delaySeconds: 60, runAt: "2026-12-07T09:00" }, "UTC"),
    ).toThrow("followup_schedule_ambiguous");

    const springDate = resolveFollowupWhen(
      { runAt: "2026-03-08T08:00" },
      "America/New_York",
      new Date("2026-03-08T05:00:00Z"),
    );
    expect(springDate).toBeInstanceOf(Date);
    expect((springDate as Date).toISOString()).toBe("2026-03-08T12:00:00.000Z");

    const fallDate = resolveFollowupWhen(
      { runAt: "2026-11-01 08:00:00" },
      "America/New_York",
      new Date("2026-11-01T05:00:00Z"),
    );
    expect((fallDate as Date).toISOString()).toBe("2026-11-01T13:00:00.000Z");

    const explicitUtc = resolveFollowupWhen(
      { runAt: "2026-12-10T15:30:00Z" },
      "America/Los_Angeles",
      new Date("2026-12-06T00:00:00Z"),
    );
    expect((explicitUtc as Date).toISOString()).toBe("2026-12-10T15:30:00.000Z");

    const timeOfDay = resolveFollowupWhen(
      { runAt: "09:30" },
      "Asia/Tokyo",
      new Date("2026-12-06T00:00:00Z"),
    );
    expect((timeOfDay as Date).toISOString()).toBe("2026-12-06T00:30:00.000Z");

    expect(() =>
      resolveFollowupWhen(
        { runAt: "2026-03-08T01:00" },
        "America/New_York",
        new Date("2026-03-08T09:00:00Z"),
      ),
    ).toThrow("followup_run_at_in_past");
    expect(() =>
      resolveFollowupWhen({ runAt: "2026-02-30T10:00" }, "UTC", new Date("2026-01-01T00:00:00Z")),
    ).toThrow("invalid_followup_run_at");

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w7-followups@test"));
    await stub.updateSettings({ timezone: "America/New_York", proactiveHeartbeat: true });

    const futureIso = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
    const id1 = await stub.scheduleFollowup({ runAt: futureIso }, "Check production rollout");
    const id2 = await stub.scheduleFollowup({ delaySeconds: 900 }, "Follow up with Maya", "sess-maya");

    const allFollowups = await stub.listFollowups();
    expect(allFollowups.map((f) => f.id)).toEqual([id2, id1]);
    expect(allFollowups[0]).toMatchObject({
      id: id2,
      sessionId: "sess-maya",
      note: "Follow up with Maya",
      type: "delayed",
    });
    expect(allFollowups[1]).toMatchObject({
      id: id1,
      sessionId: ROOT_SESSION,
      note: "Check production rollout",
      type: "scheduled",
    });

    const filtered = await stub.listFollowups("sess-maya");
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.id).toBe(id2);

    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as Pick<TockDO, "cancelFollowup"> & {
        routines: RoutineStore;
      };
      const briefRoutine = doInst.routines.get(MORNING_BRIEF_ROUTINE_ID);
      expect(briefRoutine?.schedulerJobId).toBeTruthy();
      expect(await doInst.cancelFollowup(briefRoutine!.schedulerJobId!)).toBe(false);
    });

    expect(await stub.cancelFollowup(id1)).toBe(true);
    expect(await stub.cancelFollowup(id1)).toBe(false);

    const remaining = await stub.listFollowups();
    expect(remaining.map((f) => f.id)).toEqual([id2]);
  });

  it("skips empty Morning Brief at 0 LLM tokens and wakes with compact snapshot when non-empty", async () => {
    const emptySnapshot = assembleMorningBriefSnapshot({
      queuedNotifications: [],
      dueTasks: [],
      recentEmails: [],
      webhookErrors: [],
    });
    expect(emptySnapshot).toEqual({
      isEmpty: true,
      counts: { queuedNotifications: 0, dueTasks: 0, recentEmails: 0, webhookErrors: 0 },
      text: "",
    });

    const populatedSnapshot = assembleMorningBriefSnapshot({
      queuedNotifications: [{ title: "CI Failed", body: "main red", urgency: "normal" }],
      dueTasks: [{ id: "t1", title: "Ship Wave 2", status: "to_do", dueAt: Date.UTC(2026, 11, 7, 15, 0) }],
      recentEmails: [{ fromAddr: "ceo@example.com", subject: "Board deck", receivedAt: Date.now() }],
      webhookErrors: [{ hookId: "github", error: "invalid_signature", createdAt: Date.now() }],
    });
    expect(populatedSnapshot.isEmpty).toBe(false);
    expect(populatedSnapshot.counts).toEqual({
      queuedNotifications: 1,
      dueTasks: 1,
      recentEmails: 1,
      webhookErrors: 1,
    });
    expect(populatedSnapshot.text).toContain("Overnight queued notifications (1):");
    expect(populatedSnapshot.text).toContain("Due tasks (1):");
    expect(populatedSnapshot.text).toContain("Recent emails (1):");
    expect(populatedSnapshot.text).toContain("Webhook errors (1):");

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w7-morning-brief@test"));
    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as {
        lifecycle: { start: () => Promise<void> };
        models: MutableModels;
        tasks: Tasks["Service"];
        domain: DomainRuntime;
        updateSettings: (patch: {
          timezone?: string;
          proactiveHeartbeat?: boolean;
          morningBriefTime?: string;
          backgroundModel?: string;
          model?: string;
        }) => Promise<unknown>;
      };
      await doInst.lifecycle.start();
      const faux = fauxProvider();
      doInst.models.setProvider(faux.provider);
      faux.setResponses([fauxAssistantMessage("Morning brief compiled.")]);
      const model = faux.getModel();
      const spec = `${model.provider}/${model.id}`;
      await doInst.updateSettings({
        timezone: "UTC",
        proactiveHeartbeat: true,
        morningBriefTime: "08:00",
        model: spec,
        backgroundModel: spec,
      });

      doInst.domain.runSync(doInst.tasks.propose({
        title: "Quarter-end audit",
        status: "to_do",
        dueAt: Date.now() + 10 * 24 * 60 * 60_000,
      }));
    });

    const emptyRun = await stub.triggerRoutineNow(MORNING_BRIEF_ROUTINE_ID);
    expect(emptyRun).toEqual({ ran: true, skippedUnchanged: false, wokeModel: false });

    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as {
        routines: RoutineStore;
        push: PushNotifier;
        tasks: Tasks["Service"];
        domain: DomainRuntime;
        emails: EmailStore;
        webhooks: WebhookStore;
        harness: { messages: (opts: { session: string }) => Promise<unknown[]> };
      };
      const runs = doInst.routines.listRuns(MORNING_BRIEF_ROUTINE_ID);
      expect(runs[0]).toMatchObject({
        status: "done",
        changed: false,
        wokeModel: false,
        summary: "morning_brief_empty_skipped",
      });
      expect(await doInst.harness.messages({ session: ROOT_SESSION })).toHaveLength(0);

      doInst.push.enqueue("Deploy alert", "Canary error rate spiked", "normal");
      doInst.domain.runSync(doInst.tasks.propose({
        title: "Review Q4 security signoff",
        status: "to_do",
        dueAt: Date.now() + 2 * 60 * 60_000,
      }));
      doInst.emails.recordInbound({
        channelId: null,
        messageId: "<m-brief-1@example.com>",
        fromAddr: "ops@example.com",
        toAddr: "owner@kiko.local",
        subject: "Nightly backup report",
      });
      doInst.webhooks.recordError({
        hookId: "stripe",
        deliveryId: "del-1",
        error: "filter_timeout",
      });
    });

    const nonEmptyRun = await stub.triggerRoutineNow(MORNING_BRIEF_ROUTINE_ID);
    expect(nonEmptyRun).toEqual({ ran: true, skippedUnchanged: false, wokeModel: true });

    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as {
        push: PushNotifier;
        harness: { messages: (opts: { session: string }) => Promise<unknown[]> };
      };
      expect(doInst.push.listQueued()).toHaveLength(0);
      const messagesJson = JSON.stringify(
        await doInst.harness.messages({ session: ROOT_SESSION }),
      );
      expect(messagesJson).toContain("Morning brief snapshot:");
      expect(messagesJson).toContain("Deploy alert");
      expect(messagesJson).toContain("Review Q4 security signoff");
      expect(messagesJson).toContain("Nightly backup report");
      expect(messagesJson).toContain("filter_timeout");
    });
  });
});
