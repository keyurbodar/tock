import type { Credential } from "@earendil-works/pi-ai";

/** Vault secret names for provider credentials: `llm:<providerId>`. */
export const CREDENTIAL_PREFIX = "llm:";
const JSON_CRED_PREFIX = "pi_cred_v1:";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function decodeVaultCredential(raw: string): Credential | undefined {
  if (raw.startsWith(JSON_CRED_PREFIX)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.slice(JSON_CRED_PREFIX.length));
    } catch {
      return undefined;
    }
    if (!isRecord(parsed)) return undefined;
    if (parsed.type === "api_key") {
      const hasKey = typeof parsed.key === "string" && parsed.key.length > 0;
      const env = parsed.env;
      const hasEnv =
        isRecord(env) &&
        Object.keys(env).length > 0 &&
        Object.values(env).every((value) => typeof value === "string");
      return hasKey || hasEnv ? (parsed as unknown as Credential) : undefined;
    }
    if (parsed.type === "oauth") {
      const valid =
        typeof parsed.refresh === "string" &&
        parsed.refresh.length > 0 &&
        typeof parsed.access === "string" &&
        parsed.access.length > 0 &&
        typeof parsed.expires === "number" &&
        Number.isFinite(parsed.expires);
      return valid ? (parsed as unknown as Credential) : undefined;
    }
    return undefined;
  }
  if (!raw) return undefined;
  return { type: "api_key", key: raw };
}

export function encodeVaultCredential(cred: Credential): string {
  if (cred.type === "api_key" && !cred.env && typeof cred.key === "string") {
    return cred.key;
  }
  return `${JSON_CRED_PREFIX}${JSON.stringify(cred)}`;
}
