import { newChatId } from "@kiko/protocol";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import { describe, expect, it } from "vitest";
import { domainOf } from "./support/domain.js";
import type { Threads } from "../src/channels/Threads.js";
import type { DoRuntime } from "../src/do/runtime.js";
import { StreamHub } from "../src/do/StreamHub.js";
import { fauxAssistantMessage, fauxText, fauxToolCall, type MutableModels, fauxProvider } from "@earendil-works/pi-ai";
import type { ChatEvent } from "@kiko/protocol";
import type { TockDO } from "../src/do/index.js";
import { readAttachment, writeAttachment } from "../src/do/ws-codec.js";
import { connect, pendingAsk, until } from "./support/rpc.js";

const askTool = () =>
  fauxAssistantMessage([fauxToolCall("ask_owner", { kind: "question", question: "Continue?" })], {
    stopReason: "toolUse",
  });

describe("DO hibernation, eviction, and watch recovery", () => {
  it("persists pi.live across DO eviction so busySessions() stays true and ask.answer resumes via harness.signal", async () => {
    const owner = "hibernation-live@test";
    const kiko = await connect(owner, [askTool()]);
    const threadId = newChatId();
    await kiko.chat(threadId);
    await kiko.call("chat.send", { sessionId: threadId, text: "start task", operationId: "op-live-1" });
    await until(() => kiko.messages(threadId).then(pendingAsk), "pending ask before eviction");
    kiko.close();

    // Evict the Durable Object completely (wipes all RAM including #convCache and activeWatches).
    await evictDurableObject(kiko.stub);

    // Reconnect a fresh client with a scripted reply for after the ask is answered.
    const again = await connect(owner, [fauxAssistantMessage(fauxText("Completed after eviction."))]);
    const listAfterEvict = await again.call("session.list");
    const row = listAfterEvict.threads.find((t) => t.id === threadId);
    // CRITICAL: pi.live survived eviction so busySessions() knows the run is still active!
    expect(row?.busy).toBe(true);

    const feed = await again.chat(threadId);
    const snap = feed.last("snapshot");
    expect(snap?.live?.run).toBeDefined();

    // Answer the ask (must arm watch and schedule PiHarness wake via harness.signal).
    const ans = await again.call("ask.answer", { sessionId: threadId, answer: "yes" });
    expect(ans.answered).toBe(true);

    // Wait for the live update delivering the final reply and settling live.run!
    await feed.until(
      () =>
        feed.events.find(
          (ev) =>
            ev.type === "update" &&
            ev.entries?.some((entry) => JSON.stringify(entry).includes("Completed after eviction.")),
        ),
      "final reply pushed live over chat.subscribe after eviction + ask.answer",
    );
    await feed.until(
      () => feed.events.find((ev) => ev.type === "update" && ev.live !== undefined && ev.live?.run === undefined),
      "idle live state pushed live",
    );
    again.close();
  });

  it("reconciles a hibernated WebSocket after DO wake without requiring reconnect or refresh", async () => {
    const owner = "hibernation-ws-reconcile@test";
    const kiko = await connect(owner, [fauxAssistantMessage(fauxText("First reply.")), fauxAssistantMessage(fauxText("Second reply."))]);
    const threadId = newChatId();
    const feed = await kiko.chat(threadId);

    // Run turn 1 normally so the WebSocket attachment has chatSubs with seenSeq > 0.
    await kiko.call("chat.send", { sessionId: threadId, text: "hello 1", operationId: "op-rec-1" });
    await feed.until(
      () =>
        feed.events.find(
          (ev) =>
            ev.type === "update" &&
            ev.entries?.some((entry) => JSON.stringify(entry).includes("First reply.")),
        ),
      "first reply delivered",
    );

    // Simulate DO hibernation/watch loss: drop in-memory watches, advance pi while unwatched,
    // then invoke restoreSubscribedWatches() (as onStart() does on DO wake).
    await runInDurableObject(kiko.stub, async (instance: TockDO) => {
      const inner = instance as unknown as {
        threads: Threads["Service"];
        domain: DoRuntime;
        harness: { prompt(text: string, opts: { session: string }): Promise<unknown> };
      };
      const sid = inner.domain.runSync(inner.threads.session(threadId))!;
      // Stopping the watch drops it and every in-memory stream cache of the thread, as an eviction does.
      await inner.domain.runPromise(StreamHub.use((hub) => hub.stopSessionWatch(sid)));

      // Complete a turn while NO watch is attached (exact state when alarm completes before watch re-attach).
      await inner.harness.prompt("unwatched turn", { session: sid });

      // Wake reconciliation restores watches and immediately reconciles watch.value to hibernated sockets!
      await inner.domain.runPromise(StreamHub.use((hub) => hub.restoreSubscribedWatches));
    });

    // The EXISTING WebSocket (never reconnected!) MUST receive the missed reply + idle live state!
    await feed.until(
      () =>
        feed.events.find(
          (ev) =>
            ev.type === "update" &&
            ev.entries?.some((entry) => JSON.stringify(entry).includes("Second reply.")),
        ),
      "missed reply reconciled onto existing hibernated WebSocket",
    );
    kiko.close();
  });

  it("resumes a cursor across DO eviction with the deltas committed while unwatched, not a snapshot (C4)", async () => {
    const owner = "hibernation-stale-resume@test";
    const kiko = await connect(owner, [fauxAssistantMessage(fauxText("Before evict.")), fauxAssistantMessage(fauxText("While unwatched."))]);
    const threadId = newChatId();
    const feed = await kiko.chat(threadId);
    await kiko.call("chat.send", { sessionId: threadId, text: "turn 1", operationId: "op-sr-1" });
    await feed.until(
      () =>
        feed.events.find(
          (ev) =>
            ev.type === "update" &&
            ev.entries?.some((entry) => JSON.stringify(entry).includes("Before evict.")),
        ),
      "turn 1 reply",
    );
    const snap = feed.last("snapshot")!;
    const lastUpdate = feed.last("update")!;
    kiko.close();

    // Evict DO, run a turn unwatched, then reconnect with the OLD (streamId, seq) cursor.
    await evictDurableObject(kiko.stub);
    await runInDurableObject(kiko.stub, async (instance: TockDO) => {
      const faux = fauxProvider();
      (instance as unknown as { models: MutableModels }).models.setProvider(faux.provider);
      faux.setResponses([fauxAssistantMessage(fauxText("While unwatched."))]);
      const model = faux.getModel();
      await instance.updateSettings({ model: `${model.provider}/${model.id}` });
      const sid = domainOf(instance).runSync((instance as unknown as { threads: Threads["Service"] }).threads.session(threadId))!;
      await instance.chatPrompt("turn 2 while unwatched", sid);
    });

    // Raw WS subscribe passing the OLD streamId + seq cursor: the log still covers it, so the server replays the
    // turn that ran while unwatched as updates instead of resending the whole chat.
    const res = await SELF.fetch("https://kiko.local/ws", {
      headers: { upgrade: "websocket", "x-kiko-owner": owner },
    });
    const ws = res.webSocket!;
    ws.accept();
    const received: ChatEvent[] = [];
    ws.addEventListener("message", (ev) => {
      const frame = JSON.parse(String(ev.data)) as { _tag?: string; values?: ChatEvent[] };
      if (frame._tag === "Chunk" && Array.isArray(frame.values)) received.push(...frame.values);
    });
    ws.send(
      JSON.stringify({
        _tag: "Request",
        id: "resume-1",
        tag: "chat.subscribe",
        payload: { sessionId: threadId, streamId: snap.streamId, seq: lastUpdate.seq },
      }),
    );

    await until(() => received.find((ev) => ev.type === "synced"), "synced after the replay");
    expect(received.some((ev) => ev.type === "snapshot")).toBe(false);
    const replayed = received.filter((ev) => ev.type === "update");
    expect(replayed.length).toBeGreaterThan(0);
    expect(replayed[0]!.seq).toBe(lastUpdate.seq + 1);
    expect(JSON.stringify(replayed)).toContain("While unwatched.");
    ws.close();
  });

  it("ends an evicted app-event stream so the client can resubscribe", () => {
    const frames: string[] = [];
    const ws = {
      readyState: 1,
      serializeAttachment: () => undefined,
      send: (data: string) => frames.push(data),
    } as unknown as WebSocket;
    writeAttachment(ws, { owner: "owner", chatSubs: [], appSubIds: ["a", "a", "b", "c", "d", "e"] });
    expect(frames.map((frame) => JSON.parse(frame))).toEqual([{ _tag: "Exit", requestId: "a", exit: { _tag: "Success" } }]);
  });

  it("compacts duplicate threadIds and stays under Cloudflare 2048-byte WebSocket attachment limit", () => {
    let stored: unknown = null;
    const fakeWs = {
      readyState: 1,
      serializeAttachment: (value: unknown) => {
        const size = JSON.stringify(value).length;
        if (size > 2048) throw new Error(`Attachment exceeds 2048 bytes: ${size}`);
        stored = value;
      },
      deserializeAttachment: () => stored,
    } as unknown as WebSocket;

    const manySubs = Array.from({ length: 40 }, (_, i) => ({
      requestId: `req-${i}-${"x".repeat(12)}`,
      threadId: i < 10 ? "dup-thread" : `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`,
      seenSeq: i,
      seenRev: i,
    }));

    expect(() =>
      writeAttachment(fakeWs, {
        owner: "owner@example.com",
        chatSubs: manySubs,
        appSubIds: ["app-1", "app-1", "app-2", "app-3", "app-4", "app-5"],
      }),
    ).not.toThrow();

    const readBack = readAttachment(fakeWs);
    expect(JSON.stringify(readBack).length).toBeLessThanOrEqual(1750);
    // Duplicate threadIds are deduplicated, and appSubIds are deduplicated & capped.
    expect(readBack.chatSubs.filter((s) => s.threadId === "dup-thread").length).toBeLessThanOrEqual(1);
    expect(readBack.appSubIds.length).toBeLessThanOrEqual(4);
  });
});
