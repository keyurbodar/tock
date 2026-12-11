import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, type MutableModels } from "@earendil-works/pi-ai";
import { newChatId, type ChatEvent } from "@kiko/protocol";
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

const words = (count: number, tag: string) => Array.from({ length: count }, (_, index) => `${tag}${index}`).join(" ");

const streamReply = (instance: TockDO, text: string) => {
  const faux = fauxProvider({ tokensPerSecond: 60, tokenSize: { min: 4, max: 4 } });
  (instance as unknown as { models: MutableModels }).models.setProvider(faux.provider);
  faux.setResponses([fauxAssistantMessage(fauxText(text))]);
  const model = faux.getModel();
  return instance.updateSettings({ model: `${model.provider}/${model.id}` });
};

const streamedText = (events: readonly ChatEvent[]) => {
  let blocks: string[] = [];
  for (const event of events) {
    if (event.type !== "streaming") continue;
    if (event.message !== undefined) blocks = event.message === null ? [] : event.message.content.map((block) => (block.type === "text" ? block.text : ""));
    for (const { index, text } of event.append ?? []) blocks[index] = (blocks[index] ?? "") + text;
  }
  return blocks.join("");
};

describe("a chat viewer across an eviction", () => {
  it("streams the next reply from its first word on the socket that watched a streamed reply before the eviction", async () => {
    const kiko = await connect("hub-evicted-streamer@test");
    const threadId = newChatId();
    const feed = await kiko.chat(threadId);
    const idle = async () => ((await kiko.call("session.list")).threads.find((thread) => thread.id === threadId)?.busy === false ? true : undefined);
    await runInDurableObject(kiko.stub, (instance: TockDO) => streamReply(instance, words(40, "a")));
    await kiko.call("chat.send", { sessionId: threadId, text: "first", operationId: "op-first" });
    await feed.until(() => feed.events.find((event) => event.type === "streaming"), "the first reply streaming");
    await until(idle, "the first reply to settle");

    await evictDurableObject(kiko.stub);
    const reply = words(80, "b");
    await runInDurableObject(kiko.stub, (instance: TockDO) => streamReply(instance, reply));
    const mark = feed.events.length;
    await kiko.call("chat.send", { sessionId: threadId, text: "second", operationId: "op-second" });
    const settled = await feed.until(() => {
      const index = feed.events.findIndex((event, at) => at >= mark && event.type === "update" && JSON.stringify(event.entries ?? []).includes("b79"));
      return index < 0 ? undefined : index;
    }, "the second reply committed");

    const seen = streamedText(feed.events.slice(mark, settled));
    expect(seen).toMatch(/^b0 b1 /);
    expect(reply.startsWith(seen)).toBe(true);
    const revs = feed.events.flatMap((event) => (event.type === "streaming" ? [event.rev] : []));
    expect(revs.filter((rev, at) => at > 0 && rev <= revs[at - 1]!)).toEqual([]);
    await until(idle, "the second reply to settle");
    kiko.close();
  }, 30_000);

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
