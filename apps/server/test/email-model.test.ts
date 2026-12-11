import { fauxAssistantMessage, fauxProvider, fauxText, type MutableModels } from "@earendil-works/pi-ai";
import { ROOT_SESSION } from "agents/harness/pi";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { Threads } from "../src/channels/Threads.js";
import type { TockDO } from "../src/do/index.js";
import { connect } from "./support/rpc.js";

describe("an inbound email", () => {
  it("is answered on the model its chat is configured for", async () => {
    const kiko = await connect("email-model@test", [fauxAssistantMessage(fauxText("from the owner's model"))]);
    await runInDurableObject(kiko.stub, async (instance: TockDO) => {
      const chatModel = fauxProvider({ provider: "chat-model" });
      chatModel.setResponses([fauxAssistantMessage(fauxText("from the chat's model"))]);
      (instance as unknown as { models: MutableModels }).models.setProvider(chatModel.provider);
      const model = chatModel.getModel();
      const threadId = instance.domain.runSync(Threads.use((threads) => threads.thread(ROOT_SESSION)));
      await instance.domain.runPromise(Threads.use((threads) => threads.configureChannel(threadId, { model: `${model.provider}/${model.id}` })));
    });

    const accepted = await kiko.stub.handleEmail("ada@example.test", "owner@kiko.local", "Lisbon", "From: ada@example.test\r\nSubject: Lisbon\r\n\r\nBook the flight.", "<lisbon@example.test>");
    expect(accepted.accepted).toBe(true);

    const reply = await kiko.reply(undefined, "from the");
    expect(JSON.stringify(reply.filter((message) => message.role === "assistant"))).toContain("from the chat's model");
    kiko.close();
  }, 30_000);
});
