import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { describe, expect, it } from "vitest";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import { DoTasks } from "../src/platform/DoTasks.js";
import { DomainEvents } from "../src/platform/DomainEvents.js";
import { OutboundTimeout } from "../src/platform/Outbound.js";
import { testSeed } from "./support/domain.js";

const withFetch =
  (fetch: typeof globalThis.fetch) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Effect.provideService(OutboundTimeout, Duration.millis(40)),
    );

describe("platform: outbound HTTP policy", () => {
  it("times out a hung GET, aborts each fetch, and retries it twice", async () => {
    const runtime = makeDomainRuntime(testSeed());
    const signals: AbortSignal[] = [];
    const hung: typeof fetch = (_input, init) => {
      signals.push(init!.signal!);
      return new Promise(() => {});
    };
    const exit = await runtime.runPromiseExit(
      HttpClient.get("https://upstream.test/slow").pipe(withFetch(hung)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(Exit.isFailure(exit) && exit.cause)).toContain("timed out after");
    expect(signals).toHaveLength(3);
    expect(signals.every((s) => s.aborted)).toBe(true);
    await runtime.dispose();
  });

  it("never retries a POST", async () => {
    const runtime = makeDomainRuntime(testSeed());
    let calls = 0;
    const down: typeof fetch = () => {
      calls++;
      return Promise.reject(new TypeError("network down"));
    };
    const exit = await runtime.runPromiseExit(
      HttpClient.post("https://upstream.test/write").pipe(withFetch(down)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(calls).toBe(1);
    await runtime.dispose();
  });

  it("answers a healthy GET once", async () => {
    const runtime = makeDomainRuntime(testSeed());
    let calls = 0;
    const ok: typeof fetch = () => {
      calls++;
      return Promise.resolve(new Response("pong"));
    };
    const body = await runtime.runPromise(
      HttpClient.get("https://upstream.test/ping").pipe(
        Effect.flatMap((response) => response.text),
        withFetch(ok),
      ),
    );
    expect(body).toBe("pong");
    expect(calls).toBe(1);
    await runtime.dispose();
  });
});

describe("platform: DoTasks and DomainEvents", () => {
  it("forks background work owned by the runtime, holds waitUntil until it settles, and interrupts it on dispose", async () => {
    const waits: Promise<unknown>[] = [];
    const ctx = {
      storage: { sql: undefined },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    } as unknown as DurableObjectState;
    const runtime = makeDomainRuntime(testSeed({ ctx }));
    const done: string[] = [];
    await runtime.runPromise(
      DoTasks.use((tasks) =>
        tasks.fork(
          Effect.sleep("5 millis").pipe(Effect.andThen(Effect.sync(() => done.push("quick")))),
        ),
      ),
    );
    expect(done).toEqual([]);
    expect(waits).toHaveLength(1);
    await waits[0];
    expect(done).toEqual(["quick"]);

    await runtime.runPromise(
      DoTasks.use((tasks) =>
        tasks.fork(
          Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => done.push("interrupted")))),
        ),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    await runtime.dispose();
    await waits[1];
    expect(done).toEqual(["quick", "interrupted"]);
  });

  it("emits domain.changed with only the fields the change carries", async () => {
    const events: Array<[string, unknown]> = [];
    const runtime = makeDomainRuntime(testSeed({ events }));
    runtime.runSync(
      DomainEvents.use((e) => e.changed("tasks", { action: "upsert", id: "t1", channelId: null })),
    );
    runtime.runSync(DomainEvents.use((e) => e.changed("settings", { action: "upsert" })));
    expect(events).toEqual([
      ["domain.changed", { domain: "tasks", action: "upsert", id: "t1", channelId: null }],
      ["domain.changed", { domain: "settings", action: "upsert" }],
    ]);
    await runtime.dispose();
  });
});
