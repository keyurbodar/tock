import { evictDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import { describe, expect, it } from "vitest";
import { connect } from "./support/rpc.js";

const MCP_SERVERS = 10;
const BUDGET_MS = 150;

/** Opens a fresh socket to the owner's DO and times it until the first RPC answer arrives. */
async function firstAnswerMs(owner: string): Promise<number> {
  const started = performance.now();
  const res = await SELF.fetch("https://kiko.local/ws", { headers: { upgrade: "websocket", "x-kiko-owner": owner } });
  const ws = res.webSocket!;
  ws.accept();
  const answered = new Promise<void>((resolve) => {
    ws.addEventListener("message", (ev) => {
      if ((JSON.parse(String(ev.data)) as { _tag?: string })._tag === "Exit") resolve();
    });
  });
  ws.send(JSON.stringify({ _tag: "Request", id: "first", tag: "owner.get", payload: {}, headers: [] }));
  await answered;
  const elapsed = performance.now() - started;
  ws.close();
  return elapsed;
}

describe("DO cold start (P4 gate)", () => {
  it(`answers the first RPC after a wake within ${BUDGET_MS} ms with ${MCP_SERVERS} MCP servers configured`, async () => {
    const owner = "cold-start@test";
    const kiko = await connect(owner);
    for (let i = 0; i < MCP_SERVERS; i++) {
      await kiko.call("mcp.upsert", { name: `slow-${i}`, url: `https://mcp-${i}.slow.test/mcp` });
    }
    kiko.close();

    const runs: number[] = [];
    for (let run = 0; run < 3; run++) {
      await evictDurableObject(kiko.stub);
      runs.push(await firstAnswerMs(owner));
    }
    const median = [...runs].sort((a, b) => a - b)[1]!;
    console.log(`DO_COLD_START_MS ${JSON.stringify(runs.map((ms) => Math.round(ms)))} median ${Math.round(median)}`);
    expect(median).toBeLessThanOrEqual(BUDGET_MS);
  });
});
