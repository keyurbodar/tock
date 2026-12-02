import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxProvider, type MutableModels } from "@earendil-works/pi-ai";
import { ThreadIds } from "../src/core/threads";
import type { TockDO } from "../src/do.js";
import type { Env } from "../src/types.js";

const testEnv = env as unknown as Env;

type Frame = { id?: string; type: string; data?: unknown; error?: { code: string; message: string } };
type Row = { id: string; title: string; preview: string; messageCount: number };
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
  return { ws, request, stub };
}

/** A thread row pi knows nothing about: the shape left behind when pi loses a conversation a row still points at. */
async function addOrphan(stub: DurableObjectStub<TockDO>, threadId: string, session: string, title: string): Promise<void> {
  await runInDurableObject(stub, async (instance, state) => {
    state.storage.sql.exec(
      "INSERT INTO tock_threads (id, session, created_at, title, summary_title, preview, message_count, summary_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
      threadId,
      session,
      Date.now(),
      title,
      title,
      "a chat pi has forgotten",
      4,
    );
    // Rows load once in the constructor: re-read them so the insert is visible to the running object, as it is for a row
    // that was already in storage when the object started.
    (instance as unknown as { threads: ThreadIds }).threads = new ThreadIds(state.storage.sql);
  });
}

describe("a thread whose pi session is gone", () => {
  it("never fails session.list: the orphan keeps its stored meta and the real chats still show", async () => {
    const { request, stub } = await connect("orphan-list@test");
    const real = ((await request("session.create")).data as { id: string }).id;
    await request("chat.send", { sessionId: real, text: "remember this chat" });
    await new Promise((r) => setTimeout(r, 200));
    const orphan = "11111111-1111-4111-8111-111111111111";
    await addOrphan(stub, orphan, "999999999", "A chat pi forgot");

    const reply = await request("session.list");
    expect(reply.type).toBe("ok");
    const list = reply.data as List;
    const ids = list.threads.map((row) => row.id);
    expect(ids).toContain(orphan);
    expect(ids).toContain(real);
    const kept = list.threads.find((row) => row.id === orphan);
    expect(kept?.title).toBe("A chat pi forgot");
    expect(kept?.messageCount).toBe(4);
  });

  it("never fails session.search or session.settled either", async () => {
    const { request, stub } = await connect("orphan-search@test");
    const real = ((await request("session.create")).data as { id: string }).id;
    await new Promise((r) => setTimeout(r, 100));
    await addOrphan(stub, "22222222-2222-4222-8222-222222222222", "888888888", "Searchable orphan");

    const search = await request("session.search", { query: "orphan" });
    expect({ type: search.type, error: search.error }).toEqual({ type: "ok" });
    expect((search.data as Row[]).map((row) => row.id)).toContain("22222222-2222-4222-8222-222222222222");

    const settled = await request("session.settled", { before: { settledAt: Date.now() }, limit: 10 });
    expect(settled.type).toBe("ok");
    expect((settled.data as Row[]).map((row) => row.id)).not.toContain("22222222-2222-4222-8222-222222222222");
    const again = (await request("session.list")).data as List;
    expect(again.threads.map((row) => row.id)).toContain(real);
  });
});
