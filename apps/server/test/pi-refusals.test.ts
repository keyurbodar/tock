import { newChatId } from "@kiko/protocol";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connect, pendingAsk, until } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

describe("chat requests when pi refuses", () => {
  it("fails session.create when pi cannot create a session, and lists no thread for it", async () => {
    const kiko = await connect("pi-refuses-create@test");
    const before = (await kiko.call("session.list")).threads.length;
    await runInDurableObject(kiko.stub, (instance) => {
      vi.spyOn(instance.harness.sessions, "create").mockRejectedValue(new Error("pi store unavailable"));
    });
    expect(await kiko.fails("session.create")).toEqual({ code: "request_failed", message: "pi store unavailable" });
    expect((await kiko.call("session.list")).threads).toHaveLength(before);
    kiko.close();
  }, 20_000);

  it("fails the first send of a new chat when pi cannot create its session, and binds the chat to nothing", async () => {
    const kiko = await connect("pi-refuses-draft@test", [fauxAssistantMessage(fauxText("never"))]);
    const before = (await kiko.call("session.list")).threads.length;
    await runInDurableObject(kiko.stub, (instance) => {
      vi.spyOn(instance.harness.sessions, "create").mockRejectedValue(new Error("pi store unavailable"));
    });
    const draft = newChatId();
    expect(await kiko.fails("chat.send", { sessionId: draft, text: "hello" })).toEqual({ code: "request_failed", message: "pi store unavailable" });
    expect((await kiko.call("session.list")).threads).toHaveLength(before);
    kiko.close();
  }, 20_000);

  it("fails a send that must end the run waiting on an ask when pi cannot abort that run", async () => {
    const kiko = await connect("pi-refuses-abort@test", [
      fauxAssistantMessage([fauxToolCall("ask_owner", { kind: "approval", question: "Deploy?", summary: "Ships it" })], { stopReason: "toolUse" }),
      fauxAssistantMessage(fauxText("never")),
    ]);
    const chat = newChatId();
    await kiko.call("chat.send", { sessionId: chat, text: "ship it" });
    await until(() => kiko.messages(chat).then((list) => (pendingAsk(list) ? list : undefined)), "the pending ask");
    await runInDurableObject(kiko.stub, (instance) => {
      vi.spyOn(instance.harness, "abort").mockRejectedValue(new Error("pi abort refused"));
    });
    expect(await kiko.fails("chat.send", { sessionId: chat, text: "something else" })).toEqual({ code: "request_failed", message: "pi abort refused" });
    kiko.close();
  }, 20_000);
});

describe("chat sends when pi's live state cannot be read", () => {
  it("still runs the send, and logs which chat's live state it could not read", async () => {
    const kiko = await connect("pi-live-unreadable@test", [fauxAssistantMessage(fauxText("Answered anyway."))]);
    const chat = newChatId();
    await kiko.call("session.create", { threadId: chat });
    const logged: string[] = [];
    for (const level of ["log", "warn", "error", "info"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
    }
    await runInDurableObject(kiko.stub, (instance) => {
      const storage = instance.harness.storage.bind(instance.harness);
      vi.spyOn(instance.harness, "storage").mockImplementation(async () => {
        const real = await storage();
        return new Proxy(real, {
          get: (target, key) => {
            const value = Reflect.get(target, key) as unknown;
            if (typeof value !== "function") return value;
            if (key !== "findDocument") return value.bind(target);
            return (query: { kind: string }, ...rest: unknown[]) =>
              query.kind === "pi.live" ? Promise.reject(new Error("live doc unreadable")) : Reflect.apply(value, target, [query, ...rest]);
          },
        });
      });
    });
    await kiko.call("chat.send", { sessionId: chat, text: "hello" });
    await kiko.reply(chat, "Answered anyway.");
    expect(logged.some((line) => line.includes("pi.live") && line.includes("failed")), logged.join("\n")).toBe(true);
    kiko.close();
  }, 20_000);
});
