import { env, runInDurableObject } from "cloudflare:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type ConversationId, type EntryId, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { ROOT_SESSION } from "agents/harness/pi";
import { describe, expect, it } from "vitest";
import { Conversations } from "../src/channels/Conversations.js";
import { Threads } from "../src/channels/Threads.js";
import type { TockDO } from "../src/do/index.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { runtimeFor } from "./support/domain.js";

const testEnv = env as unknown as Env;

describe("Conversations.searchTranscript by channel", () => {
  it("finds only the asked channel's words, the main chat's for the root, and nothing for an unknown channel", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`search-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
    await runInDurableObject(stub, async (_instance, state) => {
      const domain = runtimeFor(state);
      const conversations = domain.runSync(Conversations);
      const threads = domain.runSync(Threads);
      const storage = domain.runSync(conversations.storage());
      const say = async (conversationId: ConversationId, content: string) => {
        const entryId = await storage.mintId<EntryId>();
        await commitWrites(
          storage,
          [{ type: "entry", value: { id: entryId, conversationId, kind: "pi.user", model: [{ role: "user", content, timestamp: 1 }] } }],
          BACKGROUND_CONTEXT,
        );
      };
      await commitWrites(storage, [{ type: "conversation", value: { id: ROOT_CONVERSATION_ID } }], BACKGROUND_CONTEXT);
      const travel = await storage.mintId<ConversationId>();
      await commitWrites(storage, [{ type: "conversation", value: { id: travel } }], BACKGROUND_CONTEXT);
      domain.runSync(threads.bind("chan-travel", String(travel)));
      await say(ROOT_CONVERSATION_ID, "pelican budget in the main chat");
      await say(travel, "pelican itinerary for Lisbon");

      const search = (channelId?: string) =>
        domain.runSync(conversations.searchTranscript("pelican", channelId)).map((hit) => hit.text);
      expect(search("chan-travel")).toEqual(["user: pelican itinerary for Lisbon"]);
      expect(search(ROOT_SESSION)).toEqual(["user: pelican budget in the main chat"]);
      expect(search("chan-unknown")).toEqual([]);
      expect(search().sort()).toEqual(["user: pelican budget in the main chat", "user: pelican itinerary for Lisbon"]);
    });
  });
});
