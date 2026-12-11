import type { Env } from "../env.js";
import { sha256Hex } from "../lib/crypto.js";

export const DEFAULT_LOCAL_OWNER = "owner@local";

export function resolveRequestOwner(request: Request, env: Env): string {
  if (env.DEV_ALLOW_ANON === "1") {
    return request.headers.get("x-kiko-owner")?.trim() || DEFAULT_LOCAL_OWNER;
  }
  return env.EMAIL_OWNER?.trim() || DEFAULT_LOCAL_OWNER;
}

/** The deployed access key. */
export const configuredAccessKey = (env: Env): string | undefined => env.KIKO_ACCESS_KEY?.trim() || undefined;

export function accessKeyDigest(key: string): Promise<string> {
  return sha256Hex(`kiko-access:${key}`);
}

export function bearerToken(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match?.[1]?.trim() || null;
}

export const isWebSocketUpgrade = (request: Request): boolean =>
  request.headers.get("upgrade")?.trim().toLowerCase() === "websocket";
