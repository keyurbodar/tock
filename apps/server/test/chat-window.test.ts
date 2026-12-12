import { newChatId } from "@kiko/protocol";
import { SELF } from "./support/self.js";
import { fauxAssistantMessage, fauxText, fauxToolCall, type FauxResponseFactory } from "@earendil-works/pi-ai";
import type { ChatEvent, EntryRecord } from "@kiko/protocol";
import { describe, expect, it } from "vitest";
import { connect } from "./support/rpc.js";

const BIG = "lorem ipsum dolor sit amet ".repeat(800); // ~21 KB of tool output

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((b: { text?: string }) => b.text ?? "").join("") : "";

/**
 * Answers from the transcript instead of a fixed script, so background requests (thread naming) cannot shift the
 * answers: "question N" gets "answer N"; the big turn writes a ~21 KB file, reads it back, then answers.
 */
const respond: FauxResponseFactory = (context) => {
  const messages = context.messages;
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const asked = textOf(lastUser?.content);
  const question = /question (\d+)/.exec(asked);
  if (question) return fauxAssistantMessage(fauxText(`answer ${question[1]}`));
  if (asked.includes("write and read big.txt")) {
    const after = messages.slice(messages.lastIndexOf(lastUser!) + 1).filter((m) => m.role === "toolResult").length;
    if (after === 0) return fauxAssistantMessage([fauxToolCall("file_write", { path: "big.txt", content: BIG })], { stopReason: "toolUse" });
    if (after === 1) return fauxAssistantMessage([fauxToolCall("file_read", { path: "big.txt" })], { stopReason: "toolUse" });
    return fauxAssistantMessage(fauxText("read it"));
  }
  return fauxAssistantMessage(fauxText("ok"));
};

/** A chat of `turns` short turns, then one turn whose tool reads back a ~21 KB file. */
async function longChat(owner: string, turns: number) {
  const kiko = await connect(owner, Array.from({ length: turns * 2 + 40 }, () => respond) as never);
  const threadId = newChatId();
  for (let i = 0; i < turns; i++) {
    await kiko.call("chat.send", { sessionId: threadId, text: `question ${i}`, operationId: `op-${i}` });
    await kiko.reply(threadId, `answer ${i}`);
  }
  await kiko.call("chat.send", { sessionId: threadId, text: "write and read big.txt", operationId: "op-big" });
  await kiko.reply(threadId, "read it");
  return { kiko, threadId };
}

/** Opens a raw socket the way a returning browser does and returns the cold-open frame: its bytes and events. */
async function coldOpen(owner: string, threadId: string) {
  const res = await SELF.fetch("https://kiko.local/ws", { headers: { upgrade: "websocket", "x-kiko-owner": owner } });
  const ws = res.webSocket!;
  ws.accept();
  const frame = new Promise<{ bytes: number; events: ChatEvent[] }>((resolve) => {
    ws.addEventListener("message", (ev) => {
      const parsed = JSON.parse(String(ev.data)) as { _tag?: string; values?: ChatEvent[] };
      if (parsed._tag === "Chunk" && parsed.values?.some((e) => e.type === "synced")) {
        resolve({ bytes: new TextEncoder().encode(String(ev.data)).byteLength, events: parsed.values });
      }
    });
  });
  ws.send(JSON.stringify({ _tag: "Request", id: "cold", tag: "chat.subscribe", payload: { sessionId: threadId }, headers: [] }));
  const opened = await frame;
  ws.close();
  return opened;
}

const toolResults = (entries: readonly EntryRecord[]) =>
  entries.flatMap((entry) => (entry.model ?? []).filter((m) => m.role === "toolResult").map((m) => ({ entry, message: m })));

describe("C4 bounded cold open, history and tool output", () => {
  it("opens a long chat in one bounded frame, pages the rest, and fetches omitted tool output", async () => {
    const owner = "chat-window@test";
    const { kiko, threadId } = await longChat(owner, 40);
    const all = (await kiko.messages(threadId)).length;

    const { bytes, events } = await coldOpen(owner, threadId);
    const snapshot = events.find((e): e is Extract<ChatEvent, { type: "snapshot" }> => e.type === "snapshot")!;
    expect(bytes).toBeLessThanOrEqual(64 * 1024);
    expect(snapshot.entries.length).toBeLessThanOrEqual(60);
    expect(snapshot.window!.hasOlder).toBe(true);
    const read = toolResults(snapshot.entries).find(({ message }) => message.role === "toolResult" && message.toolName === "file_read")!;
    expect(read.message).toMatchObject({ content: [], body: { omitted: true } });
    expect(JSON.stringify(snapshot)).not.toContain(BIG.slice(0, 200));

    const output = await kiko.call("chat.toolOutput", { sessionId: threadId, entryId: read.entry.id });
    expect(JSON.stringify(output.body)).toContain(BIG.slice(0, 200));

    const seen = new Set(snapshot.entries.map((e) => e.id));
    let cursor = snapshot.window!.oldestCursor;
    let hasOlder = snapshot.window!.hasOlder;
    while (hasOlder && cursor) {
      const page = await kiko.call("chat.history", { sessionId: threadId, before: cursor, limit: 60 });
      expect(page.entries.length).toBeLessThanOrEqual(60);
      for (const entry of page.entries) {
        expect(seen.has(entry.id)).toBe(false);
        seen.add(entry.id);
      }
      cursor = page.oldestCursor;
      hasOlder = page.hasOlder;
    }
    expect(seen.size).toBeGreaterThan(80);
    expect(all).toBeGreaterThan(0);
    kiko.close();
  }, 60_000);

  it("keeps the cold open the same size whatever the chat's length", async () => {
    const sizes: number[] = [];
    for (const [owner, turns] of [["wire-30@test", 30], ["wire-90@test", 90]] as const) {
      const { kiko, threadId } = await longChat(owner, turns);
      sizes.push((await coldOpen(owner, threadId)).bytes);
      kiko.close();
    }
    for (const size of sizes) expect(size).toBeLessThanOrEqual(64 * 1024);
    expect(Math.abs(sizes[1]! - sizes[0]!)).toBeLessThan(4 * 1024);
  }, 120_000);
});
