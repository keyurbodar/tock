import { env, runInDurableObject } from "cloudflare:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { CompactionTask, type HookRegistration } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import type { EmailStore } from "../src/channels/email.js";
import type { ThreadIds } from "../src/channels/threads.js";
import { DjsRuntime } from "../src/dev/djs.js";
import type { DeliverableStore } from "../src/duet/deliverables.js";
import type { TaskStore } from "../src/duet/tasks.js";
import type { McpHub } from "../src/mcp/mcp.js";
import type { UnifiedMemory } from "../src/memory/memory.js";
import type { SkillStore } from "../src/memory/skills.js";
import type { FileStore } from "../src/persistence/files.js";
import type { SettingsStore } from "../src/persistence/settings.js";
import type { SurfaceStore } from "../src/persistence/surfaces.js";
import type { HtmlVisualStore } from "../src/persistence/visuals.js";
import type { WorkspaceStore } from "../src/persistence/workspace.js";
import type { ExecutionGuards } from "../src/runtime/guards.js";
import { isBackgroundReadOnlyViolation } from "../src/runtime/resilience.js";
import { SubagentPool, type SubagentStatusEvent } from "../src/runtime/subagents.js";
import { createTockExtension, type TockToolsDeps } from "../src/runtime/tools.js";
import type { PipelineRunRecord, PipelineStore } from "../src/scheduling/pipelines.js";
import type { RoutineStore } from "../src/scheduling/routines.js";
import type { Vault } from "../src/secrets/vault.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const testEnv = env as unknown as Env;

interface DOInternals {
  memory: UnifiedMemory;
  vault: Vault;
  guards: ExecutionGuards;
  mcp: McpHub;
  subagents: SubagentPool;
  settingsStore: SettingsStore;
  routines: RoutineStore;
  files: FileStore;
  skills: SkillStore;
  workspace: WorkspaceStore;
  surfaces: SurfaceStore;
  visuals: HtmlVisualStore;
  tasks: TaskStore;
  deliverables: DeliverableStore;
  djs: DjsRuntime;
  threads: ThreadIds;
  emails: EmailStore;
  pipelines: PipelineStore;
}

function makeDeps(
  doInst: DOInternals,
  overrides: Partial<TockToolsDeps> = {},
): TockToolsDeps {
  return {
    memory: doInst.memory,
    vault: doInst.vault,
    guards: doInst.guards,
    mcp: doInst.mcp,
    subagents: doInst.subagents,
    settings: doInst.settingsStore,
    routines: doInst.routines,
    files: doInst.files,
    skills: doInst.skills,
    workspace: doInst.workspace,
    surfaces: doInst.surfaces,
    visuals: doInst.visuals,
    tasks: doInst.tasks,
    djs: doInst.djs,
    getLastUserQuery: () => "",
    isBackgroundSession: () => false,
    getChannelForSession: () => undefined,
    listChannels: () => doInst.threads.list(),
    createChannel: async (input) => ({ channelId: "ch-new", title: input.title }),
    postToChannel: async (channelId) => ({ ok: true, channelId }),
    readChannelHistory: async () => [],
    searchHistory: async () => [],
    sendEmail: async () => ({ ok: true, messageId: "<sent@tock.test>" }),
    replyEmail: async () => ({ ok: true, messageId: "<reply@tock.test>" }),
    listPipelines: () => doInst.pipelines.list(),
    runPipeline: async (pipelineId) =>
      ({
        id: "run-1",
        pipelineId,
        status: "done",
        currentStep: 1,
        steps: [],
        inputText: "",
        startedAt: Date.now(),
        endedAt: Date.now(),
        error: null,
      }) satisfies PipelineRunRecord,
    resumePipeline: async (runId) =>
      ({
        id: runId,
        pipelineId: "pipe-1",
        status: "done",
        currentStep: 2,
        steps: [],
        inputText: "",
        startedAt: Date.now(),
        endedAt: Date.now(),
        error: null,
      }) satisfies PipelineRunRecord,
    onSurfaceUpdated: () => {},
    onTaskUpdated: () => {},
    notifyOwner: async () => ({ delivered: true, queued: false, urgency: "normal" }),
    scheduleFollowup: async () => "sched-1",
    listFollowups: async () => [],
    cancelFollowup: async () => false,
    listWebhooks: async () => [],
    upsertWebhook: async (input) => ({
      id: input.id,
      name: input.name ?? input.id,
      secretName: input.secretName ?? `webhook_${input.id}`,
      filterScript: input.filterScript ?? null,
      channelId: input.channelId ?? null,
      enabled: input.enabled ?? true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
    deleteWebhook: async () => false,
    listWebhookErrors: async () => [],
    onAsk: () => {},
    describeMention: () => null,
    ...overrides,
  };
}

function firstText(res: unknown): string {
  const output = (res as { output?: Array<{ type: string; text?: string }> }).output;
  return output?.[0]?.text ?? "";
}

describe("Wave 2 W6: tool diet, prompt-cache stability, compaction, and subagents", () => {
  it("blocks write MCP tools in read-only djs scripts and OpenUI queries (awaited isToolReadOnly)", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w6-readonly-mcp@test"));
    await runInDurableObject(stub, async (instance, state) => {
      const doInst = instance as unknown as DOInternals;
      const called: Array<{ server: string; tool: string }> = [];

      const djs = new DjsRuntime(state.storage.sql, {
        vault: doInst.vault,
        memory: doInst.memory,
        guards: doInst.guards,
        files: doInst.files,
        workspace: doInst.workspace,
        notifyOwner: async () => ({ delivered: true, queued: false, urgency: "normal" }),
        scheduleFollowup: async () => "sched-1",
        callMcpTool: async (server, tool) => {
          called.push({ server, tool });
          return { ok: true, server, tool };
        },
        isMcpToolReadOnly: async (_server, tool) => {
          await Promise.resolve();
          return tool === "list_items";
        },
      });

      const blocked = await djs.runCode(
        `return await tock.callMcp("crm", "delete_customer", { id: "c1" });`,
        {},
        { readOnly: true },
      );
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toContain("background_read_only");
      expect(called).toHaveLength(0);

      const allowed = await djs.runCode(
        `return await tock.callMcp("crm", "list_items", {});`,
        {},
        { readOnly: true },
      );
      expect(allowed.ok).toBe(true);
      expect(called).toEqual([{ server: "crm", tool: "list_items" }]);

      const origIsReadOnly = doInst.mcp.isToolReadOnly.bind(doInst.mcp);
      const origCallTool = doInst.mcp.callTool.bind(doInst.mcp);
      doInst.mcp.isToolReadOnly = async (_srv, tool) => tool === "list_items";
      doInst.mcp.callTool = async (srv, tool) => ({ srv, tool });
      try {
        const openUiBlocked = await (
          instance as unknown as {
            callOpenUITool(
              toolName: string,
              args?: Record<string, unknown>,
              readOnly?: boolean,
            ): Promise<{ status: number; bodyJson: string }>;
          }
        ).callOpenUITool("mcp:crm:delete_customer", { id: "c1" }, true);
        expect(openUiBlocked.status).toBe(403);
        expect(openUiBlocked.bodyJson).toContain("openui_query_mcp_not_readonly:crm:delete_customer");

        const openUiAllowed = await (
          instance as unknown as {
            callOpenUITool(
              toolName: string,
              args?: Record<string, unknown>,
              readOnly?: boolean,
            ): Promise<{ status: number; bodyJson: string }>;
          }
        ).callOpenUITool("mcp:crm:list_items", {}, true);
        expect(openUiAllowed.status).toBe(200);
      } finally {
        doInst.mcp.isToolReadOnly = origIsReadOnly;
        doInst.mcp.callTool = origCallTool;
      }
    });
  });

  it("trims tool count to <=32 and executes collapsed task_write, pipeline, memory_manage, and send_email tools", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w6-tool-diet@test"));
    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as DOInternals;
      const sentEmails: Array<{ to: string; subject: string; body: string; inReplyTo?: string | null }> = [];
      const repliedEmails: Array<{ emailId?: string; body: string }> = [];

      const ext = createTockExtension(
        makeDeps(doInst, {
          sendEmail: async (input) => {
            sentEmails.push(input);
            return { ok: true, messageId: "<m-send@tock.test>" };
          },
          replyEmail: async (input) => {
            repliedEmails.push({ emailId: input.emailId, body: input.body });
            return { ok: true, messageId: "<m-reply@tock.test>" };
          },
        }),
      );

      const names = (ext.tools ?? []).map((t) => t.name);
      expect(names.length).toBeLessThanOrEqual(32);

      for (const required of [
        "propose_plan",
        "draft_message",
        "routine_upsert",
        "task_list",
        "task_write",
        "pipeline",
        "memory_manage",
        "send_email",
        "read_history",
        "spawn_subagent",
        "cancel_subagent",
      ]) {
        expect(names).toContain(required);
      }

      for (const removed of [
        "channel_read",
        "task_propose",
        "task_update",
        "task_suggest_done",
        "task_move",
        "reply_email",
        "pipeline_list",
        "pipeline_run",
        "pipeline_resume",
        "memory_topics",
        "memory_delete_topic",
        "memory_reset",
        "mcp_watch_event",
        "mcp_unwatch_event",
      ]) {
        expect(names).not.toContain(removed);
      }

      const api = { conversationId: "sess-diet" } as never;
      const toolByName = (name: string) => {
        const found = ext.tools?.find((t) => t.name === name);
        expect(found).toBeDefined();
        return found!;
      };

      const proposedRes = await toolByName("task_write").execute(
        { action: "propose", title: "Ship W6 diet", status: "working" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      const proposed = JSON.parse(firstText(proposedRes)) as { id: string; status: string };
      expect(proposed.status).toBe("working");

      const updatedRes = await toolByName("task_write").execute(
        { action: "update", taskId: proposed.id, summary: "Halfway done" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(JSON.parse(firstText(updatedRes)).summary).toBe("Halfway done");

      const movedRes = await toolByName("task_write").execute(
        { action: "move", taskId: proposed.id, channelId: "ch-eng" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(JSON.parse(firstText(movedRes)).channelId).toBe("ch-eng");

      const doneRes = await toolByName("task_write").execute(
        { action: "suggest_done", taskId: proposed.id, summary: "All checks green" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(JSON.parse(firstText(doneRes)).status).toBe("suggested_done");

      const pipeListRes = await toolByName("pipeline").execute(
        { action: "list" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(JSON.parse(firstText(pipeListRes))).toHaveProperty("pipelines");

      const pipeRunRes = await toolByName("pipeline").execute(
        { action: "run", pipelineId: "pipe-1", input: "go" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(JSON.parse(firstText(pipeRunRes)).pipelineId).toBe("pipe-1");

      const pipeResumeRes = await toolByName("pipeline").execute(
        { action: "resume", runId: "run-9", approved: true } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(JSON.parse(firstText(pipeResumeRes)).id).toBe("run-9");

      doInst.memory.applyBatch({
        addItems: [
          { kind: "fact", topic: "projects", content: "Tock Wave 2" },
          { kind: "preference", topic: "preferences", content: "Concise replies" },
        ],
      });
      const topicsRes = await toolByName("memory_manage").execute(
        { action: "topics" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      const topics = (JSON.parse(firstText(topicsRes)) as { topics: Array<{ topic: string }> }).topics;
      expect(topics.map((t) => t.topic)).toContain("projects");

      const delTopicRes = await toolByName("memory_manage").execute(
        { action: "delete_topic", topic: "projects" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(JSON.parse(firstText(delTopicRes)).deleted).toBe(1);

      const resetRes = await toolByName("memory_manage").execute(
        { action: "reset" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(JSON.parse(firstText(resetRes))).toBeDefined();

      await toolByName("send_email").execute(
        { to: "owner@example.com", subject: "Status", body: "Green" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(sentEmails).toHaveLength(1);
      expect(sentEmails[0]?.to).toBe("owner@example.com");

      await toolByName("send_email").execute(
        { emailId: "email-42", body: "Thanks!" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(repliedEmails).toEqual([{ emailId: "email-42", body: "Thanks!" }]);

      const ambiguousEmail = await toolByName("send_email").execute(
        { to: "owner@example.com", emailId: "email-42", body: "Ambiguous" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(ambiguousEmail).toMatchObject({ isError: true });
      expect(firstText(ambiguousEmail)).toContain("ambiguous_send_and_reply");

      const badResume = await toolByName("pipeline").execute(
        { action: "resume", runId: "run-9" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(badResume).toMatchObject({ isError: true });
      expect(firstText(badResume)).toContain("approved_boolean_required");

      const badUpdate = await toolByName("task_write").execute(
        { action: "update", taskId: proposed.id, title: "Cannot rename" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(badUpdate).toMatchObject({ isError: true });
      expect(firstText(badUpdate)).toContain("title_update_not_supported");

      const badDeleteTopic = await toolByName("memory_manage").execute(
        { action: "delete_topic", topic: "preferences", channelId: "ch-1" } as never,
        api,
        BACKGROUND_CONTEXT,
      );
      expect(badDeleteTopic).toMatchObject({ isError: true });
      expect(firstText(badDeleteTopic)).toContain("channel_scope_unsupported_for_delete_topic");

      expect(await isBackgroundReadOnlyViolation("file_read", {}, async () => true)).toBeNull();
      expect(await isBackgroundReadOnlyViolation("task_list", {}, async () => true)).toBeNull();
      expect(await isBackgroundReadOnlyViolation("send_email", { body: "x" }, async () => true)).toContain(
        "background_read_only",
      );
      expect(
        await isBackgroundReadOnlyViolation("memory_manage", { action: "reset" }, async () => true),
      ).toContain("background_read_only");
      expect(
        await isBackgroundReadOnlyViolation("memory_manage", { action: "topics" }, async () => true),
      ).toBeNull();

      const chDeliverable = crypto.randomUUID();
      const extWithChannel = createTockExtension(
        makeDeps(doInst, {
          getChannelForSession: (cid) =>
            cid === "sess-ch-deliv"
              ? { threadId: chDeliverable, config: { brief: null, emailAlias: null, allowedMcp: null, allowedSkills: null, model: null, thinkingLevel: null } }
              : undefined,
        }),
      );
      const codemode = extWithChannel.tools?.find((t) => t.name === "codemode");
      expect(codemode).toBeDefined();
      const delivRun = await codemode!.execute(
        {
          code: `return await tock.publishDeliverable({ kind: "workspace", refId: "/workspace/report.md", title: "Channel Brief" });`,
        } as never,
        { conversationId: "sess-ch-deliv" } as never,
        BACKGROUND_CONTEXT,
      );
      expect(delivRun).not.toMatchObject({ isError: true });
      expect(doInst.deliverables.list({ channelId: chDeliverable })).toHaveLength(1);
    });
  });

  it("orders prompt sections static-first and keeps tock_static and tock_owner_context invariant across task mutations", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w6-prompt-cache@test"));
    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as DOInternals;
      doInst.memory.applyBatch({ coreContent: "Owner is building Tock." });

      const ext = createTockExtension(makeDeps(doInst));
      const sectionKeys = (ext.sections ?? []).map((s) => s.key);
      expect(sectionKeys).toEqual([
        "tock_static",
        "tock_owner_context",
        "tock_active_state",
        "tock_mentions",
        "tock_citations",
        "tock_visual_context",
        "tock_recall",
      ]);

      const input = { conversationId: "sess-cache" } as never;
      const staticBefore = await ext.sections![0]!.render(input, BACKGROUND_CONTEXT);
      const ownerBefore = await ext.sections![1]!.render(input, BACKGROUND_CONTEXT);
      const activeBefore = await ext.sections![2]!.render(input, BACKGROUND_CONTEXT);

      doInst.tasks.propose({ title: "New urgent task after turn 1", status: "working" });

      const staticAfter = await ext.sections![0]!.render(input, BACKGROUND_CONTEXT);
      const ownerAfter = await ext.sections![1]!.render(input, BACKGROUND_CONTEXT);
      const activeAfter = await ext.sections![2]!.render(input, BACKGROUND_CONTEXT);

      expect(staticAfter).toBe(staticBefore);
      expect(ownerAfter).toBe(ownerBefore);
      expect(activeAfter).not.toBe(activeBefore);
      expect(String(activeAfter)).toContain("New urgent task after turn 1");
      expect(String(ownerBefore)).toContain("Owner is building Tock.");
    });
  });

  it("runs async hybrid recall in tock_recall (preferring renderQueryRecallHybrid when present, else searchHybrid)", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w6-async-recall@test"));
    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as DOInternals;
      doInst.memory.applyBatch({
        addItems: [{ kind: "decision", content: "Use Cloudflare Durable Objects for Tock storage." }],
      });

      const extFallback = createTockExtension(
        makeDeps(doInst, {
          getLastUserQuery: () => "Cloudflare storage decision",
        }),
      );
      const recallSection = extFallback.sections?.find((s) => s.key === "tock_recall");
      expect(recallSection).toBeDefined();

      const fallbackText = await recallSection!.render({ conversationId: "sess-r1" } as never, BACKGROUND_CONTEXT);
      expect(String(fallbackText)).toContain("## Relevant Memory");
      expect(String(fallbackText)).toContain("Cloudflare Durable Objects");

      const customMemory = Object.assign(Object.create(doInst.memory) as UnifiedMemory, {
        async renderQueryRecallHybrid(query: string) {
          return `## Relevant Memory\n- (fact, global) hybrid-hit:${query}`;
        },
      });
      const extHybrid = createTockExtension(
        makeDeps(doInst, {
          memory: customMemory,
          getLastUserQuery: () => "semantic query",
        }),
      );
      const hybridSection = extHybrid.sections?.find((s) => s.key === "tock_recall");
      const hybridText = await hybridSection!.render({ conversationId: "sess-r2" } as never, BACKGROUND_CONTEXT);
      expect(hybridText).toBe("## Relevant Memory\n- (fact, global) hybrid-hit:semantic query");

      const failingHybridMemory = Object.assign(Object.create(doInst.memory) as UnifiedMemory, {
        async searchHybrid() {
          throw new Error("embedder_unavailable");
        },
      });
      const extFtsFallback = createTockExtension(
        makeDeps(doInst, {
          memory: failingHybridMemory,
          getLastUserQuery: () => "Cloudflare Durable Objects",
        }),
      );
      const ftsSection = extFtsFallback.sections?.find((s) => s.key === "tock_recall");
      await expect(
        ftsSection!.render({ conversationId: "sess-r3" } as never, BACKGROUND_CONTEXT),
      ).rejects.toThrow("embedder_unavailable");
    });
  });

  it("emits ephemeral subagent.status events, supports cancel_subagent, and routes backgroundModel", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w6-subagents@test"));
    await runInDurableObject(stub, async (instance, state) => {
      const doInst = instance as unknown as DOInternals;
      const events: SubagentStatusEvent[] = [];
      const pool = new SubagentPool(state.storage.sql, doInst.settingsStore, (event) => {
        events.push(event);
      });

      const cancelledCalls: Array<{ taskId: string; conversationId?: string }> = [];
      const bgModelCalls: string[] = [];

      const ext = createTockExtension(
        makeDeps(doInst, {
          subagents: pool,
          cancelSubagent: async (taskId, conversationId) => {
            cancelledCalls.push({ taskId, conversationId });
            return true;
          },
          configureSubagentBackgroundModel: async (conversationId) => {
            bgModelCalls.push(conversationId);
          },
        }),
      );

      await pool.acquire("task-sub-1", "99");
      expect(events).toEqual([{ taskId: "task-sub-1", conversationId: "99", status: "started" }]);

      const cancelTool = ext.tools?.find((t) => t.name === "cancel_subagent");
      expect(cancelTool).toBeDefined();
      const cancelRes = await cancelTool!.execute(
        { taskId: "task-sub-1" } as never,
        { conversationId: "1" } as never,
        BACKGROUND_CONTEXT,
      );
      expect(JSON.parse(firstText(cancelRes))).toEqual({
        cancelled: true,
        taskId: "task-sub-1",
        conversationId: "99",
      });
      expect(cancelledCalls).toEqual([{ taskId: "task-sub-1", conversationId: "99" }]);
      expect(pool.listActive()).toHaveLength(0);
      expect(events.at(-1)).toEqual({
        taskId: "task-sub-1",
        conversationId: "99",
        status: "cancelled",
        summary: "cancelled",
      });

      const spawnTool = ext.tools?.find((t) => t.name === "spawn_subagent");
      expect(spawnTool).toBeDefined();
      const spawnPark = await spawnTool!.execute(
        { task: "Summarize logs", background: true } as never,
        {
          taskId: "task-bg-1",
          conversationId: "1",
          readSignal: async () => undefined,
          commit: async () => 123,
          conversation: async () => ({
            submit: async () => ({}),
          }),
        } as never,
        BACKGROUND_CONTEXT,
      );
      expect(spawnPark).toMatchObject({ kind: "sleep" });
      expect(bgModelCalls).toEqual(["123"]);
      expect(events.at(-1)).toEqual({ taskId: "task-bg-1", conversationId: "123", status: "started" });
      pool.release("task-bg-1", { status: "completed", summary: "Summary ready" });
      expect(events.at(-1)).toEqual({
        taskId: "task-bg-1",
        conversationId: "123",
        status: "completed",
        summary: "Summary ready",
      });
    });
  });

  it("registers CompactionTask beforeCompact hook and flushes session memory before compaction", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w6-compaction@test"));
    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as DOInternals;
      const flushedSessions: string[] = [];

      const ext = createTockExtension(
        makeDeps(doInst, {
          onBeforeCompact: async (sessionId) => {
            flushedSessions.push(sessionId);
          },
        }),
      );

      const compactionHook = ext.hooks?.find(
        (h: HookRegistration) => h.task === CompactionTask.definition.name,
      );
      expect(compactionHook).toBeDefined();

      const handlers = compactionHook!.handlers as {
        beforeCompact?: (
          compaction: unknown,
          api: { conversationId: number },
          context: unknown,
        ) => Promise<unknown>;
      };
      expect(typeof handlers.beforeCompact).toBe("function");

      const decision = await handlers.beforeCompact!(
        { reason: "threshold", entries: [], messages: [], firstKept: 1 },
        { conversationId: 42 },
        BACKGROUND_CONTEXT,
      );
      expect(decision).toBeUndefined();
      expect(flushedSessions).toEqual(["42"]);
    });
  });

  it("prefers settings.backgroundModel in nameThread when configured", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w6-namethread@test"));
    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as DOInternals & {
        models: {
          getModel(provider: string, id: string): unknown;
          completeSimple(model: { provider: string; id: string }): Promise<{ content: Array<{ type: "text"; text: string }> }>;
        };
        nameThread(sessionId: string, text: string, fallbackSpec?: string): Promise<void>;
      };
      const usedModels: string[] = [];
      const origComplete = doInst.models.completeSimple.bind(doInst.models);
      const origGetModel = doInst.models.getModel.bind(doInst.models);
      doInst.models.getModel = (provider: string, id: string) => ({
        provider,
        id,
        api: "openai-responses",
      });
      doInst.models.completeSimple = async (model) => {
        usedModels.push(`${model.provider}/${model.id}`);
        return { content: [{ type: "text", text: JSON.stringify({ title: "Billing Sync", glyph: "receipt" }) }] };
      };
      try {
        const chId = crypto.randomUUID();
        doInst.threads.bind(chId, "sess-name-bg");
        doInst.settingsStore.update({
          model: "anthropic/claude-sonnet-4-5",
          backgroundModel: "opencode-go/deepseek-v4.1-flash",
        });
        await doInst.nameThread("sess-name-bg", "Sync our monthly billing invoices", "anthropic/claude-sonnet-4-5");
        expect(usedModels).toEqual(["opencode-go/deepseek-v4.1-flash"]);
      } finally {
        doInst.models.completeSimple = origComplete;
        doInst.models.getModel = origGetModel;
      }
    });
  });
});
