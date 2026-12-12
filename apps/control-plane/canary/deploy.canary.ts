import { applyD1Migrations, env, runDurableObjectAlarm } from "cloudflare:test";
// Vitest globals (canary/vitest.config.ts sets globals: true): this opt-in suite deploys real Workers and is not part of `vitest run`.
import { storedKey } from "../test/harness";
import { SERVER_BUNDLE_FILE, unpackServerBundle } from "@kiko/protocol";
import * as Option from "effect/Option";
import worker from "../src/index";
import type { ControlPlaneEnv } from "../src/env";

const canary = env as unknown as ControlPlaneEnv & {
  TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
  TEST_CLERK_PRIVATE_JWK: string;
  BACKEND_WORKER_NAME: string;
  CANARY_LEGACY: string;
  CANARY_BASE: string;
  CANARY_COLD: string;
  CANARY_ACCOUNT_ID: string;
  RUN_PREVIOUS: boolean;
  RUN_BASE: boolean;
  CANARY_API_TOKEN: string;
};
const CF = `https://api.cloudflare.com/client/v4/accounts/${canary.CANARY_ACCOUNT_ID}/workers`;
const cfHeaders = { authorization: `Bearer ${canary.CANARY_API_TOKEN}` };
const report = (event: string, data: Record<string, unknown>) => console.log(`CANARY ${JSON.stringify({ event, ...data })}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const b64url = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === "string" ? bytes : String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function clerkToken(sub: string): Promise<string> {
  const jwk = JSON.parse(canary.TEST_CLERK_PRIVATE_JWK) as JsonWebKey & { kid: string };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: jwk.kid }))}.${b64url(
    JSON.stringify({ sub, email: "canary@kiko.test", iss: "https://clerk.test", iat: now, exp: now + 3600 }),
  )}`;
  return `${input}.${b64url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(input))))}`;
}
const control = async (path: string, init: RequestInit = {}, target: ControlPlaneEnv = canary) =>
  worker.fetch(
    new Request(`https://app.kiko.works${path}`, {
      ...init,
      headers: { authorization: `Bearer ${await clerkToken("user_canary")}`, "content-type": "application/json" },
    }),
    target,
  );

/** Times a request; the first after a deploy lands on a fresh isolate. */
async function timed(url: string, init?: RequestInit) {
  const started = performance.now();
  const res = await fetch(url, init);
  const body = await res.text();
  return { ms: Math.round(performance.now() - started), status: res.status, body, timing: res.headers.get("server-timing") };
}

async function coldThenWarm(origin: string, label: string) {
  const cold = await timed(`${origin}/api/v1/health`);
  const warm: number[] = [];
  for (let i = 0; i < 5; i++) warm.push((await timed(`${origin}/api/v1/health`)).ms);
  const warmMedian = [...warm].sort((a, b) => a - b)[2]!;
  report("cold_vs_warm", { label, coldMs: cold.ms, warmMs: warm, warmMedian, coldExtraMs: cold.ms - warmMedian, status: cold.status });
  return { cold, warmMedian };
}

/** The C2 socket check, run by the outbound service in Node (see canary/outbound.ts probeSocket). */
const socketRpc = async (origin: string, accessKey: string) =>
  (await (await fetch(`https://ws-probe.test/?origin=${encodeURIComponent(origin)}&key=${encodeURIComponent(accessKey)}`)).json()) as {
    status: number;
    protocol: string | null;
    exit?: string;
    ms: number | null;
    closed?: string;
  };

/** The handshake's own answer (status and body), which a browser socket cannot show; run in Node like socketRpc. */
const handshake = async (origin: string, accessKey: string) =>
  (await (await fetch(`https://ws-handshake.test/?origin=${encodeURIComponent(origin)}&key=${encodeURIComponent(accessKey)}`)).json()) as {
    status: number;
    body: string;
  };

async function deleteWorker(name: string) {
  const res = await fetch(`${CF}/scripts/${name}?force=true`, { method: "DELETE", headers: cfHeaders });
  report("cleanup", { worker: name, status: res.status });
  expect(res.ok || res.status === 404).toBe(true);
}

type Read = (file: string) => Promise<ArrayBuffer>;
const readBranch: Read = async (file) => {
  const bundle = await branchBundle();
  if (file === "manifest.json") {
    const { compatibilityDate, compatibilityFlags, modules } = bundle;
    return new TextEncoder().encode(JSON.stringify({
      compatibilityDate, compatibilityFlags, modules: modules.map(({ name, contentType }) => ({ name, contentType })),
    })).buffer;
  }
  const bytes = file === "kiko-server.mjs" ? bundle.main : bundle.modules.find((mod) => mod.name === file)?.bytes;
  if (!bytes) throw new Error("Missing bundle module");
  return Uint8Array.from(bytes).buffer;
};
const loadBranch = async () => {
  const res = await canary.ASSETS.fetch(`https://assets.local/_bundles/${SERVER_BUNDLE_FILE}`);
  return Option.getOrThrow(unpackServerBundle(new Uint8Array(await res.arrayBuffer())));
};
let packed: ReturnType<typeof loadBranch> | undefined;
const branchBundle = () => (packed ??= loadBranch());
const readBase: Read = async (file) => (await fetch(`https://base-bundle.test/${file}`)).arrayBuffer();
const upload = async (name: string, read: Read, fresh: boolean) => {
  const manifest = JSON.parse(new TextDecoder().decode(await read("manifest.json"))) as {
    compatibilityDate: string;
    compatibilityFlags: string[];
    modules: Array<{ name: string; contentType: string }>;
  };
  const form = new FormData();
  form.append(
    "metadata",
    new Blob(
      [
        JSON.stringify({
          main_module: "index.mjs",
          compatibility_date: manifest.compatibilityDate,
          compatibility_flags: manifest.compatibilityFlags,
          ...(fresh ? { migrations: { new_tag: "v1", new_sqlite_classes: ["TockDO"] } } : { keep_bindings: ["secret_text"] }),
          bindings: [
            { type: "durable_object_namespace", name: "TOCK_DO", class_name: "TockDO" },
            ...(fresh
              ? [
                  { type: "secret_text", name: "KIKO_ACCESS_KEY", text: "canary-cold-key" },
                  { type: "secret_text", name: "VAULT_MASTER_KEY", text: "canary-cold-vault-key-0123456789" },
                ]
              : []),
          ],
        }),
      ],
      { type: "application/json" },
    ),
  );
  form.append("index.mjs", new Blob([await read("kiko-server.mjs")], { type: "application/javascript+module" }), "index.mjs");
  for (const mod of manifest.modules) form.append(mod.name, new Blob([await read(mod.name)], { type: mod.contentType }), mod.name);
  const put = await fetch(`${CF}/scripts/${name}`, { method: "PUT", headers: cfHeaders, body: form });
  expect(put.ok).toBe(true);
};
const readPrevious: Read = async (file) => (await fetch(`https://previous-bundle.test/${file}`)).arrayBuffer();

let subdomain: string;
let backend: { backendOrigin: string; accessKey: string } | null = null;

beforeAll(async () => {
  if (!canary.CANARY_API_TOKEN || !canary.CANARY_ACCOUNT_ID) {
    throw new Error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID");
  }
  const info = await fetch(`${CF}/subdomain`, { headers: cfHeaders });
  const result = (await info.json()) as { result?: { subdomain: string } };
  if (!info.ok || !result.result?.subdomain) throw new Error("Canary requires an existing workers.dev subdomain");
  subdomain = result.result.subdomain;
  await applyD1Migrations(canary.AUTH_DB, canary.TEST_MIGRATIONS);
});

afterAll(async () => {
  if (!subdomain) return;
  const names = [canary.BACKEND_WORKER_NAME, canary.CANARY_LEGACY];
  if (canary.RUN_BASE) names.push(canary.CANARY_BASE, canary.CANARY_COLD);
  await Promise.all(names.map(deleteWorker));
});

describe("canary on real Cloudflare", () => {
  it("fresh: the connect job deploys, waits for reachability, and serves protocol 4 with subprotocol auth", async () => {
    const posted = performance.now();
    const res = await control("/api/control/cloudflare/connect", {
      method: "POST",
      body: JSON.stringify({ code: `canary-${canary.BACKEND_WORKER_NAME}`, codeVerifier: "v", timezone: "UTC" }),
    });
    const { jobId } = (await res.json()) as { jobId: string };
    report("connect_posted", { status: res.status, ms: Math.round(performance.now() - posted) });
    expect(res.status).toBe(202);

    const stub = canary.CONNECT_JOBS.get(canary.CONNECT_JOBS.idFromName(jobId));
    const started = performance.now();
    let last = "";
    let job: { state: string; step: string; error?: unknown; backend?: { backendOrigin: string; accessKey: string } } = { state: "", step: "" };
    while (performance.now() - started < 300_000) {
      job = (await (await control(`/api/control/jobs/${jobId}`)).json()) as typeof job;
      const at = `${job.state}/${job.step}`;
      if (at !== last) report("job_state", { state: job.state, step: job.step, atMs: Math.round(performance.now() - started), error: job.error });
      last = at;
      if (job.state === "choose_account") {
        await control(`/api/control/jobs/${jobId}/account`, { method: "POST", body: JSON.stringify({ accountId: canary.CANARY_ACCOUNT_ID }) });
        continue;
      }
      if (job.state === "done" || job.state === "failed") break;
      await runDurableObjectAlarm(stub);
      await sleep(1_000);
    }
    expect(job.state).toBe("done");
    expect(job.backend).toBeDefined();
    expect(job.backend?.accessKey === undefined).toBe(true);
    const accessKey = await storedKey("user_canary");
    if (!accessKey) throw new Error("No deployed key in local D1");
    backend = { backendOrigin: job.backend!.backendOrigin, accessKey };
    expect(backend.backendOrigin).toBe(`https://${canary.BACKEND_WORKER_NAME}.${subdomain}.workers.dev`);

    const { cold } = await coldThenWarm(backend.backendOrigin, "fresh 0.3.0");
    expect(JSON.parse(cold.body)).toMatchObject({ ok: true, protocol: 4, version: "0.3.0" });
    report("server_timing", { timing: cold.timing });

    const socket = await socketRpc(backend.backendOrigin, backend.accessKey);
    report("subprotocol_rpc", socket);
    expect(socket).toMatchObject({ status: 101, protocol: "kiko.v4", exit: "Success" });
    const refused = await handshake(backend.backendOrigin, "not-the-key");
    report("subprotocol_wrong_key", refused);
    expect(refused.status).toBe(401);
  });

  it("upgrade: a newer build replaces the backend in place and keeps its access key", async () => {
    expect(backend).not.toBeNull();
    const res = await control(
      "/api/control/cloudflare/deploy",
      {
        method: "POST",
        body: JSON.stringify({ cfAccessToken: canary.CANARY_API_TOKEN, accountId: canary.CANARY_ACCOUNT_ID, workerName: canary.BACKEND_WORKER_NAME, preferR2: false }),
      },
      { ...canary, KIKO_SERVER_VERSION: "0.3.1-canary" },
    );
    const body = (await res.json()) as { ok: boolean; backend?: { accessKey: string; deployedVersion: string; healthy: boolean } };
    report("upgrade_response", { status: res.status, deployedVersion: body.backend?.deployedVersion, healthy: body.backend?.healthy });
    expect(res.status).toBe(200);
    expect(body.backend?.accessKey === undefined).toBe(true);
    expect((await storedKey("user_canary")) === backend!.accessKey).toBe(true);
    let version = "";
    for (let i = 0; i < 30 && version !== "0.3.1-canary"; i++) {
      version = ((await (await fetch(`${backend!.backendOrigin}/api/v1/health`)).json()) as { version: string }).version;
      if (version !== "0.3.1-canary") await sleep(2_000);
    }
    report("upgrade_live", { version });
    expect(version).toBe("0.3.1-canary");
    await coldThenWarm(backend!.backendOrigin, "upgraded 0.3.1-canary");
    report("handshake_after_upgrade", await handshake(backend!.backendOrigin, backend!.accessKey));
    const socket = await socketRpc(backend!.backendOrigin, backend!.accessKey);
    report("subprotocol_rpc_after_upgrade", socket);
    expect(socket).toMatchObject({ status: 101, protocol: "kiko.v4", exit: "Success" });
  });

  it.skipIf(!canary.RUN_PREVIOUS)("previous protocol: a v4 client is refused by a v3 backend, and the app's one-click update lands it on v4 in place", async () => {
    expect(backend).not.toBeNull();
    await upload(canary.BACKEND_WORKER_NAME, readPrevious, false);
    let protocol = 0;
    for (let i = 0; i < 30 && protocol !== 3; i++) {
      protocol = ((await (await fetch(`${backend!.backendOrigin}/api/v1/health`)).json()) as { protocol: number }).protocol;
      if (protocol !== 3) await sleep(2_000);
    }
    report("previous_live", { protocol });
    expect(protocol).toBe(3);
    const refused = await handshake(backend!.backendOrigin, backend!.accessKey);
    report("v4_client_on_v3_backend", refused);
    expect(refused.status).toBe(426);

    const res = await control("/api/control/cloudflare/deploy", {
      method: "POST",
      body: JSON.stringify({ accountId: canary.CANARY_ACCOUNT_ID, workerName: canary.BACKEND_WORKER_NAME, timezone: "UTC" }),
    });
    const body = (await res.json()) as { error?: string; backend?: { accessKey: string } };
    report("one_click_update", { status: res.status, error: body.error });
    expect(res.status).toBe(200);
    expect(body.backend?.accessKey === undefined).toBe(true);
    expect((await storedKey("user_canary")) === backend!.accessKey).toBe(true);
    for (let i = 0; i < 30 && protocol !== 4; i++) {
      protocol = ((await (await fetch(`${backend!.backendOrigin}/api/v1/health`)).json()) as { protocol: number }).protocol;
      if (protocol !== 4) await sleep(2_000);
    }
    report("updated_live", { protocol });
    expect(protocol).toBe(4);
    const attempts: Array<Awaited<ReturnType<typeof socketRpc>>> = [];
    while (attempts.length < 15 && attempts.at(-1)?.exit !== "Success") {
      if (attempts.length > 0) await sleep(2_000);
      attempts.push(await socketRpc(backend!.backendOrigin, backend!.accessKey));
    }
    report("subprotocol_rpc_after_update", { attempts });
    expect(attempts.at(-1)).toMatchObject({ status: 101, protocol: "kiko.v4", exit: "Success" });
  });

  it("upgrade race: what a socket sees in the seconds right after an in-place upgrade", async () => {
    expect(backend).not.toBeNull();
    for (const version of ["0.3.2-canary", "0.3.3-canary"]) {
      const held = fetch(
        `https://ws-hold.test/?origin=${encodeURIComponent(backend!.backendOrigin)}&key=${encodeURIComponent(backend!.accessKey)}&ms=45000`,
      ).then((r) => r.json() as Promise<Record<string, unknown>>);
      await sleep(1_000);
      const started = performance.now();
      const deploy = control(
        "/api/control/cloudflare/deploy",
        {
          method: "POST",
          body: JSON.stringify({ cfAccessToken: canary.CANARY_API_TOKEN, accountId: canary.CANARY_ACCOUNT_ID, workerName: canary.BACKEND_WORKER_NAME, preferR2: false }),
        },
        { ...canary, KIKO_SERVER_VERSION: version },
      );
      // Probe while the upload is in flight and for a while after it returns.
      let deployed = false;
      void deploy.then(() => (deployed = true));
      const outcomes: Array<Record<string, unknown>> = [];
      while (performance.now() - started < 60_000) {
        const [hs, health] = await Promise.all([
          handshake(backend!.backendOrigin, backend!.accessKey),
          fetch(`${backend!.backendOrigin}/api/v1/health`).then((r) => r.json() as Promise<{ version?: string }>).catch(() => ({ version: "error" })),
        ]);
        outcomes.push({ atMs: Math.round(performance.now() - started), deployed, handshake: hs.status, body: hs.body.slice(0, 120), version: health.version });
        if (deployed && outcomes.filter((o) => o.deployed).length >= 15) break;
        await sleep(300);
      }
      const res = await deploy;
      expect(res.status).toBe(200);
      expect(outcomes.some((o) => o.version === version && o.handshake === 101)).toBe(true);
      report("socket_open_across_upgrade", { version, ...(await held) });
      report("upgrade_race", { version, deployStatus: res.status, outcomes: outcomes.filter((o, i, all) => i === 0 || JSON.stringify({ ...o, atMs: 0 }) !== JSON.stringify({ ...all[i - 1], atMs: 0 })) });
    }
  });

  it("legacy class: an existing Worker with another Durable Object class fails as the user's to fix and is never deleted", async () => {
    const form = new FormData();
    form.append(
      "metadata",
      new Blob([JSON.stringify({ main_module: "index.mjs", compatibility_date: "2026-09-01", migrations: { new_tag: "v1", new_sqlite_classes: ["OwnerDO"] }, bindings: [{ type: "durable_object_namespace", name: "OWNER", class_name: "OwnerDO" }] })], { type: "application/json" }),
    );
    form.append(
      "index.mjs",
      new Blob(['import { DurableObject } from "cloudflare:workers"; export class OwnerDO extends DurableObject {} export default { fetch: () => new Response("legacy") };'], { type: "application/javascript+module" }),
      "index.mjs",
    );
    const legacy = await fetch(`${CF}/scripts/${canary.CANARY_LEGACY}`, { method: "PUT", headers: cfHeaders, body: form });
    report("legacy_seeded", { status: legacy.status });
    expect(legacy.ok).toBe(true);

    const res = await control("/api/control/cloudflare/deploy", {
      method: "POST",
      body: JSON.stringify({ cfAccessToken: canary.CANARY_API_TOKEN, accountId: canary.CANARY_ACCOUNT_ID, workerName: canary.CANARY_LEGACY, preferR2: false }),
    });
    const body = (await res.json()) as { fault?: string; error?: string };
    report("legacy_deploy", { status: res.status, fault: body.fault, error: body.error });
    expect(res.status).toBe(400);
    expect(body.fault).toBe("user");
    const still = await fetch(`${CF}/scripts/${canary.CANARY_LEGACY}/script-settings`, { headers: cfHeaders });
    report("legacy_still_exists", { status: still.status });
    expect(still.status).toBe(200);
  });

  it.skipIf(!canary.RUN_BASE)("cold isolate: this branch's bundle vs 44428255's, alternating, each on a freshly uploaded script", async () => {
    const sides = [
      { label: "base 44428255", name: canary.CANARY_BASE, read: readBase },
      { label: "branch", name: canary.CANARY_COLD, read: readBranch },
    ];
    for (const side of sides) {
      await upload(side.name, side.read, true);
      await fetch(`${CF}/scripts/${side.name}/subdomain`, {
        method: "POST",
        headers: { ...cfHeaders, "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      for (let i = 0; i < 40; i++) {
        const res = await fetch(`https://${side.name}.${subdomain}.workers.dev/api/v1/health`).catch(() => null);
        if (res?.ok) break;
        await sleep(2_000);
      }
    }
    const results: Record<string, number[]> = { "base 44428255": [], branch: [] };
    for (let round = 0; round < 3; round++) {
      for (const side of round % 2 === 0 ? sides : [...sides].reverse()) {
        await upload(side.name, side.read, false);
        await sleep(5_000);
        const { cold, warmMedian } = await coldThenWarm(`https://${side.name}.${subdomain}.workers.dev`, `${side.label} round ${round}`);
        results[side.label]!.push(cold.ms - warmMedian);
      }
    }
    report("cold_extra_ms", results);
  });
});
