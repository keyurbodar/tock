import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import * as JoseError from "effect/jose/JoseError";
import * as Jwks from "effect/jose/Jwks";
import * as Jwt from "effect/jose/Jwt";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const JWKS_TTL_MS = 10 * 60_000;
const JWKS_COOLDOWN_MS = 30_000;
const JWKS_TIMEOUT_MS = 5_000;

const ClerkClaims = Schema.Struct({
  email: Schema.optionalKey(Schema.String),
  azp: Schema.optionalKey(Schema.String),
});

const decodeKeySet = Schema.decodeUnknownResult(Jwks.KeySet);
const cryptoLayer = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

interface CachedJwks {
  readonly url: string;
  readonly keySet: Jwks.KeySet;
  readonly fetchedAt: number;
  readonly expiresAt: number;
}

let cached: CachedJwks | null = null;
let lastFailure: { readonly url: string; readonly at: number } | null = null;

async function fetchJwks(jwksUrl: string): Promise<Jwks.KeySet | null> {
  const now = Date.now();
  if (lastFailure && lastFailure.url === jwksUrl && now - lastFailure.at < JWKS_COOLDOWN_MS) {
    return null;
  }
  try {
    const res = await fetch(jwksUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(JWKS_TIMEOUT_MS),
    });
    if (!res.ok) {
      lastFailure = { url: jwksUrl, at: Date.now() };
      return null;
    }
    const raw = (await res.json()) as unknown;
    const decoded = decodeKeySet(raw);
    if (Result.isFailure(decoded)) {
      lastFailure = { url: jwksUrl, at: Date.now() };
      return null;
    }
    const fetchedAt = Date.now();
    cached = { url: jwksUrl, keySet: decoded.success, fetchedAt, expiresAt: fetchedAt + JWKS_TTL_MS };
    lastFailure = null;
    return decoded.success;
  } catch {
    lastFailure = { url: jwksUrl, at: Date.now() };
    return null;
  }
}

async function getJwks(jwksUrl: string, forceRefresh = false): Promise<Jwks.KeySet | null> {
  const now = Date.now();
  if (cached && cached.url === jwksUrl) {
    if (!forceRefresh && cached.expiresAt > now) return cached.keySet;
    if (forceRefresh && now - cached.fetchedAt < JWKS_COOLDOWN_MS) return null;
  }
  return fetchJwks(jwksUrl);
}

export type ClerkAuthResult =
  | { readonly ok: true; readonly userId: string; readonly email: string | null }
  | { readonly ok: false; readonly reason: string; readonly status: 401 | 503 };

/** Verify a Clerk Bearer JWT using native Effect 4.2 JWKS/JWT (zero external Clerk SDK needed on edge). */
export async function verifyClerkRequest(
  request: Request,
  jwksUrl: string,
  issuer: string,
): Promise<ClerkAuthResult> {
  const auth = request.headers.get("authorization");
  const match = auth ? /^Bearer\s+(.+)$/i.exec(auth.trim()) : null;
  const token = match?.[1]?.trim();
  if (!token) return { ok: false, reason: "missing_clerk_token", status: 401 };

  const keySet = await getJwks(jwksUrl);
  if (!keySet) return { ok: false, reason: "clerk_jwks_unavailable", status: 503 };

  const verify = (ks: Jwks.KeySet) => {
    const layer = Layer.mergeAll(Jwks.layerLocal(ks), cryptoLayer);
    return Effect.runPromise(
      Effect.result(
        Jwt.verifyWithKeySet(ClerkClaims, token, {
          algorithms: ["RS256"],
          issuer,
        }).pipe(Effect.provide(layer)),
      ),
    );
  };

  let outcome = await verify(keySet);
  if (
    Result.isFailure(outcome) &&
    JoseError.isJoseError(outcome.failure) &&
    outcome.failure.reason._tag === "KeyNotFound"
  ) {
    const refreshed = await getJwks(jwksUrl, true);
    if (refreshed) outcome = await verify(refreshed);
  }

  if (Result.isFailure(outcome)) {
    return { ok: false, reason: "invalid_clerk_token", status: 401 };
  }

  const sub = outcome.success.registeredClaims.sub;
  if (!sub) return { ok: false, reason: "missing_subject", status: 401 };

  return {
    ok: true,
    userId: sub,
    email: outcome.success.claims.email ?? null,
  };
}
