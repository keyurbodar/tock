import { env as testEnv, runInDurableObject } from "cloudflare:test";
import { MAIN_THREAD_ID, newChatId } from "@kiko/protocol";
import { ROOT_SESSION } from "agents/harness/pi";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { Threads } from "../src/channels/Threads.js";
import { DoInstance } from "../src/do/DoInstance.js";
import type { TockDO } from "../src/do/index.js";
import { ensureLiveSession } from "../src/do/live-session.js";
import { heartbeatSessionId } from "../src/do/session-meta.js";
import type { WorkerEnv } from "../src/worker-env.js";

const env = testEnv as unknown as WorkerEnv;

/** A harness that knows some conversations, refuses others with a given error, and creates numbered sessions. */
function harness(known: Set<string>, refusal = "Unknown pi session") {
  let next = 100;
  const created: string[] = [];
  return {
    created,
    instance: DoInstance.of({
      ctx: {} as never,
      lifecycle: { start: async () => undefined },
      owner: () => "o",
      harness: {
        conversation: async (id: string) => {
          if (known.has(id)) return { id };
          throw new Error(`${refusal} ${id}`);
        },
        sessions: {
          create: async () => {
            const id = String((next += 1));
            created.push(id);
            known.add(id);
            return { id };
          },
        },
      } as never,
    }),
  };
}

const live = (instance: TockDO, fake: ReturnType<typeof harness>, sessionId: string, threadId?: string | null) =>
  instance.domain.runPromise(Effect.exit(ensureLiveSession(sessionId, threadId).pipe(Effect.provideService(DoInstance, fake.instance))));
const ok = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isFailure(exit)) throw new Error(`expected a success, got ${String(exit.cause)}`);
  return exit.value;
};

describe("the live session a turn runs in", () => {
  it("keeps the root session and a session pi still has", async () => {
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName("live-session-keep@test"));
    await runInDurableObject(stub, async (instance: TockDO) => {
      const fake = harness(new Set(["7"]));
      expect(ok(await live(instance, fake, ROOT_SESSION))).toBe(ROOT_SESSION);
      expect(ok(await live(instance, fake, "7"))).toBe("7");
      expect(fake.created).toEqual([]);
    });
  });

  it("replaces a session pi lost with a fresh one bound to the same thread", async () => {
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName("live-session-heal@test"));
    await runInDurableObject(stub, async (instance: TockDO) => {
      const fake = harness(new Set());
      const threads = instance.domain.runSync(Threads);
      const bound = newChatId();
      instance.domain.runSync(threads.bind(bound, "8"));
      expect(ok(await live(instance, fake, "8"))).toBe("101");
      expect(instance.domain.runSync(threads.session(bound))).toBe("101");
      const unbound = newChatId();
      expect(ok(await live(instance, fake, "9", unbound))).toBe("102");
      expect(instance.domain.runSync(threads.session(unbound))).toBe("102");
      // A lost session that claims the main chat gets a fresh conversation, but the main chat is never rebound to it.
      const mainBefore = instance.domain.runSync(threads.session(MAIN_THREAD_ID));
      expect(ok(await live(instance, fake, "10", MAIN_THREAD_ID))).toBe("103");
      expect(instance.domain.runSync(threads.session(MAIN_THREAD_ID))).toBe(mainBefore);
      expect(instance.domain.runSync(threads.threadOfSession("103"))).toBeUndefined();
    });
  });

  it("fails with pi's error when pi refuses for another reason", async () => {
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName("live-session-refuse@test"));
    await runInDurableObject(stub, async (instance: TockDO) => {
      const exit = await live(instance, harness(new Set(), "rate limited"), "11");
      expect(Exit.isFailure(exit) && exit.cause.reasons.find((reason) => reason._tag === "Fail")).toMatchObject({
        error: { _tag: "PiError", message: "rate limited 11" },
      });
    });
  });

  it("gives the heartbeat placeholder one real conversation, and a new one if pi loses it", async () => {
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName("live-session-heartbeat@test"));
    await runInDurableObject(stub, async (instance: TockDO, state) => {
      const known = new Set<string>();
      const fake = harness(known);
      const first = ok(await live(instance, fake, "triage:heartbeat"));
      expect(first).toBe("101");
      expect(heartbeatSessionId(state.storage.sql)).toBe("101");
      expect(ok(await live(instance, fake, "triage:heartbeat"))).toBe("101");
      known.delete("101");
      expect(ok(await live(instance, fake, "triage:heartbeat"))).toBe("102");
      expect(heartbeatSessionId(state.storage.sql)).toBe("102");
      const refusing = harness(new Set(), "rate limited");
      expect(Exit.isFailure(await live(instance, refusing, "triage:heartbeat"))).toBe(true);
    });
  });
});
