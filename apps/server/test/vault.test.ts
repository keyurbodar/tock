import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import { Vault } from "../src/storage/Vault.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { testSeed } from "./support/domain.js";

const testEnv = env as unknown as WorkerEnv;
const API = "https://api.example.test";

const withVault = (body: (keyed: ReturnType<typeof makeDomainRuntime>, keyless: ReturnType<typeof makeDomainRuntime>) => Promise<void>) => {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`vault-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
  return runInDurableObject(stub, async (_instance, state) =>
    body(
      makeDomainRuntime(testSeed({ ctx: state, env: testEnv })),
      makeDomainRuntime(testSeed({ ctx: state, env: { ...testEnv, VAULT_MASTER_KEY: "" } })),
    ),
  );
};

const failureTag = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? (exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error as { _tag?: string } | undefined)?._tag : "success";

describe("Vault", () => {
  it("deletes a stored secret once and says whether anything was removed", async () => {
    await withVault(async (domain) => {
      const vault = domain.runSync(Vault);
      await domain.runPromise(vault.set("API_KEY", "s3cret", "", "", API));
      expect(await domain.runPromise(vault.delete("API_KEY"))).toBe(true);
      expect(await domain.runPromise(vault.resolve("API_KEY"))).toBeUndefined();
      expect(await domain.runPromise(vault.delete("API_KEY"))).toBe(false);
      expect(await domain.runPromise(vault.delete("NEVER_SET"))).toBe(false);
    });
  });

  it("fills a header record only for the secret's own origin", async () => {
    await withVault(async (domain) => {
      const vault = domain.runSync(Vault);
      await domain.runPromise(vault.set("API_KEY", "s3cret", "", "", API));
      const headers = { authorization: "Bearer {{secret:API_KEY}}", accept: "application/json" };
      expect(await domain.runPromise(vault.injectRecordForUrl(`${API}/v1/items`, headers))).toEqual({
        authorization: "Bearer s3cret",
        accept: "application/json",
      });
      expect(failureTag(await domain.runPromiseExit(vault.injectRecordForUrl("https://evil.example.test/steal", headers)))).toBe("SecretRefused");
    });
  });

  it("fails closed without a vault key when a stored secret must be read or rewritten", async () => {
    await withVault(async (keyed, keyless) => {
      await keyed.runPromise(Effect.flatMap(Vault, (vault) => vault.set("API_KEY", "s3cret", "", "", API)));
      const vault = keyless.runSync(Vault);
      expect(failureTag(await keyless.runPromiseExit(vault.update("API_KEY", { value: "rotated" })))).toBe("VaultKeyMissing");
      expect(failureTag(await keyless.runPromiseExit(vault.injectForUrl(`${API}/x`, "Bearer {{secret:API_KEY}}")))).toBe("VaultKeyMissing");
      expect(failureTag(await keyless.runPromiseExit(vault.injectRecordForUrl(`${API}/x`, { authorization: "Bearer {{secret:API_KEY}}" })))).toBe("VaultKeyMissing");
      expect(await keyed.runPromise(Effect.flatMap(Vault, (v) => v.resolve("API_KEY")))).toBe("s3cret");
    });
  });

  it("lists the secrets the agent may template, each with the only origin it may reach", async () => {
    await withVault(async (domain) => {
      const vault = domain.runSync(Vault);
      await domain.runPromise(vault.set("GITHUB_TOKEN", "ghp_1", "GitHub API", "", "https://api.github.com"));
      await domain.runPromise(vault.set("STRIPE_KEY", "sk_1", "", "", "https://api.stripe.com"));
      await domain.runPromise(vault.set("UNBOUND", "x"));
      expect((await domain.runPromise(vault.renderManifest())).split("\n").sort()).toEqual([
        "- {{secret:GITHUB_TOKEN}} (origin: https://api.github.com, GitHub API)",
        "- {{secret:STRIPE_KEY}} (origin: https://api.stripe.com)",
      ]);
    });
  });
});
