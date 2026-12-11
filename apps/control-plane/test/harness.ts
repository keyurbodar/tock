import { abortAllDurableObjects, applyD1Migrations, env, listDurableObjectIds, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import worker from "../src/index";
import type { ControlPlaneEnv } from "../src/env";

export const testEnv = env as unknown as ControlPlaneEnv & {
  TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
  TEST_CLERK_PRIVATE_JWK: string;
};

export const migrate = () => applyD1Migrations(testEnv.AUTH_DB, testEnv.TEST_MIGRATIONS);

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

/** Steers the fake outbound world (see fake-outbound.ts) and returns what it has seen. */
export const fake = async (patch?: Record<string, unknown>) =>
  (await (
    await fetch("https://fake.test/state", patch ? { method: "POST", body: JSON.stringify(patch) } : undefined)
  ).json()) as {
    exchanges: Record<string, number>;
    refreshes: string[];
    uploads: Array<{ worker: string; fresh: boolean; bindings: string[] }>;
    workersDev: Record<string, boolean>;
    buckets: string[];
    deletes: number;
  };

/** A signed-in user's request to the control plane Worker, optionally under a different deployment env. */
export const control = async (user: string, path: string, init: RequestInit = {}, deployment: ControlPlaneEnv = testEnv) =>
  worker.fetch(
    new Request(`https://app.kiko.works${path}`, {
      ...init,
      headers: { authorization: `Bearer ${await clerkToken(user)}`, "content-type": "application/json", ...init.headers },
    }),
    deployment,
  );

export interface JobView {
  state: string;
  step: string;
  updatedAt: number;
  accounts?: Array<{ id: string }>;
  backend?: { backendOrigin: string; accessKey: string; deployedVersion: string; r2Enabled: boolean; maxFileBytes: number };
  error?: { fault: string; message: string };
}

export const job = async (user: string, jobId: string) => (await (await control(user, `/api/control/jobs/${jobId}`)).json()) as JobView;

export const jobStub = (jobId: string) => testEnv.CONNECT_JOBS.get(testEnv.CONNECT_JOBS.idFromName(jobId));

/** Stops every job a test left mid-way (its pending alarm and any step in flight), so it never runs on into the next test's fake world. */
export const parkJobs = async () => {
  for (const id of await listDurableObjectIds(testEnv.CONNECT_JOBS)) {
    await runInDurableObject(testEnv.CONNECT_JOBS.get(id), (_instance, state) => state.storage.deleteAlarm());
  }
  await abortAllDurableObjects();
};

/**
 * Runs the job's alarm until it reaches one of `states` (the alarm is what drives a job in production). The runtime also
 * fires a due alarm by itself; while that run is in flight there is no alarm to run, so wait for it to land.
 */
export async function driveUntil(user: string, jobId: string, states: string[], maxAlarms = 10) {
  const stub = jobStub(jobId);
  const seen: string[] = [];
  const deadline = Date.now() + 10_000;
  for (let ran = 0; ran < maxAlarms && Date.now() < deadline; ) {
    const current = await job(user, jobId);
    if (seen.at(-1) !== `${current.state}/${current.step}`) seen.push(`${current.state}/${current.step}`);
    if (states.includes(current.state)) return { current, seen };
    if (await runDurableObjectAlarm(stub)) ran += 1;
    else await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`job never reached ${states.join("|")}: ${seen.join(" → ")}`);
}

export const connect = async (user: string, code: string) => {
  const startedAt = Date.now();
  const res = await control(user, "/api/control/cloudflare/connect", {
    method: "POST",
    body: JSON.stringify({ code, codeVerifier: "verifier", timezone: "Asia/Kolkata" }),
  });
  return { res, ms: Date.now() - startedAt, body: (await res.json()) as { jobId: string } };
};

/** The deploy events the control plane recorded for a user, oldest first. */
export const deployEvents = async (user: string) =>
  (
    await testEnv.AUTH_DB.prepare("SELECT action, ok, fault, detail FROM deploy_events WHERE clerk_user_id = ?1 ORDER BY id")
      .bind(user)
      .all<{ action: string; ok: number; fault: string | null; detail: string | null }>()
  ).results;
