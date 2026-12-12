import { fauxAssistantMessage, fauxText, type FauxResponseFactory } from "@earendil-works/pi-ai";
import { newChatId } from "@kiko/protocol";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { Threads } from "../src/channels/Threads.js";
import type { TockDO } from "../src/do/index.js";
import { connect } from "./support/rpc.js";

describe("chat.send", () => {
  it("hands the model the owner's visual state with control characters blanked", async () => {
    const prompts: string[] = [];
    const capture: FauxResponseFactory = (context) => {
      prompts.push(JSON.stringify(context));
      return fauxAssistantMessage(fauxText("Noted."));
    };
    const kiko = await connect("rpc-chat-visual@test", [capture as never]);
    const threadId = newChatId();
    await kiko.call("chat.send", { sessionId: threadId, text: "what changed?", operationId: "op-visual", visualContext: "  region=EU\u0007 period=Q3\n" });
    await kiko.reply(threadId, "Noted.");
    expect(prompts.join("\n")).toContain("<visual_state>\\nregion=EU  period=Q3\\n</visual_state>");
    kiko.close();
  });

  it("refuses a model whose provider is not connected, before accepting the message", async () => {
    const kiko = await connect("rpc-chat-unconnected@test");
    const threadId = newChatId();
    expect(await kiko.fails("chat.send", { sessionId: threadId, text: "hi", operationId: "op-unconnected", model: "anthropic/claude-sonnet-4-5" })).toEqual({
      code: "model_not_connected",
      message: "anthropic is not connected. Connect it in Settings, under Models and providers, or pick a connected model.",
    });
    expect(await kiko.call("session.list")).not.toContainEqual(expect.objectContaining({ id: threadId }));
    kiko.close();
  });

  it("refuses a model it cannot parse without starting a turn", async () => {
    const kiko = await connect("rpc-chat-model@test");
    const threadId = newChatId();
    expect(await kiko.fails("chat.send", { sessionId: threadId, text: "hi", operationId: "op-bad-model", model: "no-provider" })).toEqual({
      code: "request_failed",
      message: "invalid_model_spec",
    });
    kiko.close();
  });
});

describe("chat.abort", () => {
  it("fails when pi no longer has the chat's conversation", async () => {
    const kiko = await connect("rpc-chat-abort-lost@test");
    const threadId = "chat_01JX0000000000000000000002";
    await runInDurableObject(kiko.stub, (instance: TockDO) => instance.domain.runPromise(Threads.use((threads) => threads.bind(threadId, "424242"))));
    expect(await kiko.fails("chat.abort", { sessionId: threadId })).toEqual({ code: "request_failed", message: "Unknown pi session 424242" });
    kiko.close();
  });
});
