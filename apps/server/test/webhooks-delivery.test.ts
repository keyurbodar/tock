import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { Webhooks, type WebhookIngestInput } from "../src/automation/Webhooks.js";
import { makeDomainRuntime } from "./support/domain.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { memoryScheduler, testSeed } from "./support/domain.js";

const testEnv = env as unknown as Env;
const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));

const delivery = (deliveryId: string): WebhookIngestInput => ({
  hookId: "deploys",
  deliveryId,
  token: "",
  headers: { "content-type": "application/json" },
  rawBody: new TextEncoder().encode('{"status":"failed"}'),
  payload: { status: "failed" },
  verifiedAtEdge: true,
});

describe("webhook deliveries", () => {
  it("queues only one job for concurrent copies of a delivery", () =>
    inDO("webhook-concurrent@test", async (state) => {
      const scheduler = memoryScheduler();
      const domain = makeDomainRuntime(testSeed({ ctx: state, env: testEnv, scheduler }));
      const webhooks = domain.runSync(Webhooks);
      const results = await Promise.all(Array.from({ length: 8 }, () => domain.runPromise(webhooks.enqueue(delivery("same")))));
      expect([...scheduler.jobs.values()].filter((job) => job.callback === "processWebhook")).toHaveLength(1);
      expect(results.filter((result) => result.duplicate)).toHaveLength(7);
    }));

  it("lets the sender retry a queued delivery whose processing failed", () =>
    inDO("webhook-retry-after-failure@test", async (state) => {
      const scheduler = memoryScheduler();
      const wakes: string[] = [];
      const domain = makeDomainRuntime(
        testSeed({
          ctx: state,
          env: testEnv,
          scheduler,
          sessions: {
            wake: async (opts) => {
              wakes.push(opts.text);
              throw new Error("model unavailable");
            },
          },
        }),
      );
      const webhooks = domain.runSync(Webhooks);

      expect(await domain.runPromise(webhooks.enqueue(delivery("d1")))).toMatchObject({ accepted: true, queued: true });
      expect(await domain.runPromise(webhooks.enqueue(delivery("d1")))).toMatchObject({ accepted: true, duplicate: true });
      const queued = [...scheduler.jobs.values()].filter((job) => job.callback === "processWebhook");
      expect(queued).toHaveLength(1);
      await domain.runPromise(webhooks.processQueued(queued[0]!.payload as Parameters<typeof webhooks.processQueued>[0]));

      expect(wakes).toHaveLength(1);
      expect(await domain.runPromise(webhooks.enqueue(delivery("d1")))).toMatchObject({ accepted: true, queued: true });
    }));

  it("fails a signed delivery when the vault has no master key, rather than rejecting the sender", () =>
    inDO("webhook-vault-keyless@test", async (state) => {
      const domain = makeDomainRuntime(testSeed({ ctx: state, env: { ...testEnv, VAULT_MASTER_KEY: "" } }));
      const signed = { ...delivery("d2"), verifiedAtEdge: false, token: "sender-token" };

      expect(await domain.runPromise(Effect.flip(Webhooks.use((w) => w.enqueue(signed))))).toMatchObject({ _tag: "VaultKeyMissing" });
    }));
});
