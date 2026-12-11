import { newChatId } from "@kiko/protocol";
import { describe, expect, it } from "vitest";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { CHANNEL_ICONS, CHANNEL_TONES } from "@kiko/protocol";
import { CHARS as TITLE_CHARS, WORDS as TITLE_WORDS } from "../src/channels/namer.js";
import { connect, until } from "./support/rpc.js";

const replies = () => Array.from({ length: 5 }, (_, index) => fauxAssistantMessage(`reply ${index}`));

describe("thread metadata", () => {
  it("renames, pins, archives and deletes a thread by its public id", async () => {
    const kiko = await connect("threads-meta@test", replies());
    const threadId = newChatId();
    expect(await kiko.call("chat.send", { sessionId: threadId, text: "hello" })).toMatchObject({ accepted: true });

    const before = Date.now();
    const updated = await kiko.call("thread.update", { threadId, title: "  Trip notes ", pinned: true, unread: true, folder: " Work ", snoozedUntil: 42 });
    const meta = updated.meta!;
    expect(meta).toEqual({ title: "Trip notes", titleSource: "user", icon: meta.icon, tone: meta.tone, readAt: meta.readAt, pinned: true, pinnedAt: meta.pinnedAt, archived: false, settledAt: null, unread: true, folder: "Work", snoozedUntil: 42 });
    expect(meta.pinnedAt).toBeGreaterThanOrEqual(before);

    const repinned = await kiko.call("thread.update", { threadId, pinned: true });
    expect(repinned.meta?.pinnedAt).toBe(meta.pinnedAt);

    const listed = await kiko.call("session.list");
    expect(listed.threads.find((session) => session.id === threadId)?.meta).toEqual(meta);

    // t3code thread.settle: settling clears the pin and the snooze, and dates the settle; thread.pin brings it back.
    const settled = await kiko.call("thread.update", { threadId, archived: true });
    expect(settled.meta).toMatchObject({ archived: true, pinned: false, snoozedUntil: null });
    expect(settled.meta!.settledAt!).toBeGreaterThanOrEqual(before);
    const pinnedBack = await kiko.call("thread.update", { threadId, pinned: true });
    expect(pinnedBack.meta).toMatchObject({ archived: false, settledAt: null, pinned: true });

    const unpinned = await kiko.call("thread.update", { threadId, pinned: false, folder: null, snoozedUntil: null });
    expect(unpinned.meta).toMatchObject({ pinned: false, pinnedAt: null, folder: null, snoozedUntil: null });

    const styled = await kiko.call("thread.update", { threadId, icon: "star", tone: "rose" });
    expect(styled.meta).toMatchObject({ icon: "star", tone: "rose" });
    const clay = await kiko.call("thread.update", { threadId, icon: "star", tone: null });
    expect(clay.meta).toMatchObject({ icon: "star", tone: null });

    const createdId = newChatId();
    const created = await kiko.call("session.create", { title: "  Design ops ", threadId: createdId });
    expect(created).toEqual({ id: createdId });
    const withCreated = await kiko.call("session.list");
    expect(withCreated.threads.find((session) => session.id === createdId)?.meta).toMatchObject({
      title: "Design ops",
      titleSource: "user",
    });

    expect(await kiko.call("thread.delete", { threadId })).toEqual({ deleted: true });
    const after = await kiko.call("session.list");
    expect(after.threads.some((session) => session.id === threadId)).toBe(false);
    expect((await kiko.fails("thread.update", { threadId, pinned: false })).message).toContain("unknown_thread");
    kiko.close();
  }, 30_000);

  it("names a chat from its first message over the socket, and an owner rename always wins", async () => {
    const kiko = await connect("threads-naming@test", replies());
    const threadId = newChatId();
    await kiko.call("chat.send", { sessionId: threadId, text: "Book me a flight to Lisbon for the conference next week" });
    const named = await until(
      () => kiko.events.find((event) => event.event === "thread.meta" && (event.payload as { threadId: string }).threadId === threadId),
      "the named thread",
    );
    const meta = (named.payload as { meta: { title: string; icon: string; tone: string; titleSource: string } }).meta;
    expect(CHANNEL_ICONS).toContain(meta.icon);
    expect(CHANNEL_TONES).toContain(meta.tone);
    expect(meta.icon).toBe("airplane-tilt");
    expect(meta.titleSource).toBe("auto");
    expect(meta.title.split(" ").length).toBeLessThanOrEqual(TITLE_WORDS);
    expect(meta.title.length).toBeLessThanOrEqual(TITLE_CHARS);
    const renamed = await kiko.call("thread.update", { threadId, title: "Lisbon" });
    expect(renamed.meta).toMatchObject({ title: "Lisbon", titleSource: "user", icon: "airplane-tilt" });
    await kiko.call("chat.send", { sessionId: threadId, text: "and a hotel too" });
    const listed = await kiko.call("session.list");
    expect(listed.threads.find((session) => session.id === threadId)?.meta.title).toBe("Lisbon");
    kiko.close();
  }, 30_000);

  it("keeps one read cursor: a finished reply reads unread until a client reports it seen", async () => {
    const kiko = await connect("threads-read@test", replies());
    const threadId = newChatId();
    await kiko.call("chat.send", { sessionId: threadId, text: "hello there" });
    const unread = await until(
      () => kiko.events.find((event) => event.event === "thread.meta" && (event.payload as { meta: { unread: boolean } }).meta.unread),
      "the unread reply",
    );
    expect((unread.payload as { meta: { readAt: number } }).meta.readAt).toBe(0);
    const listed = await kiko.call("session.list");
    expect(listed.threads.find((session) => session.id === threadId)?.meta.unread).toBe(true);
    const read = await kiko.call("thread.read", { threadId, at: Date.now() });
    expect(read.meta).toMatchObject({ unread: false });
    const stale: { meta: { readAt: number } } = await kiko.call("thread.read", { threadId, at: 1 }) as never;
    expect(stale.meta.readAt).toBeGreaterThan(1);
    expect((await kiko.call("thread.update", { threadId, unread: true })).meta?.unread).toBe(true);
    expect((await kiko.call("thread.update", { threadId, unread: false })).meta?.unread).toBe(false);
    kiko.close();
  }, 30_000);
});
