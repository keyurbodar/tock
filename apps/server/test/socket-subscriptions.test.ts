import { newChatId } from "@kiko/protocol";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { runInDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Threads } from "../src/channels/Threads.js";
import type { TockDO } from "../src/do/index.js";
import { runtimeFor } from "./support/domain.js";
import { connect, until } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

type Frame = { _tag: string; requestId?: string | number; values?: { type?: string }[]; exit?: { _tag: string; cause?: { _tag: string; error?: { code?: string } }[] } };

async function rawSocket(owner: string) {
  const res = await SELF.fetch("https://kiko.local/ws", { headers: { upgrade: "websocket", "x-kiko-owner": owner } });
  const ws = res.webSocket!;
  ws.accept();
  const frames: Frame[] = [];
  ws.addEventListener("message", (ev) => {
    if (typeof ev.data === "string" && ev.data.startsWith("{")) frames.push(JSON.parse(ev.data) as Frame);
  });
  const of = (requestId: string) => frames.filter((frame) => frame.requestId === requestId);
  return {
    ws,
    frames,
    of,
    send: (frame: object) => ws.send(JSON.stringify(frame)),
    subscribe: (requestId: string, sessionId: string) =>
      ws.send(JSON.stringify({ _tag: "Request", id: requestId, tag: "chat.subscribe", payload: { sessionId }, headers: [] })),
    exit: (requestId: string) => until(() => of(requestId).find((frame) => frame._tag === "Exit"), `the exit of ${requestId}`),
    snapshot: (requestId: string) =>
      until(() => of(requestId).find((frame) => frame._tag === "Chunk" && frame.values?.some((value) => value.type === "snapshot")), `the snapshot of ${requestId}`),
  };
}

type Watch = { closed: Promise<{ kind: string }> };

async function recordWatches(stub: DurableObjectStub<TockDO>) {
  const opened: { stopped: boolean }[] = [];
  await runInDurableObject(stub, (instance) => {
    const session = Object.getPrototypeOf(instance.harness.session("any")) as { watch: (...args: unknown[]) => Promise<Watch> };
    const watch = session.watch;
    vi.spyOn(session, "watch").mockImplementation(async function (this: unknown, ...args: unknown[]) {
      const opening = await watch.apply(this, args);
      const record = { stopped: false };
      opened.push(record);
      void opening.closed.then((end) => (record.stopped = end.kind === "stopped"));
      return opening;
    });
  });
  return opened;
}

describe("chat subscriptions on a socket", () => {
  it("answers an interrupted subscription with its interrupt exit and sends it none of the chat's later events", async () => {
    const owner = "sub-interrupt@test";
    const kiko = await connect(owner, [fauxAssistantMessage(fauxText("First.")), fauxAssistantMessage(fauxText("Second."))]);
    const threadId = newChatId();
    await kiko.call("chat.send", { sessionId: threadId, text: "one" });
    await kiko.reply(threadId, "First.");

    const raw = await rawSocket(owner);
    raw.subscribe("sub-1", threadId);
    await raw.snapshot("sub-1");
    raw.send({ _tag: "Interrupt", requestId: "sub-1" });
    expect((await raw.exit("sub-1")).exit).toEqual({ _tag: "Failure", cause: [{ _tag: "Interrupt", fiberId: null }] });

    const feed = await kiko.chat(threadId);
    await kiko.call("chat.send", { sessionId: threadId, text: "two" });
    await feed.until(() => feed.events.find((event) => JSON.stringify(event).includes("Second.")), "the second reply on the open subscription");
    expect(raw.of("sub-1").filter((frame) => frame._tag === "Chunk" && JSON.stringify(frame).includes("Second."))).toEqual([]);
    raw.ws.close();
    kiko.close();
  });

  it("stops the pi watch of a chat once no socket views it, and keeps it while one still does", async () => {
    const owner = "sub-idle-watch@test";
    const kiko = await connect(owner, [fauxAssistantMessage(fauxText("Done."))]);
    const threadId = newChatId();
    await kiko.call("chat.send", { sessionId: threadId, text: "go" });
    await kiko.reply(threadId, "Done.");
    await until(() => kiko.events.find((event) => event.event === "session.status" && (event.payload as { busy?: boolean }).busy === false), "the run settling");
    kiko.close();

    const watches = await recordWatches(kiko.stub);
    const leaving = await rawSocket(owner);
    const staying = await rawSocket(owner);
    leaving.subscribe("a", threadId);
    staying.subscribe("b", threadId);
    await leaving.snapshot("a");
    await staying.snapshot("b");
    expect(watches).toHaveLength(1);

    leaving.send({ _tag: "Interrupt", requestId: "a" });
    await leaving.exit("a");
    await new Promise((r) => setTimeout(r, 100));
    expect(watches[0]!.stopped).toBe(false);

    staying.send({ _tag: "Interrupt", requestId: "b" });
    await staying.exit("b");
    await until(() => (watches[0]!.stopped ? true : undefined), "the idle watch stopping");
    leaving.ws.close();
    staying.ws.close();
  });

  it("answers a subscription to a chat whose pi session is gone with a failure", async () => {
    const owner = "sub-orphan@test";
    const kiko = await connect(owner);
    const orphan = newChatId();
    await runInDurableObject(kiko.stub, async (instance, state) => {
      state.storage.sql.exec(
        "INSERT INTO tock_threads (id, session, created_at, title, summary_title, preview, message_count, summary_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
        orphan, "777777777", Date.now(), "Forgotten", "Forgotten", "", 0,
      );
      (instance as unknown as { threads: Threads["Service"] }).threads = runtimeFor(state).runSync(Threads);
    });
    const raw = await rawSocket(owner);
    raw.subscribe("sub-orphan", orphan);
    const exit = await raw.exit("sub-orphan");
    expect(exit.exit?._tag).toBe("Failure");
    expect(exit.exit?.cause?.[0]?._tag).toBe("Fail");
    raw.ws.close();
    kiko.close();
  });
});
