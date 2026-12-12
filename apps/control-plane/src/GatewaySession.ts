import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** The cookie that lets app.kiko.works' `/api` gateway act for the signed-in user without Clerk on every request. */
export const COOKIE = "__Host-kiko_gw";
const TIME_TO_LIVE_S = 7 * 24 * 60 * 60;

const Claims = Schema.Struct({ sub: Schema.NonEmptyString, exp: Schema.Number });
const decodeClaims = Schema.decodeUnknownOption(Schema.fromJsonString(Claims));
const encodeClaims = Schema.encodeEffect(Schema.fromJsonString(Claims));

const hmacKey = (masterKey: string) =>
  Effect.promise(async () => {
    const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`kiko-gw-session:${masterKey}`));
    return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  });

/** `Set-Cookie` for a session of `clerkUserId`, refreshed on every backend sync, which every boot runs. */
export const issue = Effect.fn("GatewaySession.issue")(function* (clerkUserId: string, masterKey: string) {
  const exp = Math.floor((yield* Clock.currentTimeMillis) / 1000) + TIME_TO_LIVE_S;
  const payload = Base64Url.encode(yield* Effect.orDie(encodeClaims({ sub: clerkUserId, exp })));
  const key = yield* hmacKey(masterKey);
  const signature = yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return `${COOKIE}=${payload}.${Base64Url.encode(new Uint8Array(signature))}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${TIME_TO_LIVE_S}`;
});

/** `Set-Cookie` that ends the session, on sign-out and disconnect. */
export const cleared = `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`;

/** The Clerk user a request's gateway cookie names, if it carries one this deployment signed that has not expired. */
export const read = Effect.fn("GatewaySession.read")(function* (headers: Headers, masterKey: string) {
  const value = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(headers.get("cookie") ?? "")?.[1];
  const [payload, signature, ...rest] = value?.split(".") ?? [];
  if (!payload || !signature || rest.length > 0) return Option.none<string>();
  const signatureBytes = Base64Url.decode(signature);
  if (Result.isFailure(signatureBytes)) return Option.none<string>();
  const key = yield* hmacKey(masterKey);
  const valid = yield* Effect.promise(() =>
    crypto.subtle.verify("HMAC", key, Uint8Array.from(signatureBytes.success), new TextEncoder().encode(payload)),
  );
  if (!valid) return Option.none<string>();
  const json = Base64Url.decodeString(payload);
  const claims = Result.isSuccess(json) ? decodeClaims(json.success) : Option.none();
  const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
  return Option.flatMap(claims, (held) => (held.exp > now ? Option.some(held.sub) : Option.none()));
});
