import type { Credential } from "@earendil-works/pi-ai";
import * as Schema from "effect/Schema";
import { decodeJsonOr } from "../platform/Json.js";

/** Vault secret names for provider credentials: `llm:<providerId>`. */
export const CREDENTIAL_PREFIX = "llm:";
const JSON_CRED_PREFIX = "pi_cred_v1:";

/** The stored credential shapes pi-ai accepts: an API key (or env map), or OAuth tokens. */
const StoredCredential = Schema.Union([
  Schema.Struct({ type: Schema.Literal("api_key"), key: Schema.NonEmptyString }),
  Schema.Struct({
    type: Schema.Literal("api_key"),
    env: Schema.Record(Schema.String, Schema.String).check(
      Schema.makeFilter((env) => Object.keys(env).length > 0),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("oauth"),
    refresh: Schema.NonEmptyString,
    access: Schema.NonEmptyString,
    expires: Schema.Finite,
  }),
]);
const isStoredCredential = Schema.is(StoredCredential);
const decodeJsonCredential = decodeJsonOr(Schema.Unknown, undefined);

/** A vault value as a pi-ai credential: a bare key, or a prefixed JSON credential kept whole (extra fields included). */
export function decodeVaultCredential(raw: string): Credential | undefined {
  if (!raw.startsWith(JSON_CRED_PREFIX)) return raw ? { type: "api_key", key: raw } : undefined;
  const parsed = decodeJsonCredential(raw.slice(JSON_CRED_PREFIX.length));
  return isStoredCredential(parsed) ? (parsed as Credential) : undefined;
}

export function encodeVaultCredential(cred: Credential): string {
  if (cred.type === "api_key" && !cred.env && typeof cred.key === "string") {
    return cred.key;
  }
  return `${JSON_CRED_PREFIX}${JSON.stringify(cred)}`;
}
