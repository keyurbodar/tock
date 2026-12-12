import * as Base64Url from "effect/encoding/Base64Url"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"

/** The wire protocol this backend speaks (contract C1). A client refuses a backend whose health reports less. */
export const KIKO_PROTOCOL = 4

/** HTTP header a client sends with its protocol; a backend answers a different value with 426 (contract C3). */
export const KIKO_PROTOCOL_HEADER = "x-kiko-protocol"

/** WebSocket subprotocol the backend selects on a successful upgrade (contract C2). */
export const KIKO_WS_PROTOCOL = "kiko.v4"

const WS_AUTH_PREFIX = "kiko.auth."

/** The subprotocols a client offers: `new WebSocket(url, kikoWsProtocols(accessKey))` (contract C2). */
export const kikoWsProtocols = (accessKey: string): readonly [string, string] => [
  KIKO_WS_PROTOCOL,
  WS_AUTH_PREFIX + Base64Url.encode(accessKey),
]

/** The offered `Sec-WebSocket-Protocol` values, split and trimmed. */
export const offeredWsProtocols = (header: string | null): readonly string[] =>
  (header ?? "").split(",").map((value) => value.trim()).filter(Boolean)

/** The access key carried by a `kiko.auth.*` subprotocol, if one was offered and decodes. */
export const wsAuthKey = (offered: readonly string[]): string | null => {
  const token = offered.find((value) => value.startsWith(WS_AUTH_PREFIX))
  if (!token) return null
  const decoded = Base64Url.decodeString(token.slice(WS_AUTH_PREFIX.length))
  return Result.isSuccess(decoded) && decoded.success.trim() ? decoded.success.trim() : null
}

/** `GET /api/v1/health` (contract C1). */
export const BackendHealth = Schema.Struct({
  ok: Schema.Literal(true),
  version: Schema.String,
  protocol: Schema.Number,
  capabilities: Schema.Struct({
    r2: Schema.Boolean,
    maxFileBytes: Schema.Number,
    email: Schema.Boolean,
    headless: Schema.Boolean,
  }),
})
export type BackendHealth = typeof BackendHealth.Type

/** Typed failures every backend HTTP route can answer with (contract C3). */
export const BackendFailure = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.Literal("unauthorized"), reason: Schema.optionalKey(Schema.String) }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.Literal("protocol_mismatch"), protocol: Schema.Number }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.Literal("starting") }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.Literal("internal_error") }),
])
export type BackendFailure = typeof BackendFailure.Type
