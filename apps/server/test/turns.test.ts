import { newChatId } from "@kiko/protocol";
import { fauxAssistantMessage, fauxProvider, fauxText, type MutableModels } from "@earendil-works/pi-ai";
import { ROOT_SESSION } from "agents/harness/pi";
import { runInDurableObject, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { connect, type Kiko } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

type Reply = { role: string; model?: string; content: unknown };

async function twoModels(owner: string, replies: string[]): Promise<Kiko> {
  const kiko = await connect(owner);
  await runInDurableObject(kiko.stub, async (instance: TockDO) => {
    const faux = fauxProvider({ provider: "duo", models: [{ id: "small" }, { id: "large" }] });
    (instance as unknown as { models: MutableModels }).models.setProvider(faux.provider);
    faux.setResponses(replies.map((text) => fauxAssistantMessage(fauxText(text))));
    await instance.updateSettings({ model: "duo/small" });
  });
  return kiko;
}

const refusePiSessions = (kiko: Kiko, method: "setModel", message: string) =>
  runInDurableObject(kiko.stub, (instance: TockDO) => {
    vi.spyOn(Object.getPrototypeOf(instance.harness.session(ROOT_SESSION)) as Record<string, () => Promise<unknown>>, method).mockRejectedValue(new Error(message));
  });

const refusePiConversations = (kiko: Kiko, message: string) =>
  runInDurableObject(kiko.stub, async (instance: TockDO) => {
    const conversation = await instance.harness.conversation(ROOT_SESSION);
    vi.spyOn(Object.getPrototypeOf(conversation) as Record<string, () => Promise<unknown>>, "configure").mockRejectedValue(new Error(message));
  });

describe("a chat turn's model", () => {
  it("runs a send that names a model on that model", async () => {
    const kiko = await twoModels("turn-named-model@test", ["from large"]);
    const chat = newChatId();
    await kiko.call("chat.send", { sessionId: chat, text: "think hard", model: "duo/large" });
    const replies = (await kiko.reply(chat, "from large")) as Reply[];
    expect(replies.find((message) => message.role === "assistant")?.model).toBe("large");
    kiko.close();
  }, 20_000);

  it("refuses a send that names a model it cannot parse", async () => {
    const kiko = await twoModels("turn-bad-model@test", ["never"]);
    expect(await kiko.fails("chat.send", { sessionId: newChatId(), text: "hi", model: "nospec" })).toEqual({ code: "request_failed", message: "invalid_model_spec" });
    kiko.close();
  }, 20_000);

  it("fails a send when pi refuses to configure the chat's model", async () => {
    const kiko = await twoModels("turn-config-refused@test", ["never"]);
    const chat = newChatId();
    await kiko.call("session.create", { threadId: chat });
    await refusePiConversations(kiko, "configure refused");
    expect(await kiko.fails("chat.send", { sessionId: chat, text: "hi", model: "duo/large" })).toEqual({ code: "request_failed", message: "configure refused" });
    kiko.close();
  }, 20_000);

  it("fails session.create when pi refuses the session's model", async () => {
    const kiko = await twoModels("turn-setmodel-refused@test", []);
    await refusePiSessions(kiko, "setModel", "model refused");
    expect(await kiko.fails("session.create")).toEqual({ code: "request_failed", message: "model refused" });
    kiko.close();
  }, 20_000);

  it("fails settings.update when pi refuses the owner's new default model", async () => {
    const kiko = await twoModels("settings-model-refused@test", []);
    await refusePiSessions(kiko, "setModel", "model refused");
    expect(await kiko.fails("settings.update", { patch: { model: "duo/large" } })).toEqual({ code: "request_failed", message: "model refused" });
    kiko.close();
  }, 20_000);
});

describe("a new chat's title", () => {
  it("is named from the first send", async () => {
    const kiko = await twoModels("turn-naming@test", ["Sure."]);
    const chat = newChatId();
    await kiko.call("chat.send", { sessionId: chat, text: "Book me a flight to Lisbon for the design conference" });
    await kiko.reply(chat, "Sure.");
    const meta = await kiko.until(
      async () => (await kiko.call("session.list")).threads.find((row) => row.id === chat && row.meta.title)?.meta,
      "the chat's name",
    );
    expect(meta).toMatchObject({ title: "Book me a flight", icon: "airplane-tilt" });
    kiko.close();
  }, 20_000);
});

const chatOverHttp = async (owner: string, body: object) => {
  try {
    const res = await SELF.fetch("https://kiko.local/api/chat", { method: "POST", headers: { "x-kiko-owner": owner, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: res.ok ? await res.json() : undefined };
  } catch {
    return { status: 500, body: undefined };
  }
};

describe("POST /api/chat", () => {
  it("answers with the turn's reply", async () => {
    const owner = "http-chat@test";
    (await twoModels(owner, ["Hello from Kiko."])).close();
    expect(await chatOverHttp(owner, { text: "hi" })).toEqual({ status: 200, body: { status: "done", text: "Hello from Kiko." } });
  }, 20_000);

  it("does not answer success for a model it cannot parse", async () => {
    const owner = "http-chat-bad-model@test";
    (await twoModels(owner, ["never"])).close();
    expect((await chatOverHttp(owner, { text: "hi", model: "nospec" })).status).toBeGreaterThanOrEqual(400);
  }, 20_000);

  it("does not answer success when pi cannot run the turn", async () => {
    const owner = "http-chat-pi-down@test";
    const kiko = await twoModels(owner, ["never"]);
    kiko.close();
    await runInDurableObject(kiko.stub, (instance: TockDO) => {
      vi.spyOn(instance.harness, "prompt").mockRejectedValue(new Error("pi down"));
    });
    expect((await chatOverHttp(owner, { text: "hi" })).status).toBeGreaterThanOrEqual(400);
  }, 20_000);
});
