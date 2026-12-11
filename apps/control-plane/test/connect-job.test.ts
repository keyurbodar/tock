import { applyD1Migrations, env, runDurableObjectAlarm } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import type { ControlPlaneEnv } from "../src/env";

const testEnv = env as unknown as ControlPlaneEnv & {
  TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
  TEST_CLERK_PRIVATE_JWK: string;
};

const b64url = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === "string" ? bytes : String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function clerkToken(sub: string): Promise<string> {
  const jwk = JSON.parse(testEnv.TEST_CLERK_PRIVATE_JWK) as JsonWebKey & { kid: string };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: jwk.kid }))}.${b64url(
    JSON.stringify({ sub, email: `${sub}@test`, iss: "https://clerk.test", iat: now, exp: now + 600 }),
  )}`;
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(input)));
  return `${input}.${b64url(signature)}`;
}

const fake = async (patch?: Record<string, unknown>) =>
  (await (
    await fetch("https://fake.test/state", patch ? { method: "POST", body: JSON.stringify(patch) } : undefined)
  ).json()) as {
    exchanges: Record<string, number>;
    uploads: Array<{ worker: string; fresh: boolean; bindings: string[] }>;
    deletes: number;
  };

const control = async (user: string, path: string, init: RequestInit = {}) =>
  worker.fetch(
    new Request(`https://app.kiko.works${path}`, {
      ...init,
      headers: { authorization: `Bearer ${await clerkToken(user)}`, "content-type": "application/json", ...init.headers },
    }),
    testEnv,
  );

const job = async (user: string, jobId: string) =>
  (await (await control(user, `/api/control/jobs/${jobId}`)).json()) as {
    state: string;
    step: string;
    accounts?: Array<{ id: string }>;
    backend?: { backendOrigin: string; accessKey: string; deployedVersion: string };
    error?: { fault: string; message: string };
  };

/** Runs the job's alarm until it reaches one of `states` (the alarm is what drives a job in production). */
async function driveUntil(user: string, jobId: string, states: string[], maxAlarms = 10) {
  const stub = testEnv.CONNECT_JOBS.get(testEnv.CONNECT_JOBS.idFromName(jobId));
  const seen: string[] = [];
  for (let i = 0; i < maxAlarms; i++) {
    const current = await job(user, jobId);
    seen.push(`${current.state}/${current.step}`);
    if (states.includes(current.state)) return { current, seen };
    await runDurableObjectAlarm(stub);
  }
  throw new Error(`job never reached ${states.join("|")}: ${seen.join(" → ")}`);
}

const connect = async (user: string, code: string) => {
  const startedAt = Date.now();
  const res = await control(user, "/api/control/cloudflare/connect", {
    method: "POST",
    body: JSON.stringify({ code, codeVerifier: "verifier", timezone: "Asia/Kolkata" }),
  });
  return { res, ms: Date.now() - startedAt, body: (await res.json()) as { jobId: string } };
};

beforeAll(async () => {
  await applyD1Migrations(testEnv.AUTH_DB, testEnv.TEST_MIGRATIONS);
});

beforeEach(async () => {
  await fake({ reset: true });
});

describe("C5 connect job", () => {
  it("returns 202 with a job id at once and finishes the deploy as a job, after DNS resolves", async () => {
    await fake({ nxdomainAnswers: 2 });
    const { res, ms, body } = await connect("user_fresh", "code-fresh");
    expect(res.status).toBe(202);
    expect(body.jobId).toMatch(/^[0-9a-f]{32}$/);
    expect(ms).toBeLessThan(15_000);

    const { current, seen } = await driveUntil("user_fresh", body.jobId, ["done", "failed"]);
    expect(current.state).toBe("done");
    expect(seen).toContain("verifying_reachability/dns_pending");
    expect(current.backend).toMatchObject({ backendOrigin: "https://yuki.fake-sub.workers.dev", deployedVersion: "0.3.0" });
    expect(current.backend?.accessKey).toMatch(/^[0-9a-f]{64}$/);

    const calls = await fake();
    expect(calls.exchanges["code-fresh"]).toBe(1);
    expect(calls.uploads).toEqual([
      expect.objectContaining({ worker: "yuki", fresh: true, bindings: expect.arrayContaining(["KIKO_ACCESS_KEY", "VAULT_MASTER_KEY"]) }),
    ]);
    expect(calls.deletes).toBe(0);

    const backend = (await (await control("user_fresh", "/api/control/backend")).json()) as { connected: boolean; backend: { accessKey: string } };
    expect(backend.connected).toBe(true);
    expect(backend.backend.accessKey).toBe(current.backend?.accessKey);
  });

  it("spends the OAuth code once: a repeated POST returns the same job", async () => {
    const first = await connect("user_repeat", "code-repeat");
    const second = await connect("user_repeat", "code-repeat");
    expect(second.res.status).toBe(202);
    expect(second.body.jobId).toBe(first.body.jobId);
    await driveUntil("user_repeat", first.body.jobId, ["done"]);
    expect((await fake()).exchanges["code-repeat"]).toBe(1);
  });

  it("waits in choose_account for a multi-account login and continues after the pick", async () => {
    await fake({ accounts: 2 });
    const { body } = await connect("user_multi", "code-multi");
    const { current } = await driveUntil("user_multi", body.jobId, ["choose_account"]);
    expect(current.accounts?.map((a) => a.id)).toEqual(["acct1aaaaaaaa", "acct2aaaaaaaa"]);
    const picked = await control("user_multi", `/api/control/jobs/${body.jobId}/account`, {
      method: "POST",
      body: JSON.stringify({ accountId: "acct2aaaaaaaa" }),
    });
    expect(picked.status).toBe(200);
    expect((await driveUntil("user_multi", body.jobId, ["done"])).current.state).toBe("done");
  });

  it("never deletes an existing Worker: a Durable Object class clash fails with a user fault and resumes on retry", async () => {
    await fake({ workerExists: true, uploadError: "Cannot apply new-class migration to class 'OwnerDO' (code 10064)" });
    const { body } = await connect("user_clash", "code-clash");
    const failed = (await driveUntil("user_clash", body.jobId, ["failed"])).current;
    expect(failed.step).toBe("uploading");
    expect(failed.error).toMatchObject({ fault: "user" });
    expect(failed.error?.message).toContain("Rename or delete it");
    expect((await fake()).deletes).toBe(0);

    await fake({ uploadError: null });
    const retried = await control("user_clash", `/api/control/jobs/${body.jobId}/retry`, { method: "POST" });
    expect(retried.status).toBe(200);
    expect((await driveUntil("user_clash", body.jobId, ["done"])).current.state).toBe("done");
    const calls = await fake();
    expect(calls.exchanges["code-clash"]).toBe(1);
    expect(calls.uploads).toEqual([expect.objectContaining({ worker: "yuki", fresh: false })]);
    expect(calls.deletes).toBe(0);
  });

  it("shows a job only to the user who started it", async () => {
    const { body } = await connect("user_owner", "code-owner");
    expect((await control("user_other", `/api/control/jobs/${body.jobId}`)).status).toBe(404);
  });

  it("refuses requests without a valid Clerk token", async () => {
    const res = await worker.fetch(new Request("https://app.kiko.works/api/control/backend"), testEnv);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "missing_clerk_token" });
  });

  it("accepts a RUM batch without auth and refuses malformed ones", async () => {
    const post = (body: unknown) =>
      worker.fetch(new Request("https://app.kiko.works/api/control/rum", { method: "POST", body: JSON.stringify(body) }), testEnv);
    const ok = await post({
      buildId: "b1",
      events: [
        { kind: "mark", name: "shell-painted", ms: 120 },
        { kind: "connection_failure", reason: "dns_pending", count: 2 },
      ],
    });
    expect(ok.status).toBe(204);
    expect((await post({ buildId: "b1", events: [{ kind: "mark", name: "made-up", ms: 1 }] })).status).toBe(400);
  });
});
