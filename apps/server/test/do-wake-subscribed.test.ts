import { newChatId } from "@kiko/protocol";
import { evictDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { connect, until } from "./support/rpc.js";

const THREADS = 12;

describe("DO wake with subscribed chats (D2)", () => {
  it("answers the first RPC on a hibernated socket with subscribed chats within 150 ms of the wake", async () => {
    const owner = "wake-subscribed@test";
    const kiko = await connect(owner, Array.from({ length: THREADS + 5 }, (_, i) => fauxAssistantMessage(`reply ${i}`)));
    const threads = Array.from({ length: THREADS }, () => newChatId());
    for (const [i, threadId] of threads.entries()) {
      await kiko.call("chat.send", { sessionId: threadId, text: `hello ${i}`, operationId: `op-${i}` });
      await kiko.reply(threadId, `reply`);
    }
    kiko.close();

    const res = await SELF.fetch("https://kiko.local/ws", { headers: { upgrade: "websocket", "x-kiko-owner": owner } });
    const ws = res.webSocket!;
    ws.accept();
    const answers = new Map<string, () => void>();
    ws.addEventListener("message", (ev) => {
      const frame = JSON.parse(String(ev.data)) as { _tag?: string; requestId?: string; values?: Array<{ type: string }> };
      const key = frame._tag === "Exit" ? frame.requestId : frame._tag === "Chunk" && frame.values?.some((v) => v.type === "synced") ? frame.requestId : undefined;
      if (key) answers.get(key)?.();
    });
    const request = (id: string, tag: string, payload: unknown) =>
      new Promise<void>((resolve) => {
        answers.set(id, resolve);
        ws.send(JSON.stringify({ _tag: "Request", id, tag, payload, headers: [] }));
      });
    for (const [i, threadId] of threads.entries()) await request(`sub-${i}`, "chat.subscribe", { sessionId: threadId });

    const runs: number[] = [];
    for (let run = 0; run < 7; run++) {
      await evictDurableObject(kiko.stub);
      const started = performance.now();
      await request(`owner-${run}`, "owner.get", {});
      runs.push(performance.now() - started);
    }
    const fastest = Math.min(...runs);
    console.log(`DO_WAKE_SUBSCRIBED_MS ${JSON.stringify(runs.map((ms) => Math.round(ms)))} fastest ${Math.round(fastest)}`);
    expect(fastest).toBeLessThanOrEqual(150);
    ws.close();
  }, 120_000);

  it("answers the first RPC after a wake before it restores the subscribed chats", async () => {
    const owner = "wake-order@test";
    const kiko = await connect(owner, Array.from({ length: THREADS + 5 }, (_, i) => fauxAssistantMessage(`reply ${i}`)));
    const threads = Array.from({ length: THREADS }, () => newChatId());
    for (const [i, threadId] of threads.entries()) {
      await kiko.call("chat.send", { sessionId: threadId, text: `hello ${i}`, operationId: `op-${i}` });
      await kiko.reply(threadId, `reply`);
    }
    kiko.close();

    const res = await SELF.fetch("https://kiko.local/ws", { headers: { upgrade: "websocket", "x-kiko-owner": owner } });
    const ws = res.webSocket!;
    ws.accept();
    const frames: string[] = [];
    const answers = new Map<string, () => void>();
    ws.addEventListener("message", (ev) => {
      const frame = JSON.parse(String(ev.data)) as { _tag?: string; requestId?: string; values?: Array<{ type?: string; event?: string }> };
      const values = frame.values ?? [];
      frames.push(frame._tag === "Exit" ? `answer:${frame.requestId}` : values.some((v) => v.event === "session.status") ? "restored" : "other");
      const key = frame._tag === "Exit" ? frame.requestId : values.some((v) => v.type === "synced" || v.event === "events.subscribed") ? frame.requestId : undefined;
      if (key) answers.get(key)?.();
    });
    const request = (id: string, tag: string, payload: unknown) =>
      new Promise<void>((resolve) => {
        answers.set(id, resolve);
        ws.send(JSON.stringify({ _tag: "Request", id, tag, payload, headers: [] }));
      });
    for (const [i, threadId] of threads.entries()) await request(`sub-${i}`, "chat.subscribe", { sessionId: threadId });
    await request("events", "events.subscribe", {});

    await evictDurableObject(kiko.stub);
    frames.length = 0;
    await request("owner", "owner.get", {});
    await until(() => (frames.filter((frame) => frame === "restored").length >= THREADS ? true : undefined), "the subscribed chats restored after the wake");
    expect(frames.indexOf("answer:owner")).toBeLessThan(frames.indexOf("restored"));
    ws.close();
  }, 120_000);
});

