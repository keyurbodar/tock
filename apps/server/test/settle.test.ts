import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxProvider, type MutableModels } from "@earendil-works/pi-ai";
import { NEWEST_SETTLED_KEPT, resolveAutoSettlementAt } from "../src/core/threads";
import type { TockDO } from "../src/do.js";
import type { Env } from "../src/types.js";

const testEnv = env as unknown as Env;
const DAY = 86_400_000;

type Frame = { id?: string; type: string; data?: unknown; event?: string; payload?: unknown };
type Row = { id: string; title: string; preview: string; messageCount: number; mine: boolean; busy: boolean; meta: { archived: boolean; settledAt: number | null; pinned: boolean } };
type List = { threads: Row[]; olderSettled: { before: number; count: number } | null };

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
    for (let t = 0; t < 250; t++) {
      const reply = frames.find((f) => f.id === id && (f.type === "ok" || f.type === "error"));
      if (reply) return reply;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`no reply to ${type}`);
  };
  return { ws, request, frames, stub };
}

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
  it("keeps the newest settled chats and pages the older ones by settle time", async () => {
    const { ws, request } = await connect("settled-pages@test");
    const ids: string[] = [];
    for (let i = 0; i < NEWEST_SETTLED_KEPT + 7; i++) ids.push(((await request("session.create")).data as { id: string }).id);
    for (const threadId of ids) {
      await request("thread.update", { threadId, archived: true });
      await new Promise((r) => setTimeout(r, 2));
    }
    const list = (await request("session.list")).data as List;
    const settled = list.threads.filter((row) => row.meta.archived);
    expect(settled.length).toBeGreaterThanOrEqual(NEWEST_SETTLED_KEPT);
    expect(list.olderSettled).not.toBeNull();
    expect(settled.length + list.olderSettled!.count).toBe(ids.length);

    const first = (await request("session.settled", { before: { settledAt: list.olderSettled!.before }, limit: 4 })).data as Row[];
    expect(first.length).toBe(Math.min(4, list.olderSettled!.count));
    expect(first.every((row) => row.meta.settledAt! < list.olderSettled!.before)).toBe(true);
    const last = first.at(-1)!;
    const rest = (await request("session.settled", { before: { settledAt: last.meta.settledAt, threadId: last.id }, limit: 25 })).data as Row[];
    const paged = [...first, ...rest].map((row) => row.id);
    expect(new Set(paged).size).toBe(list.olderSettled!.count);
    expect(paged.some((id) => settled.some((row) => row.id === id))).toBe(false);
    ws.close();
  });

  it("settles idle chats on the sweep, and a new message brings a settled chat back", async () => {
    const { ws, request, stub } = await connect("auto-settle@test");
    const idle = ((await request("session.create")).data as { id: string }).id;
    const threadId = crypto.randomUUID();
    await request("chat.send", { sessionId: threadId, text: "hello" });
    await runInDurableObject(stub, async (instance) => {
      const threads = (instance as unknown as { threads: { autoSettle: (now: number, held: () => boolean) => { threadId: string }[] } }).threads;
      expect(threads.autoSettle(Date.now() + 8 * DAY, () => false).map((change) => change.threadId)).toContain(idle);
    });
    const list = (await request("session.list")).data as List;
    expect(list.threads.find((row) => row.id === idle)?.meta.archived).toBe(true);
    await request("thread.update", { threadId, archived: true });
    await request("chat.send", { sessionId: threadId, text: "one more thing" });
    const after = (await request("session.list")).data as List;
    expect(after.threads.find((row) => row.id === threadId)?.meta).toMatchObject({ archived: false, settledAt: null });
    ws.close();
  });

  it("lists a chat's summary kept at write time, and finds it by server search", async () => {
    const { ws, request, frames } = await connect("summary-rows@test");
    const threadId = crypto.randomUUID();
    await request("chat.send", { sessionId: threadId, text: "Plan the **Lisbon** offsite" });
    const sent = ((await request("session.list")).data as List).threads.find((row) => row.id === threadId);
    expect(sent?.title).toBe("Plan the Lisbon offsite");
    for (let t = 0; t < 250 && !frames.some((f) => f.event === "session.status" && (f.payload as { busy: boolean }).busy === false); t++) await new Promise((r) => setTimeout(r, 20));
    let row: Row | undefined;
    for (let t = 0; t < 100 && row?.messageCount !== 2; t++) {
      row = ((await request("session.list")).data as List).threads.find((item) => item.id === threadId);
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(row).toMatchObject({ title: "Plan the Lisbon offsite", preview: "reply 0", mine: false, messageCount: 2 });
    const found = (await request("session.search", { query: "lisbon" })).data as Row[];
    expect(found.map((item) => item.id)).toContain(threadId);
    expect(((await request("session.search", { query: "nothing like this" })).data as Row[]).length).toBe(0);
    ws.close();
  });
});
