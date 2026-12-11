import { env, runInDurableObject } from "cloudflare:test";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import { decodeVaultCredential, encodeVaultCredential } from "../src/runtime/credentials.js";
import { DEFAULT_MODEL, usesDemo } from "../src/runtime/model-spec.js";
import { Models } from "../src/runtime/Models.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { manualClock, testSeed } from "./support/domain.js";

const testEnv = env as unknown as WorkerEnv;

const withModels = (overrides: Partial<WorkerEnv>, body: (domain: ReturnType<typeof makeDomainRuntime>, models: Models["Service"]) => Promise<void>) => {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`models-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
  return runInDurableObject(stub, async (_instance, state) => {
    const domain = makeDomainRuntime(testSeed({ ctx: state, env: { ...testEnv, ...overrides } as WorkerEnv }));
    await body(domain, domain.runSync(Models));
  });
};

const failureOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? (exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error as { _tag: string; detail?: string }) : undefined;

describe("vault credentials", () => {
  it("round-trip a bare API key and a structured credential", () => {
    const key = { type: "api_key" as const, key: "sk-live-123" };
    const oauth = { type: "oauth" as const, access: "a", refresh: "r", expires: 1_700_000_000_000 };
    expect(decodeVaultCredential(encodeVaultCredential(key))).toEqual(key);
    expect(decodeVaultCredential(encodeVaultCredential(oauth as never))).toEqual(oauth);
  });
});

describe("demo model", () => {
  it("is recognised by its spec and nothing else", () => {
    expect(usesDemo("kiko/demo")).toBe(true);
    expect(usesDemo(DEFAULT_MODEL)).toBe(false);
  });
});

describe("Models provider auth", () => {
  it("keeps a provider's credential in the vault, lists it as connected, and disconnects it", async () => {
    await withModels({}, async (domain, models) => {
      await models.credentials.modify("anthropic", async () => ({ type: "api_key", key: "sk-ant-test" }));
      expect(await models.credentials.read("anthropic")).toEqual({ type: "api_key", key: "sk-ant-test" });
      const providers = await domain.runPromise(models.listProviders());
      expect(providers.find((provider) => provider.id === "anthropic")).toMatchObject({ configured: true, authType: "api_key" });
      expect(providers.find((provider) => provider.id === "openai")).toMatchObject({ configured: false });
      expect(await domain.runPromise(models.disconnect("anthropic"))).toEqual({ providerId: "anthropic", disconnected: true });
      expect(await models.credentials.read("anthropic")).toBeUndefined();
    });
  });

  it("refuses an unknown provider with a reason that names it", async () => {
    await withModels({}, async (domain, models) => {
      for (const exit of [
        await domain.runPromiseExit(models.setApiKey("no-such-provider", "k")),
        await domain.runPromiseExit(models.oauthStart("no-such-provider")),
      ]) {
        expect(failureOf(exit)).toMatchObject({ _tag: "ProviderAuthFailed" });
        expect(failureOf(exit)?.detail).toContain("no-such-provider");
      }
    });
  });

  it("starts an OAuth sign-in for a provider that offers one", async () => {
    await withModels({}, async (domain, models) => {
      const flow = await domain.runPromise(models.oauthStart("anthropic"));
      expect(flow.flowId).not.toBe("");
    });
  });

  it("cannot list or read credentials without the vault key", async () => {
    await withModels({ VAULT_MASTER_KEY: "" }, async (domain, models) => {
      expect(failureOf(await domain.runPromiseExit(models.listProviders()))).toMatchObject({ _tag: "ProviderAuthFailed" });
      await expect(models.credentials.read("anthropic")).rejects.toBeDefined();
    });
  });
});

describe("provider sign-in flows", () => {
  it("fails a sign-in another sign-in replaces, and one left waiting for more than ten minutes", () =>
    withModels({}, async (domain, models) => {
      let now = 1_800_000_000_000;
      const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
        domain.runPromise(Effect.provideService(effect, Clock.Clock, manualClock(() => now)));
      const first = await run(models.oauthStart("anthropic"));
      expect(first.status).toBe("awaiting_input");
      const second = await run(models.oauthStart("anthropic"));
      expect(await run(models.oauthStatus(first.flowId))).toMatchObject({ status: "failed", error: "Sign-in replaced by a new sign-in attempt." });

      now += 9 * 60_000;
      expect(await run(models.oauthStatus(second.flowId))).toMatchObject({ status: "awaiting_input" });
      now += 2 * 60_000;
      expect(await run(models.oauthSubmit(second.flowId, "code"))).toMatchObject({
        status: "failed",
        error: "Sign-in session expired. Please start sign-in again.",
      });
    }), 30_000);
});
