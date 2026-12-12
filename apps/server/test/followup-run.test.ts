import { newChatId } from "@kiko/protocol";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { connect, until, type Message } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

const WAITS_FOR_A_REAL_DO_ALARM_MS = 30_000;

const script = () => [
  fauxAssistantMessage([fauxToolCall("schedule_followup", { note: "check the deploy", delaySeconds: 1 })], { stopReason: "toolUse" }),
  fauxAssistantMessage(fauxText("Will do.")),
  fauxAssistantMessage(fauxText("Deploy looks healthy.")),
];

const said = (list: readonly Message[], role: string, text: string) =>
  list.some((message) => message.role === role && JSON.stringify(message.content).includes(text));

describe("a scheduled follow-up", () => {
  it("wakes its chat with the note when it comes due", async () => {
    const kiko = await connect("followup-due@test", script());
    const chat = newChatId();
    await kiko.call("chat.send", { sessionId: chat, text: "remind me to check the deploy" });
    await kiko.reply(chat, "Will do.");
    const list = await until(async () => {
      const messages = await kiko.messages(chat);
      return said(messages, "assistant", "Deploy looks healthy.") ? messages : undefined;
    }, "the follow-up turn");
    expect(said(list, "user", "[scheduled-followup] check the deploy")).toBe(true);
    kiko.close();
  }, WAITS_FOR_A_REAL_DO_ALARM_MS);

  it("runs its turn on a later attempt when pi refuses the first", async () => {
    const kiko = await connect("followup-retry@test", script());
    const chat = newChatId();
    await kiko.call("chat.send", { sessionId: chat, text: "remind me to check the deploy" });
    await kiko.reply(chat, "Will do.");
    await runInDurableObject(kiko.stub, (instance: TockDO) => {
      vi.spyOn(instance.harness, "submit").mockRejectedValueOnce(new Error("pi busy"));
    });
    await until(async () => (said(await kiko.messages(chat), "assistant", "Deploy looks healthy.") ? true : undefined), "the retried follow-up turn");
    kiko.close();
  }, WAITS_FOR_A_REAL_DO_ALARM_MS);
});
