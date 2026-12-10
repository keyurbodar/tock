import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import * as Cookies from "effect/http/Cookies";
import * as JoseError from "effect/jose/JoseError";
import * as Jwks from "effect/jose/Jwks";
import * as Jwt from "effect/jose/Jwt";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { Env } from "../env.js";
import { constantTimeEqual, sha256Hex } from "../lib/crypto.js";
import { withTimeoutOption } from "../lib/effect.js";
import { readCapped } from "../lib/http.js";

const JWKS_TTL_MS = 10 * 60_000;
const JWKS_COOLDOWN_MS = 30_000;
const JWKS_TIMEOUT_MS = 5_000;
const JWKS_MAX_BYTES = 128 * 1024;
const JWKS_MAX_KEYS = 64;

const AccessClaims = Schema.Struct({
  email: Schema.optionalKey(Schema.String),
});

const decodeKeySet = Schema.decodeUnknownResult(Jwks.KeySet);
const accessCryptoLayer = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

/** Pure data-only JWKS cache (never stores Promises/Deferreds/I/O across Cloudflare Worker requests). */
interface CachedKeySet {
  readonly domain: string;
  readonly keySet: Jwks.KeySet;
  readonly fetchedAt: number;
  readonly expiresAt: number;
}

let cachedKeySet: CachedKeySet | null = null;
let lastFailedRefresh: { readonly domain: string; readonly at: number } | null = null;

async function fetchAccessKeySet(teamDomain: string): Promise<Jwks.KeySet | null> {
  let url: URL;
  try {
    url = new URL(`https://${teamDomain}/cdn-cgi/access/certs`);
    if (url.protocol !== "https:" || url.hostname !== teamDomain) return null;
  } catch {
    return null;
  }

  const now = Date.now();
  if (lastFailedRefresh && lastFailedRefresh.domain === teamDomain && now - lastFailedRefresh.at < JWKS_COOLDOWN_MS) {
    return null;
  }

  try {
    const res = await withTimeoutOption(JWKS_TIMEOUT_MS, (signal) =>
      fetch(url.toString(), { redirect: "manual", signal }),
    );
    if (!res || res.status !== 200 || !res.body) {
      lastFailedRefresh = { domain: teamDomain, at: Date.now() };
      return null;
    }
    const capped = await readCapped(res.body, JWKS_MAX_BYTES);
    if (!capped) {
      lastFailedRefresh = { domain: teamDomain, at: Date.now() };
      return null;
    }
    const raw = JSON.parse(new TextDecoder().decode(capped)) as { keys?: unknown };
    if (!raw || !Array.isArray(raw.keys) || raw.keys.length > JWKS_MAX_KEYS) {
      lastFailedRefresh = { domain: teamDomain, at: Date.now() };
      return null;
    }
    const decoded = decodeKeySet(raw);
    if (Result.isFailure(decoded)) {
      lastFailedRefresh = { domain: teamDomain, at: Date.now() };
      return null;
    }
    const fetchedAt = Date.now();
    cachedKeySet = {
      domain: teamDomain,
      keySet: decoded.success,
      fetchedAt,
      expiresAt: fetchedAt + JWKS_TTL_MS,
    };
    lastFailedRefresh = null;
    return decoded.success;
  } catch {
    lastFailedRefresh = { domain: teamDomain, at: Date.now() };
    return null;
  }
}

async function getAccessKeySet(teamDomain: string, forceRefresh = false): Promise<Jwks.KeySet | null> {
  const now = Date.now();
  if (cachedKeySet && cachedKeySet.domain === teamDomain) {
    if (!forceRefresh && cachedKeySet.expiresAt > now) {
      return cachedKeySet.keySet;
    }
    if (forceRefresh && now - cachedKeySet.fetchedAt < JWKS_COOLDOWN_MS) {
      return null;
    }
  }
  return fetchAccessKeySet(teamDomain);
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

async function verifyWithLocalKeySet(token: string, aud: string, keySet: Jwks.KeySet) {
  const layer = Layer.mergeAll(Jwks.layerLocal(keySet), accessCryptoLayer);
  return Effect.runPromise(
    Effect.result(
      Jwt.verifyWithKeySet(AccessClaims, token, {
        algorithms: ["RS256"],
        audience: aud,
      }).pipe(Effect.provide(layer)),
    ),
  );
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
    return request.headers.get("x-kiko-owner")?.trim() || DEFAULT_LOCAL_OWNER;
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

  const accessKey = env.KIKO_ACCESS_KEY?.trim() || env.TOCK_ACCESS_KEY?.trim();
  if (accessKey) {
    const expectedDigest = await accessKeyDigest(accessKey);
    // 1. Cookie auth (same-origin)
    const presented = presentedKeyDigest(request);
    if (
      presented &&
      (constantTimeEqual(presented, expectedDigest) ||
        constantTimeEqual(presented, await legacyAccessKeyDigest(accessKey)))
    ) {
      return { ok: true, owner: env.EMAIL_OWNER?.trim() || DEFAULT_LOCAL_OWNER };
    }
    // 2. Bearer token auth (cross-origin HTTP from app.kiko.works)
    const bearer = extractBearerToken(request);
    if (bearer && constantTimeEqual(await accessKeyDigest(bearer), expectedDigest)) {
      return { ok: true, owner: env.EMAIL_OWNER?.trim() || DEFAULT_LOCAL_OWNER };
    }
    // 3. Short-lived signed WS ticket (?ticket=...) for cross-origin WebSocket upgrades.
    // Strictly scoped to a WebSocket upgrade on /ws: never accept it on REST
    // endpoints (including POST /api/auth/ws-ticket, which would allow
    // indefinite ticket renewal/replay from a single leaked ticket).
    const requestUrl = new URL(request.url);
    const isWsUpgrade =
      requestUrl.pathname === "/ws" &&
      request.headers.get("upgrade")?.trim().toLowerCase() === "websocket";
    if (isWsUpgrade) {
      const ticket = requestUrl.searchParams.get("ticket");
      if (ticket) {
        const verifiedOwner = await verifyWsTicket(ticket, accessKey);
        if (verifiedOwner) {
          return { ok: true, owner: verifiedOwner };
        }
      }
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

  const keySet = await getAccessKeySet(teamDomain);
  if (!keySet) {
    return { ok: false, reason: "access_certs_unavailable" };
  }

  let outcome = await verifyWithLocalKeySet(token, aud, keySet);
  if (
    Result.isFailure(outcome) &&
    JoseError.isJoseError(outcome.failure) &&
    outcome.failure.reason._tag === "KeyNotFound"
  ) {
    const refreshed = await getAccessKeySet(teamDomain, true);
    if (refreshed) {
      outcome = await verifyWithLocalKeySet(token, aud, refreshed);
    }
  }

  if (Result.isFailure(outcome)) {
    return { ok: false, reason: classifyJwtError(outcome.failure) };
  }

  const owner = outcome.success.claims.email || outcome.success.registeredClaims.sub;
  if (!owner) {
    return { ok: false, reason: "missing_identity" };
  }
  return { ok: true, owner };
}

const ACCESS_COOKIE = "kiko_key";
/** Pre-rename cookie name: still accepted so existing sign-ins keep working. */
const LEGACY_ACCESS_COOKIE = "tock_key";

export async function accessKeyDigest(key: string): Promise<string> {
  return sha256Hex(`kiko-access:${key}`);
}

/** Pre-rename digest domain: accepted on read so cookies minted before the rename still validate. */
const legacyAccessKeyDigest = (key: string): Promise<string> => sha256Hex(`tock-access:${key}`);

function presentedKeyDigest(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  const parsed = Cookies.parseHeader(header);
  return parsed[ACCESS_COOKIE] ?? parsed[LEGACY_ACCESS_COOKIE] ?? null;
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

/** Legacy pre-rename cookie, so login/logout can expire it alongside `kiko_key`. */
export function legacyAccessCookie(digest: string, maxAgeSeconds: number): string {
  return Cookies.serializeCookie(
    Cookies.makeCookieUnsafe(LEGACY_ACCESS_COOKIE, digest, {
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: `${maxAgeSeconds} seconds`,
    }),
  );
}

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match?.[1]?.trim() || null;
}

const WS_TICKET_TTL_MS = 60_000;

async function hmacWsTicket(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`kiko-ws-ticket:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Mint a 60s signed WebSocket ticket so cross-origin browsers can open wss:// without cookies. */
export async function mintWsTicket(
  accessKey: string,
  owner: string,
  now = Date.now(),
): Promise<{ readonly ticket: string; readonly expiresAt: number }> {
  const expiresAt = now + WS_TICKET_TTL_MS;
  const encodedOwner = btoa(owner).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const payload = `${expiresAt}.${encodedOwner}`;
  const sig = await hmacWsTicket(payload, accessKey);
  return { ticket: `${payload}.${sig}`, expiresAt };
}

export async function verifyWsTicket(
  ticket: string,
  accessKey: string,
  now = Date.now(),
): Promise<string | null> {
  const parts = ticket.split(".");
  if (parts.length !== 3) return null;
  const [expStr, encodedOwner, sig] = parts as [string, string, string];
  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt) || expiresAt < now) return null;
  const expected = await hmacWsTicket(`${expStr}.${encodedOwner}`, accessKey);
  if (!constantTimeEqual(sig, expected)) return null;
  try {
    const padded = encodedOwner.replace(/-/g, "+").replace(/_/g, "/");
    const owner = atob(padded);
    return owner.trim() || null;
  } catch {
    return null;
  }
}
