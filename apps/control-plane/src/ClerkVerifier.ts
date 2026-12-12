import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Signature from "effect/crypto/Signature";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as JoseError from "effect/jose/JoseError";
import * as Jwks from "effect/jose/Jwks";
import * as Jwt from "effect/jose/Jwt";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

const MAX_BEARER_TOKEN_BYTES = 8 * 1024;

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

/**
 * Verifies the Clerk session JWT on control-plane requests. Built once per isolate: the key set is fetched on first
 * use, kept for an hour, and refetched at most every 30 s when a token names an unknown `kid` (`Jwks.makeRemote`).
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
    const scope = yield* Effect.scope;
    const keySets = yield* Cache.makeWith(
      (url: string) =>
        Jwks.makeRemote({ url, timeToLive: Duration.hours(1) }).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.provideService(Scope.Scope, scope),
        ),
      { capacity: 2, timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero) },
    );

    const verify = Effect.fn("ClerkVerifier.verify")(function* (request: Request, jwksUrl: string, issuer: string) {
      const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "");
      const token = match?.[1]?.trim();
      if (!token) return yield* new ClerkDenied({ reason: "missing_clerk_token", status: 401 });
      if (token.length > MAX_BEARER_TOKEN_BYTES) return yield* new ClerkDenied({ reason: "invalid_clerk_token", status: 401 });
      const keySet = yield* Cache.get(keySets, jwksUrl).pipe(
        Effect.mapError(() => new ClerkDenied({ reason: "clerk_jwks_unavailable", status: 503 })),
      );
      const verified = yield* Jwt.verifyWithKeySet(ClerkClaims, token, {
        algorithms: ["RS256"],
        issuer,
        requiredClaims: ["exp", "sub"],
      }).pipe(
        Effect.provideService(Jwks.Jwks, keySet),
        Effect.provideService(Signature.Signature, signature),
        Effect.mapError((error) =>
          JoseError.isJoseError(error) && error.reason._tag === "KeySetUnavailable"
            ? new ClerkDenied({ reason: "clerk_jwks_unavailable", status: 503 })
            : new ClerkDenied({ reason: "invalid_clerk_token", status: 401 }),
        ),
      );
      const userId = verified.registeredClaims.sub;
      if (!userId) return yield* new ClerkDenied({ reason: "missing_subject", status: 401 });
      return { userId, email: verified.claims.email ?? null } satisfies ClerkUser;
    });

    return ClerkVerifier.of({ verify });
  }),
);
