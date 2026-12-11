import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { Guards, layerWith, stableJson } from "../src/runtime/Guards.js";

const guards = <A>(program: Effect.Effect<A, never, Guards>) =>
  Effect.runPromise(program.pipe(Effect.provide(layerWith({ maxConsecutiveIdentical: 2, maxSubrequestsPerSlice: 50 }))));

describe("stableJson", () => {
  it("writes the same object the same way whatever its key order, and different objects differently", () => {
    expect(stableJson({ b: 1, a: { d: [1, 2], c: null } })).toBe(stableJson({ a: { c: null, d: [1, 2] }, b: 1 }));
    expect(stableJson({ a: 1, skipped: undefined })).toBe(stableJson({ a: 1 }));
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }));
    expect(stableJson([1, "x"])).toBe('[1,"x"]');
  });
});

describe("Guards.checkLoop", () => {
  it("blocks a tool called with the same arguments too many times in a row, and only that", async () => {
    const results = await guards(
      Effect.gen(function* () {
        const g = yield* Guards;
        const same = [yield* g.checkLoop("s", "web_fetch", { url: "a", depth: 1 }), yield* g.checkLoop("s", "web_fetch", { depth: 1, url: "a" }), yield* g.checkLoop("s", "web_fetch", { url: "a", depth: 1 })];
        const other = yield* g.checkLoop("s", "web_fetch", { url: "b", depth: 1 });
        return { same: same.map((r) => r.blocked), other };
      }),
    );
    expect(results.same).toEqual([false, false, true]);
    expect(results.other).toEqual({ blocked: false, count: 1 });
  });

  it("forgets the oldest chats once it tracks more than it keeps", async () => {
    const count = await guards(
      Effect.gen(function* () {
        const g = yield* Guards;
        yield* g.checkLoop("first", "memory_search", { q: "x" });
        yield* g.checkLoop("first", "memory_search", { q: "x" });
        for (let i = 0; i < 1_024; i++) yield* g.checkLoop(`chat-${i}`, "memory_search", { q: "x" });
        return (yield* g.checkLoop("first", "memory_search", { q: "x" })).count;
      }),
    );
    expect(count).toBe(1);
  });
});
