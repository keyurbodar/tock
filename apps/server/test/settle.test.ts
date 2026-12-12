import { newChatId } from "@kiko/protocol";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { MISSING_THREADS } from "../src/channels/sidebar-sql.js";
import type { Threads } from "../src/channels/Threads.js";
import { domainOf } from "./support/domain.js";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { NEWEST_SETTLED_KEPT } from "../src/channels/Threads.js";
import { resolveAutoSettlementAt } from "../src/channels/thread-row.js";
import { connect, until } from "./support/rpc.js";

const DAY = 86_400_000;

// A warm conversation for every scripted reply the list tests send.
const replies = () => Array.from({ length: 5 }, (_, index) => fauxAssistantMessage(`reply ${index}`));

type Row = { id: string; title: string; preview: string; messageCount: number; mine?: boolean; busy: boolean; meta: { archived: boolean; settledAt: number | null; pinned: boolean } };

type Candidate = Parameters<typeof resolveAutoSettlementAt>[0]["thread"];
const candidate: Candidate = { id: "t", archived: 0, deleted: 0, unsettled_at: null, pinned: 0, snoozed_until: null, updated_at: null, created_at: 0 };

describe("auto-settle (t3code resolveAutoSettlementAt)", () => {
  const now = 100 * DAY;
  const at = (thread: Partial<typeof candidate>, held = false) => resolveAutoSettlementAt({ thread: { ...candidate, ...thread }, held, nowMs: now, autoSettleAfterDays: 7 });

  it("settles a chat idle past the default, dated at its last activity", () => {
    expect(at({ created_at: now - 8 * DAY })).toBe(now - 8 * DAY);
    expect(at({ created_at: now - 30 * DAY, updated_at: now - 9 * DAY })).toBe(now - 9 * DAY);
    expect(at({ created_at: now - 30 * DAY, updated_at: now - 6 * DAY })).toBeNull();
  });

  it("never settles a pinned, snoozed, held, settled or hand-unsettled chat", () => {
    const old = { created_at: now - 30 * DAY };
    expect(at({ ...old, pinned: 1 })).toBeNull();
    expect(at({ ...old, snoozed_until: now + DAY })).toBeNull();
    expect(at(old, true)).toBeNull();
    expect(at({ ...old, archived: 1 })).toBeNull();
    expect(at({ ...old, unsettled_at: now - 20 * DAY })).toBeNull();
  });

  it("counts a snooze that woke as activity", () => {
    expect(at({ created_at: now - 30 * DAY, snoozed_until: now - 2 * DAY })).toBeNull();
    expect(at({ created_at: now - 30 * DAY, snoozed_until: now - 10 * DAY })).toBe(now - 10 * DAY);
  });
});

describe("session list", () => {
  it("repairs only missing sessions and keeps every chat tied at the paging boundary", async () => {
    const kiko = await connect("settled-ties@test", replies());
    await runInDurableObject(kiko.stub, (instance, state) => {
      const sql = state.storage.sql;
      const domain = domainOf(instance);
      const threads = (instance as unknown as { threads: Threads["Service"] }).threads;
      sql.exec("INSERT INTO tock_threads(id, session, created_at, deleted) VALUES ('gone', 'removed', 1, 1)");
      sql.exec("INSERT INTO tock_subagents(task_id, conversation_id, started_at) VALUES ('child', 'sub', 1)");
      for (let i = 0; i < NEWEST_SETTLED_KEPT + 2; i++) {
        sql.exec("INSERT INTO tock_threads(id, session, created_at, archived, settled_at) VALUES (?, ?, 1, 1, ?)",
          `t${i}`, `s${i}`, i === 0 ? null : Math.max(2, i));
      }
      expect(sql.exec(MISSING_THREADS, JSON.stringify(["s1", "removed", "sub", "orphan"])).toArray()).toEqual([{ session: "orphan" }]);
      const cut = domain.runSync(threads.settledCut());
      expect(cut).toEqual({ before: 2, count: 1 });
      const settled = domain.runSync(threads.list(cut!.before)).filter((r) => r.meta.archived);
      expect(settled).toHaveLength(NEWEST_SETTLED_KEPT + 1);
      expect(domain.runSync(threads.settledPage({ settledAt: 2 }, 10)).map((r) => r.id)).toEqual(["t0"]);
    });
    kiko.close();
  });

  it("keeps the newest settled chats and pages the older ones by settle time", async () => {
    const kiko = await connect("settled-pages@test", replies());
    const ids: string[] = [];
    for (let i = 0; i < NEWEST_SETTLED_KEPT + 7; i++) ids.push((await kiko.call("session.create")).id);
    for (const threadId of ids) {
      await kiko.call("thread.update", { threadId, archived: true });
      await new Promise((r) => setTimeout(r, 2));
    }
    const list = await kiko.call("session.list");
    const settled = list.threads.filter((row) => row.meta.archived);
    expect(settled.length).toBeGreaterThanOrEqual(NEWEST_SETTLED_KEPT);
    expect(list.olderSettled).not.toBeNull();
    expect(settled.length + list.olderSettled!.count).toBe(ids.length);

    const first = (await kiko.call("session.settled", { before: { settledAt: list.olderSettled!.before }, limit: 4 })).threads;
    expect(first.length).toBe(Math.min(4, list.olderSettled!.count));
    expect(first.every((row) => row.meta.settledAt! < list.olderSettled!.before)).toBe(true);
    const last = first.at(-1)!;
    const rest = (await kiko.call("session.settled", { before: { settledAt: last.meta.settledAt ?? 0, threadId: last.id }, limit: 25 })).threads;
    const paged: string[] = [...first, ...rest].map((row: Row) => row.id);
    expect(new Set(paged).size).toBe(list.olderSettled!.count);
    expect(paged.some((id) => settled.some((row) => row.id === id))).toBe(false);
    kiko.close();
  });

  it("settles idle chats on the sweep, and a new message brings a settled chat back", async () => {
    const kiko = await connect("auto-settle@test", replies());
    const idle = (await kiko.call("session.create")).id;
    const threadId = newChatId();
    await kiko.call("chat.send", { sessionId: threadId, text: "hello" });
    await runInDurableObject(kiko.stub, async (instance) => {
      const domain = domainOf(instance);
      const threads = (instance as unknown as { threads: Threads["Service"] }).threads;
      expect(domain.runSync(threads.autoSettle(Date.now() + 8 * DAY, () => false)).map((change) => change.threadId)).toContain(idle);
    });
    const list = await kiko.call("session.list");
    expect(list.threads.find((row) => row.id === idle)?.meta.archived).toBe(true);
    await kiko.call("thread.update", { threadId, archived: true });
    await kiko.call("chat.send", { sessionId: threadId, text: "one more thing" });
    const after = await kiko.call("session.list");
    expect(after.threads.find((row) => row.id === threadId)?.meta).toMatchObject({ archived: false, settledAt: null });
    kiko.close();
  });

  it("lists a chat's summary kept at write time, and finds it by server search", async () => {
    const kiko = await connect("summary-rows@test", replies());
    const threadId = newChatId();
    await kiko.call("chat.send", { sessionId: threadId, text: "Plan the **Lisbon** offsite" });
    const sent = (await kiko.call("session.list")).threads.find((row) => row.id === threadId);
    expect(sent?.title).toBe("Plan the Lisbon offsite");
    await until(
      () => kiko.events.find((event) => event.event === "session.status" && (event.payload as { busy: boolean }).busy === false),
      "the run's end",
    );
    let row: Row | undefined;
    for (let t = 0; t < 100 && row?.messageCount !== 2; t++) {
      row = (await kiko.call("session.list")).threads.find((item) => item.id === threadId);
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(row).toMatchObject({ title: "Plan the Lisbon offsite", preview: "reply 0", mine: false, messageCount: 2 });
    const found = (await kiko.call("session.search", { query: "lisbon" })).threads;
    expect(found.map((item) => item.id)).toContain(threadId);
    expect((await kiko.call("session.search", { query: "nothing like this" })).threads.length).toBe(0);
    kiko.close();
  });
});
