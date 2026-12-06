import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import * as Cookies from "effect/http/Cookies";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as JoseError from "effect/jose/JoseError";
import * as Jwks from "effect/jose/Jwks";
import * as Jwt from "effect/jose/Jwt";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { Env } from "../env.js";
import { constantTimeEqual, sha256Hex } from "../lib/crypto.js";

export { constantTimeEqual };

const AccessClaims = Schema.Struct({
  email: Schema.optionalKey(Schema.String),
});

const accessCryptoLayer = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));
const accessHttpLayer = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })),
);

type AccessRuntime = ManagedRuntime.ManagedRuntime<
  Jwks.Jwks | Signature.Signature,
  JoseError.JoseError
>;

let cachedRuntime: { readonly domain: string; readonly runtime: AccessRuntime } | null = null;

function getAccessRuntime(teamDomain: string): AccessRuntime {
  if (cachedRuntime && cachedRuntime.domain === teamDomain) {
    return cachedRuntime.runtime;
  }
  if (cachedRuntime) {
    void cachedRuntime.runtime.dispose();
  }
  const jwksLayer = Jwks.layerRemote({
    url: `https://${teamDomain}/cdn-cgi/access/certs`,
    timeToLive: "10 minutes",
    cooldown: "30 seconds",
    timeout: "5 seconds",
  }).pipe(Layer.provide(accessHttpLayer));
  const runtime = ManagedRuntime.make(Layer.mergeAll(jwksLayer, accessCryptoLayer));
  cachedRuntime = { domain: teamDomain, runtime };
  return runtime;
}

function classifyJwtError(error: Jwt.JwtError): string {
  if (!JoseError.isJoseError(error)) return "invalid_jwt_claims";
  const reason = error.reason;
  switch (reason._tag) {
    case "InvalidToken":
      return "malformed_jwt";
    case "AlgorithmNotAllowed":
      return "unsupported_jwt_alg";
    case "KeyNotFound":
    case "AmbiguousKey":
      return "unknown_kid";
    case "KeySetUnavailable":
      return "access_certs_unavailable";
    case "SignatureVerificationFailed":
      return "invalid_signature";
    case "ClaimValidationFailed":
      if (reason.claim === "exp") return "jwt_expired";
      if (reason.claim === "aud") return "invalid_audience";
      return "invalid_jwt_claims";
    default:
      return "invalid_jwt";
  }
}

export interface AuthResult {
  ok: true;
  owner: string;
}

export interface AuthFailure {
  ok: false;
  reason: string;
}

export const DEFAULT_LOCAL_OWNER = "owner@local";

export function resolveRequestOwner(request: Request, env: Env): string {
  if (env.DEV_ALLOW_ANON === "1") {
    return request.headers.get("x-tock-owner")?.trim() || DEFAULT_LOCAL_OWNER;
  }
  return env.EMAIL_OWNER?.trim() || DEFAULT_LOCAL_OWNER;
}

export async function authenticateRequest(
  request: Request,
  env: Env,
): Promise<AuthResult | AuthFailure> {
  if (env.DEV_ALLOW_ANON === "1") {
    return { ok: true, owner: resolveRequestOwner(request, env) };
  }

  const accessKey = env.TOCK_ACCESS_KEY?.trim();
  if (accessKey) {
    const presented = presentedKeyDigest(request);
    if (presented && constantTimeEqual(presented, await accessKeyDigest(accessKey))) {
      return { ok: true, owner: env.EMAIL_OWNER?.trim() || DEFAULT_LOCAL_OWNER };
    }
    if (!env.ACCESS_TEAM_DOMAIN) return { ok: false, reason: "invalid_access_key" };
  }

  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim();
  const aud = env.ACCESS_AUD?.trim();
  if (!teamDomain || !aud) {
    return { ok: false, reason: "access_not_configured" };
  }

  const token =
    request.headers.get("cf-access-jwt-assertion") ??
    new URL(request.url).searchParams.get("access_token");
  if (!token) {
    return { ok: false, reason: "missing_access_jwt" };
  }

  const runtime = getAccessRuntime(teamDomain);
  const outcome = await runtime.runPromise(
    Effect.result(
      Jwt.verifyWithKeySet(AccessClaims, token, {
        algorithms: ["RS256"],
        audience: aud,
      }),
    ),
  );
  if (Result.isFailure(outcome)) {
    return { ok: false, reason: classifyJwtError(outcome.failure) };
  }

  const owner = outcome.success.claims.email || outcome.success.registeredClaims.sub;
  if (!owner) {
    return { ok: false, reason: "missing_identity" };
  }
  return { ok: true, owner };
}

export const ACCESS_COOKIE = "tock_key";

export async function accessKeyDigest(key: string): Promise<string> {
  return sha256Hex(`tock-access:${key}`);
}

function presentedKeyDigest(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  const parsed = Cookies.parseHeader(header);
  return parsed[ACCESS_COOKIE] ?? null;
}

export function accessCookie(digest: string, maxAgeSeconds: number): string {
  return Cookies.serializeCookie(
    Cookies.makeCookieUnsafe(ACCESS_COOKIE, digest, {
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: `${maxAgeSeconds} seconds`,
    }),
  );
}
