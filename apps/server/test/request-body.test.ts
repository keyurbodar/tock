import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { readCappedOr413 } from "../src/lib/http.js";

const streamed = (source: UnderlyingSource<Uint8Array>) =>
  new Request("https://kiko.local/api/import", { method: "POST", body: new ReadableStream(source), duplex: "half" } as RequestInit);

describe("a request body read under a cap", () => {
  it("answers 413 past the cap, and fails the request when the upload breaks", async () => {
    const big = await Effect.runPromise(readCappedOr413(streamed({ pull: (controller) => controller.enqueue(new Uint8Array(64)) }), 100));
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.response.status).toBe(413);

    const broken = await Effect.runPromiseExit(
      readCappedOr413(streamed({ start: (controller) => controller.error(new Error("connection reset")) }), 100),
    );
    expect(Exit.isFailure(broken)).toBe(true);
  });
});
