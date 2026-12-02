import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { connect, pendingAsk, until, type Message } from "./support/rpc.js";

const askBranch = () =>
  fauxAssistantMessage([fauxToolCall("ask_owner", { kind: "question", question: "Which branch?", options: ["main", "release/2.4"] })], { stopReason: "toolUse" });
const userTexts = (list: Message[]) => list.filter((message) => message.role === "user").map((message) => JSON.stringify(message.content));

type Queued = { operationId: string; text: string };

describe("queued sends", () => {
  it("acks by operationId, dedupes a resend, and lists queued sends by id", async () => {
    const tock = await connect("queue-ack@test", [askBranch(), fauxAssistantMessage(fauxText("Based on main.")), fauxAssistantMessage(fauxText("Queued handled."))]);
    const sessionId = crypto.randomUUID();
    const feed = await tock.chat(sessionId);
    await tock.call("chat.send", { sessionId, text: "pick a branch", operationId: "op-first" });
    await until(() => tock.messages(sessionId).then(pendingAsk), "ask.pending");

    const first = await tock.call("chat.send", { sessionId, text: "queued behind the ask", operationId: "op-queued" });
    expect(first).toMatchObject({ operationId: "op-queued", accepted: true });
    const again = await tock.call("chat.send", { sessionId, text: "queued behind the ask", operationId: "op-queued" });
    expect(again).toMatchObject({ operationId: "op-queued", accepted: false });

    // A fresh subscription carries the queue as the server holds it, keyed by the client's operation ids.
    const reload = await tock.chat(sessionId);
    const snapshot = await until(() => reload.last("snapshot"), "the reloaded snapshot");
    expect(snapshot.queued).toEqual([{ operationId: "op-queued", text: "queued behind the ask" }] satisfies Queued[]);

    await tock.call("ask.answer", { sessionId, answer: "main" });
    const list = await tock.reply(sessionId, "Queued handled.");
    expect(userTexts(list).filter((text) => text.includes("queued behind the ask"))).toHaveLength(1);
    const empty = await tock.chat(sessionId);
    expect((await until(() => empty.last("snapshot"), "the drained snapshot")).queued).toEqual([]);
    expect(feed.last("update")).toBeDefined();
    tock.close();
  }, 30_000);

  it("delivers an ask answer while a message is queued, and keeps the queued message", async () => {
    const tock = await connect("queue-ask@test", [askBranch(), fauxAssistantMessage(fauxText("Based on main.")), fauxAssistantMessage(fauxText("Running the long job."))]);
    const sessionId = crypto.randomUUID();
    const feed = await tock.chat(sessionId);
    await tock.call("chat.send", { sessionId, text: "help me pick a branch", operationId: "op-ask" });
    await until(() => tock.messages(sessionId).then(pendingAsk), "ask.pending");
    await tock.call("chat.send", { sessionId, text: "run the long job", operationId: "op-long" });

    expect(await tock.call("ask.answer", { sessionId, answer: "main" })).toEqual({ answered: true });
    const list = await tock.reply(sessionId, "Running the long job.");
    const result = list.find((message) => message.role === "toolResult" && message.toolName === "ask_owner");
    expect(JSON.stringify(result?.content)).toContain("main");
    expect(list.some((message) => message.role === "assistant" && JSON.stringify(message.content).includes("Based on main."))).toBe(true);
    expect(userTexts(list).some((text) => text.includes("run the long job"))).toBe(true);
    expect(feed.last("synced")).toBeDefined();
    tock.close();
  }, 30_000);

  it("Stop aborts the run but keeps the queued send, which then runs", async () => {
    const tock = await connect("queue-abort@test", [askBranch(), fauxAssistantMessage(fauxText("Second answered."))]);
    const sessionId = crypto.randomUUID();
    await tock.chat(sessionId);
    await tock.call("chat.send", { sessionId, text: "help me pick a branch", operationId: "op-run" });
    await until(() => tock.messages(sessionId).then(pendingAsk), "ask.pending");
    await tock.call("chat.send", { sessionId, text: "second message queued", operationId: "op-second" });

    expect(await tock.call("chat.abort", { sessionId })).toMatchObject({ aborted: true });
    const list = await tock.reply(sessionId, "Second answered.");
    expect(userTexts(list).some((text) => text.includes("second message queued"))).toBe(true);
    tock.close();
  }, 30_000);

  it("Stop on a chat waiting on an ask settles the ask for every surface", async () => {
    const tock = await connect("queue-abort-ask@test", [askBranch()]);
    const sessionId = crypto.randomUUID();
    const feed = await tock.chat(sessionId);
    await tock.call("chat.send", { sessionId, text: "help me pick a branch", operationId: "op-ask" });
    await until(() => tock.messages(sessionId).then(pendingAsk), "ask.pending");

    await tock.call("chat.abort", { sessionId });
    await until(
      () => tock.events.find((event) => event.event === "session.needs" && (event.payload as { needs: unknown }).needs === null),
      "session.needs cleared",
    );
    const reload = await tock.chat(sessionId);
    expect(pendingAsk((await until(() => reload.last("snapshot"), "the reloaded snapshot")).entries.flatMap((entry) => entry.model ?? []))).toBeUndefined();
    const row = (await tock.call("session.list")).threads.find((session) => session.id === sessionId);
    expect(row).toBeDefined();
    expect(row?.needs ?? null).toBeNull();
    expect((await tock.fails("ask.answer", { sessionId, answer: "main" })).message).toContain("no_pending_ask");
    expect(feed.last("update")).toBeDefined();
    tock.close();
  }, 30_000);
});
