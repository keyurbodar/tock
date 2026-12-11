import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { describe, expect, it } from "vitest";
import { DoInstance } from "../src/do/DoInstance.js";
import * as DoWork from "../src/do/DoWork.js";

describe("DoWork", () => {
  it("starts the work before returning and keeps the DO alive until it settles", async () => {
    const waited: Promise<unknown>[] = [];
    const ctx = { waitUntil: (promise: Promise<unknown>) => void waited.push(promise) } as unknown as DurableObjectState;
    const steps: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    // The DO's runtime owns the work, so it outlives the request that started it.
    const runtime = ManagedRuntime.make(
      DoWork.layer.pipe(Layer.provide(Layer.succeed(DoInstance, DoInstance.of({ ctx, harness: {} as never, lifecycle: { start: async () => undefined }, owner: () => "o" })))),
    );
    await runtime.runPromise(
      Effect.gen(function* () {
        const work = yield* DoWork.DoWork;
        yield* work.start(
          Effect.gen(function* () {
            steps.push("started");
            yield* Effect.promise(() => gate);
            steps.push("finished");
          }),
        );
        steps.push("returned");
      }),
    );
    expect(steps).toEqual(["started", "returned"]);
    expect(waited).toHaveLength(1);
    release();
    await waited[0];
    expect(steps).toEqual(["started", "returned", "finished"]);
    await runtime.dispose();
  });
});
