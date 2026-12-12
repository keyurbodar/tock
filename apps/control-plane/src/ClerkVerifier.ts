import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Signature from "effect/crypto/Signature";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Jwks from "effect/jose/Jwks";
import * as Jwt from "effect/jose/Jwt";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

const MAX_BEARER_TOKEN_BYTES = 8 * 1024;
const KEYS_TIME_TO_LIVE = Duration.toMillis(Duration.hours(1));
const REFETCH_COOLDOWN = Duration.toMillis(Duration.seconds(30));
const FETCH_TIMEOUT = Duration.seconds(5);

export interface ClerkUser {
  readonly userId: string;
  readonly email: string | null;
}

/** A refused control-plane request: 401 for a bad or missing token, 503 when Clerk's keys are unreachable. */
export class ClerkDenied extends Schema.TaggedError<ClerkDenied, { readonly brand: unique symbol }>()("ClerkDenied", {
  reason: Schema.String,
  status: Schema.Literals([401, 503]),
}) {}

const ClerkClaims = Schema.Struct({ email: Schema.optionalKey(Schema.String) });

const keysUnavailable = () => new ClerkDenied({ reason: "clerk_jwks_unavailable", status: 503 });
const invalidToken = () => new ClerkDenied({ reason: "invalid_clerk_token", status: 401 });

interface FetchedKeys {
  readonly jwks: Jwks.Jwks["Service"];
  readonly fetchedAt: number;
}

/**
 * Verifies the Clerk session JWT on control-plane requests. Fetched key sets are kept per isolate for an hour, and
 * refetched at most every 30 s when a token names an unknown `kid`. After a failed fetch, requests are refused with a
 * 503 for 30 s instead of each waiting on Clerk again.
 *
 * Only fetched keys are shared between requests, never a fetch in flight: Workers cancels a request as hung when it
 * waits on I/O that another request started, so a request that finds no fresh keys fetches them itself.
 */
export class ClerkVerifier extends Context.Service<
  ClerkVerifier,
  { readonly verify: (request: Request, jwksUrl: string, issuer: string) => Effect.Effect<ClerkUser, ClerkDenied> }
>()("@kiko/control-plane/ClerkVerifier") {}

export const layer = Layer.effect(
  ClerkVerifier,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    const signature = yield* Signature.Signature;
    const keysByUrl = new Map<string, FetchedKeys>();
    const failedAtByUrl = new Map<string, number>();

    const fetchKeys = Effect.fn("ClerkVerifier.fetchKeys")(function* (jwksUrl: string) {
      const startedAt = yield* Clock.currentTimeMillis;
      const failedAt = failedAtByUrl.get(jwksUrl);
      if (failedAt !== undefined && startedAt - failedAt < REFETCH_COOLDOWN) return yield* keysUnavailable();
      const keySet = yield* http.get(jwksUrl, { headers: { accept: "application/json" } }).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Jwks.KeySet)),
        Effect.timeout(FETCH_TIMEOUT),
        Effect.tapError(() => Effect.sync(() => failedAtByUrl.set(jwksUrl, startedAt))),
        Effect.mapError(keysUnavailable),
      );
      failedAtByUrl.delete(jwksUrl);
      const fetched: FetchedKeys = { jwks: yield* Jwks.makeLocal(keySet), fetchedAt: yield* Clock.currentTimeMillis };
      keysByUrl.set(jwksUrl, fetched);
      return fetched;
    });

    const verifyWith = (keys: FetchedKeys, token: string, issuer: string) =>
      Jwt.verifyWithKeySet(ClerkClaims, token, { algorithms: ["RS256"], issuer, requiredClaims: ["exp", "sub"] }).pipe(
        Effect.provideService(Jwks.Jwks, keys.jwks),
        Effect.provideService(Signature.Signature, signature),
      );

    const verify = Effect.fn("ClerkVerifier.verify")(function* (request: Request, jwksUrl: string, issuer: string) {
      const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "");
      const token = match?.[1]?.trim();
      if (!token) return yield* new ClerkDenied({ reason: "missing_clerk_token", status: 401 });
      if (token.length > MAX_BEARER_TOKEN_BYTES) return yield* new ClerkDenied({ reason: "invalid_clerk_token", status: 401 });
      const now = yield* Clock.currentTimeMillis;
      const cached = keysByUrl.get(jwksUrl);
      const keys = cached && now - cached.fetchedAt < KEYS_TIME_TO_LIVE ? cached : yield* fetchKeys(jwksUrl);
      const verified = yield* verifyWith(keys, token, issuer).pipe(
        Effect.catchTags({
          JoseError: (error) =>
            error.reason._tag === "KeyNotFound" && now - keys.fetchedAt >= REFETCH_COOLDOWN
              ? Effect.flatMap(fetchKeys(jwksUrl), (rotated) => verifyWith(rotated, token, issuer).pipe(Effect.mapError(invalidToken)))
              : Effect.fail(invalidToken()),
          SchemaError: () => Effect.fail(invalidToken()),
        }),
      );
      const userId = verified.registeredClaims.sub;
      if (!userId) return yield* new ClerkDenied({ reason: "missing_subject", status: 401 });
      return { userId, email: verified.claims.email ?? null } satisfies ClerkUser;
    });

    return ClerkVerifier.of({ verify });
  }),
);
