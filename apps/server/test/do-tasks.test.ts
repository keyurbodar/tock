import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Scheduler from "effect/Scheduler";
import { describe, expect, it } from "vitest";
import * as DoTasks from "../src/platform/DoTasks.js";

/** A request's scheduler once workerd has ended the request: the timers it would flush its queue with never fire. */
const endedRequestScheduler = () => new Scheduler.MixedScheduler("async", () => () => {});

const within = <A>(promise: Promise<A>, ms: number) =>
  Promise.race([promise, new Promise<"timed out">((resolve) => setTimeout(() => resolve("timed out"), ms))]);

describe("DoTasks.fork", () => {
  it("finishes work forked from a request after that request's timers are gone", async () => {
    const kept: Promise<unknown>[] = [];
    const ctx = { waitUntil: (promise: Promise<unknown>) => void kept.push(promise) } as unknown as DurableObjectState;
    const runtime = ManagedRuntime.make(DoTasks.layer({ ctx, scheduler: {} as DoTasks.DoScheduler }));
    const finished = await runtime.runPromise(
      Effect.gen(function* () {
        const tasks = yield* DoTasks.DoTasks;
        const done = yield* Deferred.make<void>();
        yield* tasks
          .fork(Effect.yieldNow.pipe(Effect.andThen(Deferred.succeed(done, undefined))))
          .pipe(Effect.provideService(Scheduler.Scheduler, endedRequestScheduler()));
        return done;
      }),
    );
    expect(kept).toHaveLength(1);
    expect(await within(runtime.runPromise(Deferred.await(finished)), 1_000)).not.toBe("timed out");
    await runtime.dispose();
  });
});
