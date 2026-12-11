import { fauxAssistantMessage, fauxProvider, fauxToolCall, type MutableModels } from "@earendil-works/pi-ai";
import { newChatId } from "@kiko/protocol";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { connect, pendingAsk, until } from "./support/rpc.js";

const ask = (question: string) =>
  fauxAssistantMessage([fauxToolCall("ask_owner", { kind: "question", question })], { stopReason: "toolUse" });

const askNext = (instance: TockDO, question: string) => {
  const faux = fauxProvider();
  (instance as unknown as { models: MutableModels }).models.setProvider(faux.provider);
  faux.setResponses([ask(question)]);
  const model = faux.getModel();
  return instance.updateSettings({ model: `${model.provider}/${model.id}` });
};

describe("a chat viewer across an eviction mid-turn", () => {
  it("shows the owner's answer and the next question on the socket that watched before the eviction", async () => {
    const kiko = await connect("hub-evicted-viewer@test", [ask("Which city?")]);
    const threadId = newChatId();
    const feed = await kiko.chat(threadId);
    const shown = (text: string) => feed.events.find((event) => event.type === "update" && JSON.stringify(event).includes(text));
    await kiko.call("chat.send", { sessionId: threadId, text: "plan a trip", operationId: "op-trip" });
    await until(() => kiko.messages(threadId).then(pendingAsk), "the first question");
    await feed.until(
      () => feed.events.find((event) => event.type === "update" && event.live?.tools?.some((tool) => tool.name === "ask_owner" && tool.status === "sleeping")),
      "the turn parked on the first question",
    );

    await evictDurableObject(kiko.stub);
    await runInDurableObject(kiko.stub, (instance: TockDO) => askNext(instance, "Which hotel?"));
    expect(await kiko.call("ask.answer", { sessionId: threadId, answer: "Lisbon" })).toMatchObject({ answered: true });
    await until(async () => (JSON.stringify(await kiko.messages(threadId)).includes("Which hotel?") ? true : undefined), "the second question");

    await feed.until(() => shown("Which hotel?"), "the second question on the socket that watched before the eviction");
    expect(shown("Lisbon")).toBeDefined();
    kiko.close();
  }, 30_000);
});
