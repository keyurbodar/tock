import { describe, expect, it } from "vitest";
import { connect, until } from "./support/rpc.js";

/** One reply as it crossed the socket, and how many bytes it took. */
type Reply = { readonly bytes: number; readonly frame: { _tag?: string; requestId?: unknown; exit?: { _tag?: string; cause?: Array<{ error?: { code?: string; message?: string } }> } } };
type Raw = { readonly type: string; readonly data: unknown };

/**
 * The frames a socket the RPC client also reads gets: the client's own protocol listens on the same websocket, so the
 * only way to see a refusal the client has no request for is to read the socket directly.
 */
function raw(tock: { readonly ws: WebSocket }): { replies: Raw[]; reply: (requestId: string) => Reply | undefined } {
  const replies: Raw[] = [];
  tock.ws.addEventListener("message", (event) => replies.push({ type: "message", data: event.data }));
  return {
    replies,
    reply: (requestId) => {
      for (const held of replies) {
        if (typeof held.data !== "string") continue;
        const parsed = JSON.parse(held.data) as Reply["frame"];
        if (parsed._tag === "Exit" && parsed.requestId === requestId) return { bytes: held.data.length, frame: parsed };
      }
      return undefined;
    },
  };
}

describe("a frame the server cannot read", () => {
  it("is answered with one small typed refusal, and the socket keeps answering", async () => {
    const tock = await connect("frames@test");
    const socket = raw(tock);

    // A client that is not speaking JSON at all (or a proxy that mangled a frame).
    tock.ws.send("not json at all");
    const garbage = await until(() => socket.reply("invalid_frame"), "the refusal of a garbage frame");
    expect(garbage.frame.exit?.cause?.[0]?.error).toMatchObject({ code: "invalid_frame", message: "Not a Tock RPC frame" });
    expect(garbage.bytes).toBeLessThan(300);

    // A frame from before the transport moved to the RPC group: it carries an id, so the refusal answers to it.
    tock.ws.send(JSON.stringify({ id: "old-1", type: "settings.get" }));
    const old = await until(() => socket.reply("old-1"), "the refusal of an old-format frame");
    expect(old.frame.exit?.cause?.[0]?.error?.code).toBe("invalid_frame");

    // A tab that raced a deploy: the envelope is right, the method is one this build does not serve.
    tock.ws.send(JSON.stringify({ _tag: "Request", id: "skew-1", tag: "chat.nope", payload: {}, headers: [] }));
    const skew = await until(() => socket.reply("skew-1"), "the refusal of an unknown method");
    expect(skew.frame.exit?.cause?.[0]?.error?.code).toBe("invalid_frame");

    // The same socket still serves a real request, so no bad frame ended the connection.
    expect(tock.ws.readyState).toBe(WebSocket.OPEN);
    expect(await tock.call("settings.get")).toMatchObject({ maxSubagents: expect.any(Number) });
    tock.close();
  }, 20_000);

  it("serves multiple concurrent sockets without head-of-line deadlock", async () => {
    const first = await connect("concurrent-ws@test");
    const second = await connect("concurrent-ws@test");
    expect(await second.call("owner.get")).toMatchObject({ email: "concurrent-ws@test" });
    expect(await first.call("owner.get")).toMatchObject({ email: "concurrent-ws@test" });
    first.close();
    second.close();
  }, 10_000);
});
