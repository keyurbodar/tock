import { SELF } from "./support/self.js";
import { describe, expect, it } from "vitest";
import { until } from "./support/rpc.js";

type Frame = { _tag: string; requestId?: string; values?: Array<{ event: string; seq: number; payload: unknown }> };

const socket = async (owner: string) => {
  const res = await SELF.fetch("https://kiko.local/ws", { headers: { upgrade: "websocket", "x-kiko-owner": owner } });
  const ws = res.webSocket!;
  ws.accept();
  const events: Array<{ requestId: string; event: string; seq: number; payload: unknown }> = [];
  ws.addEventListener("message", (message) => {
    const frame = JSON.parse(String(message.data)) as Frame;
    if (frame._tag === "Chunk") for (const value of frame.values ?? []) events.push({ requestId: String(frame.requestId), ...value });
  });
  const send = (id: string, tag: string, payload: unknown) => ws.send(JSON.stringify({ _tag: "Request", id, tag, payload, headers: [] }));
  return { ws, events, send };
};

const note = (id: string) => ({ notes: [{ id, chat: null, tone: "done", title: id, body: "" }] });

describe("the app event subscription", () => {
  it("opens with events.subscribed, and delivers every announcement sent after it on the same socket, even in the same tick", async () => {
    const client = await socket("app-event-subscription@test");
    client.send("sub", "events.subscribe", {});
    client.send("put", "notes.put", note("same-tick"));
    await until(() => client.events.find((event) => event.event === "notes.sync"), "the note's announcement");
    expect(client.events.map((event) => [event.requestId, event.event])).toEqual([
      ["sub", "events.subscribed"],
      ["sub", "notes.sync"],
    ]);
    expect(client.events[1]!.seq).toBeGreaterThan(client.events[0]!.seq);
    client.ws.close();
  });

  it("does not deliver what was announced before it, so a client reads state only after events.subscribed", async () => {
    const client = await socket("app-event-subscription-window@test");
    client.send("early", "notes.put", note("before-subscribe"));
    client.send("sub", "events.subscribe", {});
    client.send("late", "notes.put", note("after-subscribe"));
    await until(() => client.events.find((event) => event.event === "notes.sync"), "an announcement");
    const synced = client.events.flatMap((event) => (event.event === "notes.sync" ? [(event.payload as { put: Array<{ id: string }> }).put[0]!.id] : []));
    expect(synced).toEqual(["after-subscribe"]);
    expect(client.events[0]).toMatchObject({ event: "events.subscribed" });
    client.ws.close();
  });
});
