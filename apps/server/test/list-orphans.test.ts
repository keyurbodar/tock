import { newChatId } from "@kiko/protocol";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { Threads } from "../src/channels/Threads.js";
import { runtimeFor } from "./support/domain.js";
import { connect } from "./support/rpc.js";
import type { TockDO } from "../src/do/index.js";

const CHAT_A = newChatId();
const CHAT_B = newChatId();

const replies = () => Array.from({ length: 5 }, (_, index) => fauxAssistantMessage(`reply ${index}`));

type Row = { id: string; title: string; preview: string; messageCount: number };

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
    (instance as unknown as { threads: Threads["Service"] }).threads = runtimeFor(state).runSync(Threads);
  });
}

describe("a thread whose pi session is gone", () => {
  it("never fails session.list: the orphan keeps its stored meta and the real chats still show", async () => {
    const kiko = await connect("orphan-list@test", replies());
    const real = (await kiko.call("session.create")).id;
    await kiko.call("chat.send", { sessionId: real, text: "remember this chat" });
    await new Promise((r) => setTimeout(r, 200));
    const orphan = CHAT_A;
    await addOrphan(kiko.stub, orphan, "999999999", "A chat pi forgot");

    const list = await kiko.call("session.list");
    const ids = list.threads.map((row) => row.id);
    expect(ids).toContain(orphan);
    expect(ids).toContain(real);
    const kept = list.threads.find((row) => row.id === orphan);
    expect(kept?.title).toBe("A chat pi forgot");
    expect(kept?.messageCount).toBe(4);
    kiko.close();
  }, 20_000);

  it("never fails session.search or session.settled either", async () => {
    const kiko = await connect("orphan-search@test", replies());
    const real = (await kiko.call("session.create")).id;
    await new Promise((r) => setTimeout(r, 100));
    await addOrphan(kiko.stub, CHAT_B, "888888888", "Searchable orphan");

    const search = (await kiko.call("session.search", { query: "orphan" })).threads;
    expect(search.map((row: Row) => row.id)).toContain(CHAT_B);

    const settled = (await kiko.call("session.settled", { before: { settledAt: Date.now() }, limit: 10 })).threads;
    expect(settled.map((row: Row) => row.id)).not.toContain(CHAT_B);
    const again = await kiko.call("session.list");
    expect(again.threads.map((row) => row.id)).toContain(real);
    kiko.close();
  }, 20_000);
});

describe("listing a thread whose pi session is gone", () => {
  it("warns that the thread's pi session could not be read", async () => {
    const warn = vi.spyOn(console, "warn");
    const kiko = await connect("orphan-warn@test");
    const orphan = newChatId();
    await addOrphan(kiko.stub, orphan, "555555555", "Lost chat");
    await kiko.call("session.list");
    expect(warn.mock.calls.map((call) => call.map(String).join(" "))).toContainEqual(
      expect.stringContaining(`pi session 555555555 could not be read for ${orphan}`),
    );
    warn.mockRestore();
    kiko.close();
  }, 20_000);
});
