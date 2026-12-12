import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scheduler from "effect/Scheduler";
import { DoInstance } from "./DoInstance.js";

/** Work the Durable Object owns beyond the request that starts it. */
export class DoWork extends Context.Service<
  DoWork,
  {
    /**
     * Starts `effect` now, before the caller goes on, on a fiber the DO's runtime owns. It resumes on microtasks, never
     * on a timer the starting request may take with it when it ends, and keeps the DO alive until it settles.
     */
    readonly start: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<void>;
  }
>()("@kiko/server/do/DoWork") {}

export const layer = Layer.effect(
  DoWork,
  Effect.gen(function* () {
    const { ctx } = yield* DoInstance;
    const scope = yield* Effect.scope;
    const scheduler = new Scheduler.MixedScheduler("sync");
    return DoWork.of({
      start: Effect.fnUntraced(function* <A, E>(effect: Effect.Effect<A, E>) {
        const fiber = yield* Effect.forkIn(Effect.provideService(effect, Scheduler.Scheduler, scheduler), scope, { startImmediately: true });
        ctx.waitUntil(new Promise<void>((resolve) => fiber.addObserver(() => resolve())));
      }),
    });
  }),
);
