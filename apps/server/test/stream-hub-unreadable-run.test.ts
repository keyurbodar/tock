import { newChatId } from "@kiko/protocol";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, it, vi } from "vitest";
import { connect } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

describe("a chat whose run the hub cannot read", () => {
  it("tells its viewers why, and still delivers the reply", async () => {
    const kiko = await connect("hub-unreadable-run@test", [fauxAssistantMessage(fauxText("Answered."))]);
    const chat = newChatId();
    await kiko.call("session.create", { threadId: chat });
    const feed = await kiko.chat(chat);
    await runInDurableObject(kiko.stub, (instance) => {
      const storage = instance.harness.storage.bind(instance.harness);
      vi.spyOn(instance.harness, "storage").mockImplementation(async () => {
        const real = await storage();
        return new Proxy(real, {
          get: (target, key) => {
            const value = Reflect.get(target, key) as unknown;
            if (typeof value !== "function") return value;
            if (key !== "submission") return value.bind(target);
            return () => Promise.reject(new Error("submission unreadable"));
          },
        });
      });
    });
    await kiko.call("chat.send", { sessionId: chat, text: "hello" });
    await feed.until(() => feed.events.find((event) => event.type === "update" && event.error === "submission unreadable"), "the viewer to hear why");
    await kiko.reply(chat, "Answered.");
    kiko.close();
  }, 30_000);
});
