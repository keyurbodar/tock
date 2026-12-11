import { env, runInDurableObject } from "cloudflare:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type ConversationId, type EntryId, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { ConversationSqliteStorage } from "../src/storage/conversation-storage.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const testEnv = env as unknown as Env;

describe("ConversationSqliteStorage commit", () => {
  it("leaves no trace of a batch SQLite refused, so the same batch can be committed again", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`rollback-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
    await runInDurableObject(stub, async (_instance, state) => {
      const storage = ConversationSqliteStorage.open(state.storage);
      await commitWrites(storage, [{ type: "conversation", value: { id: ROOT_CONVERSATION_ID } }], BACKGROUND_CONTEXT);
      const conversationId = await storage.mintId<ConversationId>();
      const entryId = await storage.mintId<EntryId>();
      const batch = [
        { type: "conversation", value: { id: conversationId } },
        {
          type: "entry",
          value: { id: entryId, conversationId, kind: "pi.user", model: [{ role: "user", content: "kept once", timestamp: 1 }] },
        },
      ] as const;

      const exec = state.storage.sql.exec.bind(state.storage.sql);
      state.storage.sql.exec = ((query: string, ...bindings: unknown[]) => {
        if (query.startsWith("INSERT INTO pi_entries")) throw new Error("SQLITE_FULL: database or disk is full");
        return exec(query, ...bindings);
      }) as typeof state.storage.sql.exec;
      await expect(commitWrites(storage, batch, BACKGROUND_CONTEXT)).rejects.toThrow("SQLITE_FULL");
      state.storage.sql.exec = exec;

      expect(await storage.conversation(conversationId, BACKGROUND_CONTEXT)).toBeUndefined();
      expect(await storage.entry(entryId, BACKGROUND_CONTEXT)).toBeUndefined();

      await commitWrites(storage, batch, BACKGROUND_CONTEXT);
      expect(await storage.conversation(conversationId, BACKGROUND_CONTEXT)).toMatchObject({ id: conversationId });
      expect((await storage.entry(entryId, BACKGROUND_CONTEXT))?.entry).toMatchObject({ id: entryId, kind: "pi.user" });
      await storage.close(BACKGROUND_CONTEXT);
    });
  });
});
