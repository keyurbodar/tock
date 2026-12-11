import { SELF } from "./support/self.js";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.restoreAllMocks());

describe("socket close", () => {
  it.each([
    ["no code (1005)", undefined],
    ["a normal code", 1000],
    ["an application code", 4001],
  ])("completes the close handshake for a client that closes with %s, without a warning", async (_label, code) => {
    const warn = vi.spyOn(console, "warn");
    const res = await SELF.fetch("https://kiko.local/ws", {
      headers: { upgrade: "websocket", "x-kiko-owner": `ws-close-${code ?? "none"}@test` },
    });
    const ws = res.webSocket!;
    ws.accept();
    const closed = new Promise<number>((resolve) => ws.addEventListener("close", (ev) => resolve(ev.code)));
    if (code === undefined) ws.close();
    else ws.close(code, "bye");
    await closed;
    expect(warn.mock.calls.filter(([message]) => String(message).startsWith("webSocketClose"))).toEqual([]);
  });
});
