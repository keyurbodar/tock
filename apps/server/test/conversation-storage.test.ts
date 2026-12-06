import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import {
  type ConversationId,
  type DocumentId,
  type EntryId,
  ROOT_CONVERSATION_ID,
  type SubmissionId,
  type TaskId,
} from "@earendil-works/pi-durable";
import { commitWrites, registerStorageConformance } from "@earendil-works/pi-durable/testing";
import { ConversationSqliteStorage } from "../src/storage/conversation-storage.js";
import type { TockDO } from "../src/do/index.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const testEnv = env as unknown as Env;

function freshDoStub(prefix: string): DurableObjectStub<TockDO> {
  const id = `${prefix}-${crypto.randomUUID()}@test`;
  return testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(id)) as DurableObjectStub<TockDO>;
}

type SqlMeter = {
  rowsRead: () => number;
  rowsWritten: () => number;
  detail: () => Array<{ query: string; read: number; written: number }>;
  reset: () => void;
};

function installSqlMeter(storage: DurableObjectStorage): SqlMeter {
  const sql = storage.sql;
  const original = sql.exec.bind(sql);
  let held: Array<{
    query: string;
    cursor: SqlStorageCursor<Record<string, SqlStorageValue>>;
  }> = [];
  sql.exec = ((query: string, ...bindings: unknown[]) => {
    const cursor = original(query, ...bindings);
    held.push({ query: query.replace(/\s+/g, " ").trim(), cursor });
    return cursor;
  }) as typeof sql.exec;
  return {
    rowsRead: () => held.reduce((sum, item) => sum + item.cursor.rowsRead, 0),
    rowsWritten: () => held.reduce((sum, item) => sum + item.cursor.rowsWritten, 0),
    detail: () =>
      held.map((item) => ({
        query: item.query,
        read: item.cursor.rowsRead,
        written: item.cursor.rowsWritten,
      })),
    reset: () => {
      held = [];
    },
  };
}

registerStorageConformance(
  { describe, it, expect },
  "ConversationSqliteStorage conformance",
  async (use) => {
    const stub = freshDoStub("conformance");
    await runInDurableObject(stub, async (_instance, state) => {
      const storage = ConversationSqliteStorage.open(state.storage);
      try {
        await use(storage);
      } finally {
        await storage.close(BACKGROUND_CONTEXT);
      }
    });
  },
);

describe("ConversationSqliteStorage budgets and durability", () => {
  it("keeps cold-wake read budget <= 40 rows with 200 seeded conversations", async () => {
    const stub = freshDoStub("cold-wake-200");
    const targetConvId = await runInDurableObject(stub, async (_instance, state) => {
      const storage = ConversationSqliteStorage.open(state.storage);
      await commitWrites(
        storage,
        [{ type: "conversation", value: { id: ROOT_CONVERSATION_ID } }],
        BACKGROUND_CONTEXT,
      );
      let target: ConversationId = ROOT_CONVERSATION_ID;
      for (let i = 0; i < 200; i++) {
        const convId = await storage.mintId<ConversationId>();
        const userEntryId = await storage.mintId<EntryId>();
        const assistantEntryId = await storage.mintId<EntryId>();
        const subId = await storage.mintId<SubmissionId>();
        await commitWrites(
          storage,
          [
            { type: "conversation", value: { id: convId } },
            {
              type: "entry",
              value: {
                id: userEntryId,
                conversationId: convId,
                kind: "pi.user",
                model: [{ role: "user", content: `seeded user message ${i}`, timestamp: 1000 + i }],
              },
            },
            {
              type: "entry",
              value: {
                id: assistantEntryId,
                conversationId: convId,
                kind: "pi.assistant",
                model: [
                  {
                    role: "assistant",
                    content: [{ type: "text", text: `seeded reply ${i}` }],
                    api: "openai-responses",
                    provider: "faux",
                    model: "faux",
                    usage: {
                      input: 1,
                      output: 1,
                      cacheRead: 0,
                      cacheWrite: 0,
                      totalTokens: 2,
                      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
                    },
                    stopReason: "stop",
                    timestamp: 2000 + i,
                  },
                ],
              },
            },
            {
              type: "submission",
              value: {
                id: subId,
                conversationId: convId,
                requestId: `req-${i}`,
                type: "input",
                status: "done",
                entry: userEntryId,
                answer: assistantEntryId,
              },
            },
          ],
          BACKGROUND_CONTEXT,
        );
        if (i === 150) target = convId;
      }
      await storage.close(BACKGROUND_CONTEXT);
      return target;
    });

    const measured = await runInDurableObject(stub, async (_instance, state) => {
      const meter = installSqlMeter(state.storage);
      const storage = ConversationSqliteStorage.open(state.storage);
      const activeTasks = await storage.scanTasks({ status: "running" }, 50, undefined, BACKGROUND_CONTEXT);
      const queuedSubs = await storage.scanSubmissions({ status: "queued" }, 50, undefined, BACKGROUND_CONTEXT);
      const conv = await storage.conversation(targetConvId, BACKGROUND_CONTEXT);
      const entries = await storage.scanEntries(
        { conversationId: targetConvId, order: "descending" },
        20,
        undefined,
        BACKGROUND_CONTEXT,
      );
      const sub = await storage.submissionByRequest(targetConvId, "req-150", BACKGROUND_CONTEXT);
      const reads = meter.rowsRead();
      const writes = meter.rowsWritten();
      await storage.close(BACKGROUND_CONTEXT);
      return {
        reads,
        writes,
        activeTaskCount: activeTasks.items.length,
        queuedSubCount: queuedSubs.items.length,
        convExists: conv !== undefined,
        entryCount: entries.items.length,
        subStatus: sub?.status,
        cachedCount: storage.cachedConversationCount,
      };
    });

    expect(measured.activeTaskCount).toBe(0);
    expect(measured.queuedSubCount).toBe(0);
    expect(measured.convExists).toBe(true);
    expect(measured.entryCount).toBe(2);
    expect(measured.subStatus).toBe("done");
    expect(measured.cachedCount).toBeLessThanOrEqual(8);
    expect(measured.reads).toBeLessThanOrEqual(40);
    expect(measured.writes).toBe(0);
  });

  it("keeps warm turn write budget <= 8 rows and writes 0 rows for 100 pi.live streaming deltas", async () => {
    const stub = freshDoStub("warm-write-budget");
    const measured = await runInDurableObject(stub, async (_instance, state) => {
      const storage = ConversationSqliteStorage.open(state.storage);
      await commitWrites(
        storage,
        [{ type: "conversation", value: { id: ROOT_CONVERSATION_ID } }],
        BACKGROUND_CONTEXT,
      );
      const liveDocId = await storage.mintId<DocumentId>();
      await commitWrites(
        storage,
        [
          {
            type: "document.create",
            record: {
              id: liveDocId,
              kind: "pi.live",
              scope: { kind: "conversation", conversationId: ROOT_CONVERSATION_ID },
              history: "latest",
              fork: "initial",
            },
            content: { kind: "base", version: 1, value: { text: "" } },
          },
        ],
        BACKGROUND_CONTEXT,
      );

      const meter = installSqlMeter(state.storage);

      const userEntryId = await storage.mintId<EntryId>();
      const runTaskId = await storage.mintId<TaskId<JsonValue>>();
      const genTaskId = await storage.mintId<TaskId<JsonValue>>();
      const subId = await storage.mintId<SubmissionId>();
      const assistantEntryId = await storage.mintId<EntryId>();

      await commitWrites(
        storage,
        [
          {
            type: "entry",
            value: {
              id: userEntryId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "pi.user",
              model: [{ role: "user", content: "hello cloudflare budget", timestamp: 1000 }],
            },
          },
          {
            type: "submission",
            value: {
              id: subId,
              conversationId: ROOT_CONVERSATION_ID,
              requestId: "turn-1",
              type: "input",
              status: "placed",
              entry: userEntryId,
            },
          },
          {
            type: "task",
            value: {
              id: runTaskId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "pi.run",
              version: 1,
              input: {},
              background: false,
              abortRequested: false,
              state: { status: "pending", checkpoint: { phase: "start" } },
            },
          },
        ],
        BACKGROUND_CONTEXT,
      );

      await commitWrites(
        storage,
        [
          {
            type: "task",
            value: {
              id: runTaskId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "pi.run",
              version: 1,
              input: {},
              background: false,
              abortRequested: false,
              state: { status: "running", checkpoint: { phase: "generate" } },
            },
          },
          {
            type: "task",
            value: {
              id: genTaskId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "pi.generation",
              version: 1,
              input: {},
              owner: runTaskId,
              background: false,
              abortRequested: false,
              state: { status: "running", checkpoint: { phase: "stream" } },
            },
          },
        ],
        BACKGROUND_CONTEXT,
      );

      const beforeDeltas = meter.rowsWritten();
      for (let i = 0; i < 100; i++) {
        await commitWrites(
          storage,
          [
            {
              type: "document.change",
              id: liveDocId,
              content: { kind: "base", version: 1, value: { text: `delta-${i}` } },
            },
          ],
          BACKGROUND_CONTEXT,
        );
      }
      const deltaWrites = meter.rowsWritten() - beforeDeltas;

      await commitWrites(
        storage,
        [
          {
            type: "entry",
            value: {
              id: assistantEntryId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "pi.assistant",
              model: [
                {
                  role: "assistant",
                  content: [{ type: "text", text: "concise answer" }],
                  api: "openai-responses",
                  provider: "faux",
                  model: "faux",
                  usage: {
                    input: 1,
                    output: 1,
                    cacheRead: 0,
                    cacheWrite: 0,
                    totalTokens: 2,
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
                  },
                  stopReason: "stop",
                  timestamp: 2000,
                },
              ],
            },
          },
          {
            type: "task",
            value: {
              id: genTaskId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "pi.generation",
              version: 1,
              input: {},
              owner: runTaskId,
              background: false,
              abortRequested: false,
              state: { status: "terminal", outcome: { status: "completed", result: null } },
            },
          },
        ],
        BACKGROUND_CONTEXT,
      );

      await commitWrites(
        storage,
        [
          {
            type: "submission",
            value: {
              id: subId,
              conversationId: ROOT_CONVERSATION_ID,
              requestId: "turn-1",
              type: "input",
              status: "done",
              entry: userEntryId,
              answer: assistantEntryId,
            },
          },
          {
            type: "task",
            value: {
              id: runTaskId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "pi.run",
              version: 1,
              input: {},
              background: false,
              abortRequested: false,
              state: { status: "terminal", outcome: { status: "completed", result: null } },
            },
          },
        ],
        BACKGROUND_CONTEXT,
      );

      const totalWrites = meter.rowsWritten();
      const detail = meter.detail();
      const liveValue = (await storage.document(liveDocId, "current", BACKGROUND_CONTEXT))?.value;
      const hits = storage.searchTranscript("cloudflare budget");
      await storage.close(BACKGROUND_CONTEXT);
      return { totalWrites, deltaWrites, detail, liveValue, hitCount: hits.length };
    });

    expect(measured.deltaWrites).toBe(0);
    expect(measured.liveValue).toEqual({ text: "delta-99" });
    expect(measured.hitCount).toBe(1);
    expect(measured.totalWrites).toBeLessThanOrEqual(8);
  });

  it("resumes exact state, tasks, signals, submissions, entries, and FTS after eviction and reopen", async () => {
    const stub = freshDoStub("eviction-reopen");
    const ids = await runInDurableObject(stub, async (_instance, state) => {
      const storage = ConversationSqliteStorage.open(state.storage, { maxCachedConversations: 2 });
      await commitWrites(
        storage,
        [{ type: "conversation", value: { id: ROOT_CONVERSATION_ID } }],
        BACKGROUND_CONTEXT,
      );
      const entryId = await storage.mintId<EntryId>();
      const taskId = await storage.mintId<TaskId<JsonValue>>();
      const subId = await storage.mintId<SubmissionId>();
      const docId = await storage.mintId<DocumentId>();

      await commitWrites(
        storage,
        [
          {
            type: "entry",
            value: {
              id: entryId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "pi.user",
              model: [{ role: "user", content: "remember quarterly alpha report", timestamp: 5000 }],
            },
          },
          {
            type: "submission",
            value: {
              id: subId,
              conversationId: ROOT_CONVERSATION_ID,
              requestId: "req-alpha",
              type: "input",
              status: "placed",
              entry: entryId,
            },
          },
          {
            type: "task",
            value: {
              id: taskId,
              conversationId: ROOT_CONVERSATION_ID,
              kind: "pi.ask",
              version: 1,
              input: { question: "Approve?" },
              background: false,
              abortRequested: false,
              state: {
                status: "sleeping",
                checkpoint: { phase: "wait" },
                signals: [{ signal: "owner.answer", key: "answer" }],
              },
            },
          },
          {
            type: "document.create",
            record: {
              id: docId,
              kind: "pi.inbox",
              scope: { kind: "conversation", conversationId: ROOT_CONVERSATION_ID },
              history: "latest",
              fork: "initial",
            },
            content: { kind: "base", version: 1, value: { queued: ["item-1"] } },
          },
        ],
        BACKGROUND_CONTEXT,
      );

      for (let i = 0; i < 4; i++) {
        const extraConv = await storage.mintId<ConversationId>();
        const extraEntry = await storage.mintId<EntryId>();
        await commitWrites(
          storage,
          [
            { type: "conversation", value: { id: extraConv } },
            {
              type: "entry",
              value: {
                id: extraEntry,
                conversationId: extraConv,
                kind: "pi.user",
                model: [{ role: "user", content: `other thread ${i}`, timestamp: 6000 + i }],
              },
            },
          ],
          BACKGROUND_CONTEXT,
        );
        await storage.submissionByRequest(extraConv, "missing", BACKGROUND_CONTEXT);
      }

      expect(storage.cachedConversationCount).toBeLessThanOrEqual(2);
      await storage.close(BACKGROUND_CONTEXT);
      return { entryId, taskId, subId, docId };
    });

    const resumed = await runInDurableObject(stub, async (_instance, state) => {
      const storage = ConversationSqliteStorage.open(state.storage, { maxCachedConversations: 2 });
      const conv = await storage.conversation(ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT);
      const entry = await storage.entry(ROOT_CONVERSATION_ID, ids.entryId, BACKGROUND_CONTEXT);
      const task = await storage.task(ids.taskId, BACKGROUND_CONTEXT);
      const sleeping = await storage.scanTasks({ status: "sleeping" }, 10, undefined, BACKGROUND_CONTEXT);
      const sub = await storage.submissionByRequest(ROOT_CONVERSATION_ID, "req-alpha", BACKGROUND_CONTEXT);
      const doc = await storage.document(ids.docId, "current", BACKGROUND_CONTEXT);
      const hits = storage.searchTranscript("quarterly alpha", String(ROOT_CONVERSATION_ID));
      const nextMinted = await storage.mintId<EntryId>();
      await storage.close(BACKGROUND_CONTEXT);
      return {
        conv,
        entry,
        task,
        sleepingIds: sleeping.items.map((t) => t.id),
        sub,
        doc,
        hits,
        nextMinted,
      };
    });

    expect(resumed.conv).toEqual({ id: ROOT_CONVERSATION_ID });
    expect(resumed.entry?.entry.id).toBe(ids.entryId);
    expect(resumed.task?.state).toEqual({
      status: "sleeping",
      checkpoint: { phase: "wait" },
      signals: [{ signal: "owner.answer", key: "answer" }],
    });
    expect(resumed.sleepingIds).toEqual([ids.taskId]);
    expect(resumed.sub?.id).toBe(ids.subId);
    expect(resumed.sub?.status).toBe("placed");
    expect(resumed.doc?.value).toEqual({ queued: ["item-1"] });
    expect(resumed.hits).toHaveLength(1);
    expect(resumed.hits[0]?.entryId).toBe(ids.entryId);
    expect(resumed.nextMinted).toBeGreaterThan(ids.docId);
  });
});
