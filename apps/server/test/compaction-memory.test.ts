import { newChatId } from "@kiko/protocol";
import { fauxAssistantMessage, fauxProvider, fauxText, type MutableModels } from "@earendil-works/pi-ai";
import { ROOT_SESSION } from "agents/harness/pi";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { connect } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

describe("compacting a long chat", () => {
  it("warns when the chat's transcript cannot be read for memory first", async () => {
    const kiko = await connect("compact-unreadable@test");
    await runInDurableObject(kiko.stub, async (instance: TockDO) => {
      const faux = fauxProvider({ provider: "tight", models: [{ id: "small", contextWindow: 30_000 }] });
      (instance as unknown as { models: MutableModels }).models.setProvider(faux.provider);
      faux.setResponses([
        fauxAssistantMessage(fauxText("long ".repeat(30_000))),
        fauxAssistantMessage(fauxText("Summary of the earlier chat.")),
        fauxAssistantMessage(fauxText("Second reply.")),
      ]);
      await instance.updateSettings({ model: "tight/small" });
    });
    const chat = newChatId();
    await kiko.call("chat.send", { sessionId: chat, text: "write a lot" });
    await kiko.reply(chat, "long long");
    const warn = vi.spyOn(console, "warn");
    await runInDurableObject(kiko.stub, (instance: TockDO) => {
      const session = Object.getPrototypeOf(instance.harness.session(ROOT_SESSION)) as { entries: (...args: unknown[]) => Promise<unknown> };
      const entries = session.entries;
      vi.spyOn(session, "entries").mockImplementation(function (this: unknown, ...args: unknown[]) {
        return (args[0] as { order?: string } | undefined)?.order === "descending" ? Promise.reject(new Error("transcript unreadable")) : entries.apply(this, args);
      });
    });
    await kiko.call("chat.send", { sessionId: chat, text: "and now?" });
    await kiko.until(() => (warn.mock.calls.some((call) => String(call[0]).startsWith("consolidateSessionMemory failed")) ? true : undefined), "the compaction warning");
    expect(warn.mock.calls.find((call) => String(call[0]).startsWith("consolidateSessionMemory failed"))?.[1]).toBe("transcript unreadable");
    kiko.close();
  }, 30_000);
});
