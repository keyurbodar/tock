import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { authenticateRequest } from "../src/security/runtime.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const AUD = "kiko-access-aud";
const encoder = new TextEncoder();
const realFetch = globalThis.fetch;
let domains = 0;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encodeJson = (value: object): string => base64Url(encoder.encode(JSON.stringify(value)));

const rsaKey = () =>
  crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  ) as Promise<CryptoKeyPair>;

async function signJwt(privateKey: CryptoKey, claims: object, header: object = { alg: "RS256", kid: "k1", typ: "JWT" }) {
  const input = `${encodeJson(header)}.${encodeJson(claims)}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, encoder.encode(input));
  return `${input}.${base64Url(new Uint8Array(signature))}`;
}

const now = () => Math.floor(Date.now() / 1000);
const claims = (extra: object = {}) => ({ aud: AUD, iat: now(), exp: now() + 600, ...extra });

/** A Cloudflare Access team: its certs endpoint serves `keys` (or `status`), and every request to it is counted. */
async function accessTeam(options: { status?: number } = {}) {
  const team = `team-${++domains}-${crypto.randomUUID()}.cloudflareaccess.com`;
  const pair = await rsaKey();
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const certsUrl = `https://${team}/cdn-cgi/access/certs`;
  const fetched: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new Request(input, init).url;
    if (url !== certsUrl) return realFetch(input, init);
    fetched.push(url);
    const response = options.status
      ? new Response("down", { status: options.status })
      : Response.json({ keys: [jwk] });
    Object.defineProperty(response, "url", { value: url });
    return response;
  }) as typeof fetch;
  const lockedEnv = {
    ...(env as unknown as Env),
    DEV_ALLOW_ANON: "0",
    KIKO_ACCESS_KEY: "",
    ACCESS_TEAM_DOMAIN: team,
    ACCESS_AUD: AUD,
  } as Env;
  return { pair, lockedEnv, fetched };
}

const withAssertion = (token: string) =>
  new Request("https://kiko.local/api/v1/status", { headers: { "cf-access-jwt-assertion": token } });

describe("Cloudflare Access JWT authentication", () => {
  it("authenticates the email in a valid Access JWT, fetching the team's certs", async () => {
    const { pair, lockedEnv, fetched } = await accessTeam();
    const token = await signJwt(pair.privateKey, claims({ email: "jwt-owner@test", sub: "user-1" }));
    expect(await authenticateRequest(withAssertion(token), lockedEnv)).toEqual({ ok: true, owner: "jwt-owner@test" });
    expect(fetched).toHaveLength(1);
  });

  it("falls back to the subject when the token carries no email", async () => {
    const { pair, lockedEnv } = await accessTeam();
    const token = await signJwt(pair.privateKey, claims({ sub: "service-token-7" }));
    expect(await authenticateRequest(withAssertion(token), lockedEnv)).toEqual({ ok: true, owner: "service-token-7" });
  });

  it("accepts the token from the access_token query parameter", async () => {
    const { pair, lockedEnv } = await accessTeam();
    const token = await signJwt(pair.privateKey, claims({ email: "query-owner@test" }));
    const request = new Request(`https://kiko.local/ws?access_token=${token}`);
    expect(await authenticateRequest(request, lockedEnv)).toEqual({ ok: true, owner: "query-owner@test" });
  });

  it("falls through to the Access JWT when an access key is also configured but not presented", async () => {
    const { pair, lockedEnv } = await accessTeam();
    const token = await signJwt(pair.privateKey, claims({ email: "both@test" }));
    const keyed = { ...lockedEnv, KIKO_ACCESS_KEY: "deployed-key" } as Env;
    expect(await authenticateRequest(withAssertion(token), keyed)).toEqual({ ok: true, owner: "both@test" });
  });

  it("refuses each kind of bad token with its stable reason", async () => {
    const { pair, lockedEnv } = await accessTeam();
    const other = await rsaKey();
    const cases: ReadonlyArray<readonly [string, Promise<string> | string]> = [
      ["missing_identity", signJwt(pair.privateKey, claims())],
      ["jwt_expired", signJwt(pair.privateKey, claims({ email: "late@test", iat: now() - 7200, exp: now() - 3600 }))],
      ["invalid_audience", signJwt(pair.privateKey, claims({ email: "aud@test", aud: "someone-else" }))],
      ["invalid_signature", signJwt(other.privateKey, claims({ email: "forged@test" }))],
      ["unknown_kid", signJwt(pair.privateKey, claims({ email: "kid@test" }), { alg: "RS256", kid: "rotated", typ: "JWT" })],
      ["unsupported_jwt_alg", `${encodeJson({ alg: "HS256", kid: "k1", typ: "JWT" })}.${encodeJson(claims({ email: "hs@test" }))}.c2ln`],
      ["malformed_jwt", "not-a-jwt"],
      ["invalid_jwt_claims", signJwt(pair.privateKey, claims({ email: 42 }))],
    ];
    for (const [reason, token] of cases) {
      expect(await authenticateRequest(withAssertion(await token), lockedEnv), reason).toEqual({ ok: false, reason });
    }
  });

  it("refuses a request without a token before fetching any certs", async () => {
    const { lockedEnv, fetched } = await accessTeam();
    const result = await authenticateRequest(new Request("https://kiko.local/api/v1/status"), lockedEnv);
    expect(result).toEqual({ ok: false, reason: "missing_access_jwt" });
    expect(fetched).toEqual([]);
  });

  it("refuses with access_certs_unavailable when the team's certs endpoint is down", async () => {
    const { pair, lockedEnv, fetched } = await accessTeam({ status: 503 });
    const token = await signJwt(pair.privateKey, claims({ email: "down@test" }));
    expect(await authenticateRequest(withAssertion(token), lockedEnv)).toEqual({
      ok: false,
      reason: "access_certs_unavailable",
    });
    expect(fetched).toHaveLength(1);
  });
});
