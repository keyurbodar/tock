#!/usr/bin/env bun
/**
 * Real @earendil-works/pi-ai integration verification for Kiko (Cloudflare Workers).
 *
 * Proves:
 *   1. Bundled OAuth flows are registered via registerBunOAuthFlows() (no import.meta.url.endsWith crash).
 *   2. Every OAuth-capable provider starts cleanly without missing deviceId or loader crashes.
 *   3. API key validation passes `sessionId` so session-routed providers (e.g. opencode-go)
 *      inject `x-opencode-session` instead of failing with 400 MissingSessionID.
 *   4. Static vs dynamic provider validation rejects bad keys without persisting them.
 */
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { Credential, CredentialInfo, CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import {
  listPiProviders,
  startProviderOAuth,
  validateAndSaveProviderApiKey,
} from "../src/runtime/provider-auth.ts";

function createMemoryCredentialStore(): CredentialStore & { dump(): Map<string, Credential> } {
  const map = new Map<string, Credential>();
  return {
    dump: () => map,
    async read(providerId: string) {
      return map.get(providerId);
    },
    async list(): Promise<readonly CredentialInfo[]> {
      return Array.from(map.entries()).map(([providerId, c]) => ({ providerId, type: c.type }));
    },
    async modify(providerId: string, fn) {
      const next = await fn(map.get(providerId));
      if (next === undefined) return map.get(providerId);
      map.set(providerId, next);
      return next;
    },
    async delete(providerId: string) {
      map.delete(providerId);
    },
  };
}

/** This script is an entry point: each provider-auth effect runs here, with the platform's web-crypto randomness. */
const run = <A, E>(effect: Effect.Effect<A, E, SecureRandom.SecureRandom>) =>
  Effect.runPromiseExit(Effect.provide(effect, SecureRandom.layerWebCrypto));

let failures = 0;
function pass(label: string, detail = "") {
  console.log(`[pi-ai] PASS  ${label}${detail ? ` — ${detail}` : ""}`);
}
function fail(label: string, detail: string) {
  failures++;
  console.error(`[pi-ai] FAIL  ${label} — ${detail}`);
}

const creds = createMemoryCredentialStore();
const models = builtinModels({ credentials: creds });

// 1. Live provider enumeration
const listed = await run(listPiProviders(models, creds));
const providers = Exit.isSuccess(listed) ? listed.value : [];
if (providers.length >= 20) {
  pass("listPiProviders", `${providers.length} providers enumerated from @earendil-works/pi-ai`);
} else {
  fail("listPiProviders", `Expected >= 20 providers, got ${providers.length}`);
}

const oauthProviders = providers.filter((p) => p.supportsOAuth);
console.log(`[pi-ai] OAuth providers (${oauthProviders.length}): ${oauthProviders.map((p) => p.id).join(", ")}`);

// 2. Verify every OAuth provider can start without import.meta.url.endsWith or missing deviceId
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  // Stub device-code initiation endpoints so we prove the loader + flow wiring offline
  return new Response(
    JSON.stringify({
      device_code: "dev_test_code",
      user_code: "TEST-1234",
      verification_uri: `${new URL(url).origin}/device`,
      verification_uri_complete: `${new URL(url).origin}/device?user_code=TEST-1234`,
      expires_in: 600,
      interval: 60,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}) as typeof fetch;

try {
  for (const prov of oauthProviders) {
    const started = await run(startProviderOAuth(models, prov.id));
    if (Exit.isFailure(started)) {
      fail(`oauth:${prov.id}`, String(started.cause));
    } else {
      const snap = started.value;
      if (snap.status === "failed") {
        fail(`oauth:${prov.id}`, snap.error ?? "failed without error message");
      } else if (snap.status === "awaiting_auth" || snap.status === "awaiting_input") {
        const detail = snap.deviceCode
          ? `deviceCode=${snap.deviceCode.userCode}`
          : snap.prompt
            ? `prompt=${snap.prompt.type}`
            : `authUrl=${snap.authUrl?.slice(0, 48)}…`;
        pass(`oauth:${prov.id}`, `${snap.status} (${detail})`);
      } else {
        fail(`oauth:${prov.id}`, `unexpected initial status: ${snap.status}`);
      }
    }
  }
} finally {
  globalThis.fetch = realFetch;
}

// 3. Verify validateAndSaveProviderApiKey passes sessionId for opencode-go (x-opencode-session)
{
  let capturedSessionId: string | undefined;
  let capturedApiKey: string | undefined;
  const spyModels = {
    getProvider: (id: string) => models.getProvider(id),
    getAuth: async () => ({ apiKey: "test-opencode-key" }),
    completeSimple: async (_model: unknown, _ctx: unknown, opts?: { apiKey?: string; sessionId?: string }) => {
      capturedApiKey = opts?.apiKey;
      capturedSessionId = opts?.sessionId;
      return { stopReason: "stop" as const, content: [] };
    },
  } as unknown as MutableModels;

  const ocCreds = createMemoryCredentialStore();
  await run(validateAndSaveProviderApiKey(spyModels, ocCreds, "opencode-go", "test-opencode-key"));
  if (capturedApiKey === "test-opencode-key" && capturedSessionId && capturedSessionId.startsWith("kiko-probe-opencode-go-")) {
    pass("apiKey:opencode-go sessionId", `sessionId=${capturedSessionId}`);
  } else {
    fail(
      "apiKey:opencode-go sessionId",
      `Expected sessionId starting with kiko-probe-opencode-go-, got ${String(capturedSessionId)}`,
    );
  }
  if ((await ocCreds.read("opencode-go"))?.type === "api_key") {
    pass("apiKey:opencode-go persisted", "credential stored in Vault store after passing probe");
  } else {
    fail("apiKey:opencode-go persisted", "credential not stored");
  }
}

// 4. Verify failed probe does NOT persist invalid API key
{
  const spyFailModels = {
    getProvider: (id: string) => models.getProvider(id),
    getAuth: async () => ({ apiKey: "bad-key" }),
    completeSimple: async () => ({ stopReason: "error" as const, errorMessage: "401 Unauthorized", content: [] }),
  } as unknown as MutableModels;

  const badCreds = createMemoryCredentialStore();
  const rejected = Exit.isFailure(await run(validateAndSaveProviderApiKey(spyFailModels, badCreds, "opencode-go", "bad-key")));
  if (rejected && (await badCreds.read("opencode-go")) === undefined) {
    pass("apiKey:reject-invalid", "rejected 401 probe and left Vault untouched");
  } else {
    fail("apiKey:reject-invalid", `rejected=${rejected}, stored=${String(await badCreds.read("opencode-go"))}`);
  }
}

console.log(`\n[pi-ai] Summary: ${failures === 0 ? "ALL PASSED" : `${failures} FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
