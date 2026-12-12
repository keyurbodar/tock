import { describe, expect, it } from "vitest";
import { connect } from "./support/rpc.js";

const SAMPLES = 15;
const MEDIAN_CEILING_MS = 25;
const WORST_CEILING_MS = 100;

describe("app events on the socket", () => {
  it("reach a subscribed client within the latency budget of the request that caused them", async () => {
    const kiko = await connect("app-event-latency@test");
    const arrived = new Map<string, number>();
    kiko.ws.addEventListener("message", (event) => {
      const match = /"chat":"(latency-\d+)"/.exec(String(event.data));
      if (match && !arrived.has(match[1]!)) arrived.set(match[1]!, performance.now());
    });
    const delays: number[] = [];
    for (let i = 0; i < SAMPLES; i += 1) {
      const key = `latency-${i}`;
      const sent = performance.now();
      await kiko.call("notes.read", { chat: key });
      await kiko.until(() => arrived.get(key), key);
      delays.push(arrived.get(key)! - sent);
    }
    const sorted = [...delays].sort((a, b) => a - b);
    expect(sorted[Math.floor(SAMPLES / 2)]).toBeLessThanOrEqual(MEDIAN_CEILING_MS);
    expect(sorted.at(-1)).toBeLessThanOrEqual(WORST_CEILING_MS);
    kiko.close();
  });
});
