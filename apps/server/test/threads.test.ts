import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxProvider, type MutableModels } from "@earendil-works/pi-ai";
import { CHANNEL_ICONS, CHANNEL_TONES } from "@tock/protocol";
import { CHARS as TITLE_CHARS, WORDS as TITLE_WORDS } from "../src/core/namer";
import type { TockDO } from "../src/do.js";
import type { Env } from "../src/types.js";

const testEnv = env as unknown as Env;

type Frame = { id?: string; type: string; data?: unknown; error?: unknown; event?: string; payload?: unknown };

async function connect(owner: string) {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(owner)) as DurableObjectStub<TockDO>;
  await runInDurableObject(stub, async (instance) => {
    const faux = fauxProvider();
    (instance as unknown as { models: MutableModels }).models.setProvider(faux.provider);
    faux.setResponses(Array.from({ length: 5 }, (_, i) => fauxAssistantMessage(`reply ${i}`)));
    const model = faux.getModel();
    await instance.updateSettings({ model: `${model.provider}/${model.id}` });
  });
  const res = await SELF.fetch("https://tock.local/ws", { headers: { upgrade: "websocket", "x-tock-owner": owner } });
  const ws = res.webSocket!;
  ws.accept();
  const frames: Frame[] = [];
  ws.addEventListener("message", (ev) => frames.push(JSON.parse(String(ev.data))));
  let n = 0;
  const request = async (type: string, body: Record<string, unknown> = {}) => {
    const id = `r${n++}`;
    ws.send(JSON.stringify({ id, type, ...body }));
    for (let t = 0; t < 200; t++) {
      const reply = frames.find((f) => f.id === id && (f.type === "ok" || f.type === "error"));
      if (reply) return reply;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`no reply to ${type}`);
  };
  return { ws, request, frames };
}

type Listed = { id: string; title: string; preview: string; messageCount: number; updatedAt: number | null; mine: boolean; meta: { title: string | null; pinned: boolean; archived: boolean; unread: boolean; settledAt?: number | null } };
type List = { threads: Listed[]; olderSettled: { before: number; count: number } | null };

describe("thread metadata", () => {
  it("renames, pins, archives and deletes a thread by its public id", async () => {
    const { ws, request } = await connect("threads-meta@test");
    const threadId = crypto.randomUUID();
    expect((await request("chat.send", { sessionId: threadId, text: "hello" })).type).toBe("ok");

    const before = Date.now();
    const updated = await request("thread.update", { threadId, title: "  Trip notes ", pinned: true, unread: true, folder: " Work ", snoozedUntil: 42 });
    const meta = (updated.data as { meta: Listed["meta"] & { pinnedAt: number; icon: string | null; tone: string | null; readAt: number } }).meta;
    expect(meta).toEqual({ title: "Trip notes", titleSource: "user", icon: meta.icon, tone: meta.tone, readAt: meta.readAt, pinned: true, pinnedAt: meta.pinnedAt, archived: false, settledAt: null, unread: true, folder: "Work", snoozedUntil: 42 });
    expect(meta.pinnedAt).toBeGreaterThanOrEqual(before);

    const repinned = await request("thread.update", { threadId, pinned: true });
    expect((repinned.data as { meta: { pinnedAt: number } }).meta.pinnedAt).toBe(meta.pinnedAt);

    const listed = (await request("session.list")).data as List;
    expect(listed.threads.find((s) => s.id === threadId)?.meta).toEqual(meta);

    // t3code thread.settle: settling clears the pin and the snooze, and dates the settle; thread.pin brings it back.
    const settled = (await request("thread.update", { threadId, archived: true })).data as { meta: Listed["meta"] & { settledAt: number | null; snoozedUntil: number | null } };
    expect(settled.meta).toMatchObject({ archived: true, pinned: false, snoozedUntil: null });
    expect(settled.meta.settledAt).toBeGreaterThanOrEqual(before);
    const pinnedBack = (await request("thread.update", { threadId, pinned: true })).data as { meta: Listed["meta"] & { settledAt: number | null } };
    expect(pinnedBack.meta).toMatchObject({ archived: false, settledAt: null, pinned: true });

    const unpinned = await request("thread.update", { threadId, pinned: false, folder: null, snoozedUntil: null });
    expect((unpinned.data as { meta: unknown }).meta).toMatchObject({ pinned: false, pinnedAt: null, folder: null, snoozedUntil: null });

    expect((await request("thread.delete", { threadId })).data).toEqual({ deleted: true });
    const after = (await request("session.list")).data as List;
    expect(after.threads.some((s) => s.id === threadId)).toBe(false);
    expect((await request("thread.update", { threadId, pinned: false })).type).toBe("error");
    ws.close();
  });

  it("names a chat from its first message over the socket, and an owner rename always wins", async () => {
    const { ws, request, frames } = await connect("threads-naming@test");
    const threadId = crypto.randomUUID();
    await request("chat.send", { sessionId: threadId, text: "Book me a flight to Lisbon for the conference next week" });
    const named = await until(frames, (f) => f.type === "event" && f.event === "thread.meta" && (f.payload as { threadId: string }).threadId === threadId);
    const meta = (named.payload as { meta: { title: string; icon: string; tone: string; titleSource: string } }).meta;
    expect(CHANNEL_ICONS).toContain(meta.icon);
    expect(CHANNEL_TONES).toContain(meta.tone);
    expect(meta.icon).toBe("airplane-tilt");
    expect(meta.titleSource).toBe("auto");
    expect(meta.title.split(" ").length).toBeLessThanOrEqual(TITLE_WORDS);
    expect(meta.title.length).toBeLessThanOrEqual(TITLE_CHARS);
    const renamed = await request("thread.update", { threadId, title: "Lisbon" });
    expect((renamed.data as { meta: { title: string; titleSource: string } }).meta).toMatchObject({ title: "Lisbon", titleSource: "user", icon: "airplane-tilt" });
    await request("chat.send", { sessionId: threadId, text: "and a hotel too" });
    const listed = (await request("session.list")).data as List;
    expect(listed.threads.find((s) => s.id === threadId)?.meta.title).toBe("Lisbon");
    ws.close();
  });

  it("keeps one read cursor: a finished reply reads unread until a client reports it seen", async () => {
    const { ws, request, frames } = await connect("threads-read@test");
    const threadId = crypto.randomUUID();
    await request("chat.send", { sessionId: threadId, text: "hello there" });
    const unread = await until(frames, (f) => f.type === "event" && f.event === "thread.meta" && (f.payload as { meta: { unread: boolean } }).meta.unread);
    const readAt = (unread.payload as { meta: { readAt: number } }).meta.readAt;
    expect(readAt).toBe(0);
    const listed = (await request("session.list")).data as List;
    expect(listed.threads.find((s) => s.id === threadId)?.meta.unread).toBe(true);
    const read = await request("thread.read", { threadId, at: Date.now() });
    expect((read.data as { meta: { unread: boolean; readAt: number } }).meta.unread).toBe(false);
    const stale = await request("thread.read", { threadId, at: 1 });
    expect((stale.data as { meta: { readAt: number } }).meta.readAt).toBeGreaterThan(1);
    const marked = await request("thread.update", { threadId, unread: true });
    expect((marked.data as { meta: { unread: boolean } }).meta.unread).toBe(true);
    const cleared = await request("thread.update", { threadId, unread: false });
    expect((cleared.data as { meta: { unread: boolean } }).meta.unread).toBe(false);
    ws.close();
  });
});

async function until(frames: Frame[], match: (frame: Frame) => boolean): Promise<Frame> {
  for (let t = 0; t < 250; t++) {
    const found = frames.find(match);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out waiting for a frame");
}
