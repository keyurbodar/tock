import { env as testEnv } from "cloudflare:test";
import * as Effect from "effect/Effect";
import * as Guards from "../../src/runtime/Guards.js";
import { makeDomainRuntime } from "../../src/platform/DomainRuntime.js";
import type { WorkerEnv } from "../../src/worker-env.js";
import type { DomainRuntime, DoSeed } from "../../src/platform/DomainRuntime.js";
import type { DoScheduler, ScheduledTask } from "../../src/platform/DoTasks.js";

/** An in-memory stand-in for the agents Scheduler: records jobs, never fires them. */
const memoryScheduler = (): DoScheduler & { readonly jobs: Map<string, ScheduledTask> } => {
  const jobs = new Map<string, ScheduledTask>();
  let next = 0;
  const add = (time: number, callback: string, payload: unknown) => {
    const id = `job-${++next}`;
    jobs.set(id, { id, callback, payload, time });
    return Promise.resolve({ id });
  };
  return {
    jobs,
    set: (when, callback, payload) =>
      add(typeof when === "number" ? when : new Date(when).getTime(), callback, payload),
    every: (seconds, callback, payload) => add(seconds, callback, payload),
    get: (id) => Promise.resolve(jobs.get(id)),
    list: () => Promise.resolve([...jobs.values()]),
    cancel: (id) => Promise.resolve(jobs.delete(id)),
  };
};

/** A seed for makeDomainRuntime over a real DurableObjectState; scheduler, events and sessions are in-memory fakes. */
export const testSeed = (
  overrides: Partial<DoSeed> &
    Pick<DoSeed, "ctx" | "env"> & { readonly events?: Array<[string, unknown]> },
): DoSeed => {
  const events = overrides.events ?? [];
  return {
    ctx: overrides.ctx,
    env: overrides.env,
    scheduler: overrides.scheduler ?? memoryScheduler(),
    announce: overrides.announce ?? ((event, payload) => events.push([event, payload])),
    sessions: overrides.sessions ?? {
      owner: () => "owner@test",
      wake: () => Promise.reject(new Error("wake not stubbed")),
      prompt: () => Promise.reject(new Error("prompt not stubbed")),
      endRun: () => Promise.resolve(),
      syncModel: () => Promise.resolve(),
      notifyOwner: (_title, _body, urgency = "normal") =>
        Promise.resolve({ delivered: false, queued: true, urgency }),
      refreshModels: () => Promise.resolve({ refreshed: false, errorCount: 0 }),
    },
  };
};

/** The per-DO domain runtime of a TockDO instance handed to runInDurableObject. */
export const domainOf = (instance: unknown): DomainRuntime =>
  (instance as { readonly domain: DomainRuntime }).domain;

type Promised<S> = {
  readonly [K in keyof S]: S[K] extends (
    ...args: infer P
  ) => Effect.Effect<infer A, infer _E, never>
    ? (...args: P) => Promise<A>
    : never;
};

/** A service whose methods run through the domain runtime and return promises, for terse behaviour tests. */
export const promised = <S extends object>(domain: DomainRuntime, service: S): Promised<S> =>
  new Proxy(service, {
    get: (target, key) => {
      const method = Reflect.get(target, key);
      return typeof method === "function"
        ? (...args: unknown[]) =>
            domain.runPromise((method as (...a: unknown[]) => Effect.Effect<unknown>)(...args))
        : method;
    },
  }) as unknown as Promised<S>;

/** A fresh, standalone Guards service (its own counters), optionally with a custom budget. */
export const freshGuards = (budget?: {
  readonly maxConsecutiveIdentical: number;
  readonly maxSubrequestsPerSlice: number;
}) =>
  Effect.runSync(
    Effect.provide(
      Guards.Guards.use(Effect.succeed),
      budget ? Guards.layerWith(budget) : Guards.layer,
    ),
  );

/** A domain runtime over a DO's storage, with the test bindings. */
export const runtimeFor = (state: DurableObjectState): DomainRuntime =>
  makeDomainRuntime(testSeed({ ctx: state, env: testEnv as unknown as WorkerEnv }));
