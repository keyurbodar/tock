import type { Env } from "../env.js";
import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  constantTimeEqual,
  hexToBytes,
  sha256Hex,
  toBytes,
} from "../lib/crypto.js";

export type SignatureEncoding = "hex" | "base64";

export interface WebhookSignatureConfig {
  readonly secret: string;
  readonly header?: string;
  readonly prefix?: string;
  readonly encoding?: SignatureEncoding;
  readonly allowBearer?: boolean;
}

export type WebhookAuthResult =
  | { readonly ok: true; readonly method: "hmac" | "bearer" }
  | { readonly ok: false; readonly reason: string };

export type EdgeWebhookVerifyResult =
  | { readonly ok: true; readonly verifiedAtEdge: boolean; readonly method?: "hmac" | "bearer" }
  | { readonly ok: false; readonly status: 401 | 500; readonly error: string };

const DELIVERY_ID_HEADERS = [
  "x-github-delivery",
  "webhook-id",
  "x-stripe-event-id",
  "x-linear-delivery",
  "x-delivery-id",
  "x-request-id",
  "idempotency-key",
] as const;

const utf8Decoder = new TextDecoder();

function tryBase64ToBytes(raw: string): Uint8Array<ArrayBuffer> | null {
  if (!raw.trim()) return null;
  try {
    return base64ToBytes(raw);
  } catch {
    return null;
  }
}

function decodeStandardWebhookSecret(secret: string): Uint8Array<ArrayBuffer> | null {
  if (secret.startsWith("whsec_")) {
    return tryBase64ToBytes(secret.slice("whsec_".length));
  }
  return toBytes(secret);
}

async function importHmacKey(secret: string | Uint8Array, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    toBytes(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

function decodeSignature(
  signature: string,
  opts?: { prefix?: string; encoding?: SignatureEncoding },
): Uint8Array<ArrayBuffer> | null {
  if (!signature) return null;
  const prefix = opts?.prefix ?? "";
  let rawSig = signature.trim();
  if (prefix) {
    if (!rawSig.startsWith(prefix)) return null;
    rawSig = rawSig.slice(prefix.length);
  }
  const encoding = opts?.encoding ?? "hex";
  const sigBytes = encoding === "base64" ? tryBase64ToBytes(rawSig) : hexToBytes(rawSig);
  return sigBytes && sigBytes.byteLength > 0 ? sigBytes : null;
}

async function verifyHmacWithKey(
  key: CryptoKey,
  dataBytes: Uint8Array<ArrayBuffer>,
  signature: string,
  opts?: { prefix?: string; encoding?: SignatureEncoding },
): Promise<boolean> {
  const sigBytes = decodeSignature(signature, opts);
  if (!sigBytes) return false;
  return crypto.subtle.verify("HMAC", key, sigBytes, dataBytes);
}

export async function signHmacSha256(
  secret: string | Uint8Array,
  data: Uint8Array | string,
  encoding: SignatureEncoding = "hex",
): Promise<string> {
  const key = await importHmacKey(secret, "sign");
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, toBytes(data)));
  return encoding === "base64" ? bytesToBase64(sig) : bytesToHex(sig);
}

async function verifyHmacSha256(
  secret: string | Uint8Array,
  data: Uint8Array | string,
  signature: string,
  opts?: { prefix?: string; encoding?: SignatureEncoding },
): Promise<boolean> {
  if ((typeof secret === "string" ? !secret : secret.byteLength === 0) || !signature) return false;
  const sigBytes = decodeSignature(signature, opts);
  if (!sigBytes) return false;
  const key = await importHmacKey(secret, "verify");
  return crypto.subtle.verify("HMAC", key, sigBytes, toBytes(data));
}

export function normalizeHeaders(headers: Headers | Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
  } else {
    for (const [key, value] of Object.entries(headers)) {
      out[key.toLowerCase()] = value;
    }
  }
  return out;
}

export async function extractDeliveryId(
  headers: Headers | Record<string, string>,
  rawBody: Uint8Array | string,
): Promise<string> {
  const normalized = normalizeHeaders(headers);
  for (const name of DELIVERY_ID_HEADERS) {
    const val = normalized[name]?.trim();
    if (val) return val;
  }
  return `sha256:${await sha256Hex(rawBody)}`;
}

async function verifyStripeHeader(
  secret: string,
  rawBody: Uint8Array,
  headerValue: string,
): Promise<boolean> {
  let timestamp = "";
  const signatures: string[] = [];
  for (const part of headerValue.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "t") timestamp = v;
    if (k === "v1" && v) signatures.push(v);
  }
  if (!timestamp || signatures.length === 0) return false;
  const key = await importHmacKey(secret, "verify");
  const payloadBytes = toBytes(`${timestamp}.${utf8Decoder.decode(rawBody)}`);
  for (const sig of signatures) {
    if (await verifyHmacWithKey(key, payloadBytes, sig, { encoding: "hex" })) {
      return true;
    }
  }
  return false;
}

async function verifyStandardWebhookHeader(
  secret: string,
  rawBody: Uint8Array,
  headers: Record<string, string>,
  headerValue: string,
): Promise<boolean> {
  const keyBytes = decodeStandardWebhookSecret(secret);
  if (!keyBytes || keyBytes.byteLength === 0) return false;
  const webhookId = headers["webhook-id"]?.trim();
  const webhookTimestamp = headers["webhook-timestamp"]?.trim();
  const payloadBytes = toBytes(
    webhookId && webhookTimestamp
      ? `${webhookId}.${webhookTimestamp}.${utf8Decoder.decode(rawBody)}`
      : rawBody,
  );
  const key = await importHmacKey(keyBytes, "verify");
  for (const candidate of headerValue.trim().split(/\s+/)) {
    const opts = candidate.startsWith("v1,")
      ? ({ prefix: "v1,", encoding: "base64" } as const)
      : candidate.startsWith("sha256=")
        ? ({ prefix: "sha256=", encoding: "hex" } as const)
        : ({ encoding: "hex" } as const);
    if (await verifyHmacWithKey(key, payloadBytes, candidate, opts)) {
      return true;
    }
  }
  return false;
}

type HeaderVerifier = (
  secret: string,
  rawBody: Uint8Array,
  headers: Record<string, string>,
  headerValue: string,
) => Promise<boolean>;

const verifyPrefixedHmacSignature: HeaderVerifier = (secret, rawBody, _headers, value) =>
  value.startsWith("v1,")
    ? verifyHmacSha256(secret, rawBody, value, { prefix: "v1,", encoding: "base64" })
    : value.startsWith("sha256=")
      ? verifyHmacSha256(secret, rawBody, value, { prefix: "sha256=", encoding: "hex" })
      : verifyHmacSha256(secret, rawBody, value, { encoding: "hex" });

const SIGNATURE_SCHEMES: ReadonlyArray<readonly [string, HeaderVerifier]> = [
  [
    "x-hub-signature-256",
    (secret, rawBody, _headers, value) =>
      verifyHmacSha256(secret, rawBody, value, { prefix: "sha256=", encoding: "hex" }),
  ],
  ["stripe-signature", (secret, rawBody, _headers, value) => verifyStripeHeader(secret, rawBody, value)],
  ["webhook-signature", verifyStandardWebhookHeader],
  [
    "linear-signature",
    (secret, rawBody, _headers, value) => verifyHmacSha256(secret, rawBody, value, { encoding: "hex" }),
  ],
  ["x-kiko-signature", verifyPrefixedHmacSignature],
  // Pre-rename header name: still verified so senders configured before the rename keep working.
  ["x-tock-signature", verifyPrefixedHmacSignature],
];

export async function verifyWebhookAuth(input: {
  secret: string;
  rawBody: Uint8Array;
  headers: Record<string, string>;
  token?: string;
  config?: Omit<WebhookSignatureConfig, "secret">;
}): Promise<WebhookAuthResult> {
  const headers = normalizeHeaders(input.headers);
  const { secret, rawBody, config } = input;
  if (!secret) {
    return { ok: false, reason: "missing_webhook_secret" };
  }

  if (config?.header) {
    const sigValue = headers[config.header.toLowerCase()];
    if (sigValue) {
      const valid = await verifyHmacSha256(secret, rawBody, sigValue, {
        prefix: config.prefix,
        encoding: config.encoding,
      });
      return valid ? { ok: true, method: "hmac" } : { ok: false, reason: "invalid_webhook_signature" };
    }
    if (config.allowBearer === false) {
      return { ok: false, reason: "missing_webhook_signature" };
    }
  }

  for (const [headerName, verify] of SIGNATURE_SCHEMES) {
    const value = headers[headerName];
    if (value !== undefined) {
      const valid = await verify(secret, rawBody, headers, value);
      return valid ? { ok: true, method: "hmac" } : { ok: false, reason: "invalid_webhook_signature" };
    }
  }

  if (config?.allowBearer !== false) {
    const authHeader = headers["authorization"] ?? "";
    const bearerHeader = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const presented = input.token || headers["x-kiko-hook-token"] || headers["x-tock-hook-token"] || bearerHeader;
    if (presented && constantTimeEqual(secret, presented)) {
      return { ok: true, method: "bearer" };
    }
  }

  return { ok: false, reason: "invalid_webhook_token" };
}

function resolveEdgeWebhookConfig(env: Env, hookId: string): WebhookSignatureConfig | null {
  if (env.WEBHOOK_SECRETS_JSON) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(env.WEBHOOK_SECRETS_JSON);
    } catch (err) {
      throw new Error(
        `invalid_webhook_secrets_json:${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("invalid_webhook_secrets_json:expected_object");
    }
    const entry = (parsed as Record<string, unknown>)[hookId];
    if (typeof entry === "string" && entry.trim().length > 0) {
      return { secret: entry.trim() };
    }
    if (
      entry &&
      typeof entry === "object" &&
      typeof (entry as WebhookSignatureConfig).secret === "string" &&
      (entry as WebhookSignatureConfig).secret.trim().length > 0
    ) {
      const cfg = entry as WebhookSignatureConfig;
      return { ...cfg, secret: cfg.secret.trim() };
    }
  }
  const fallback = env.WEBHOOK_EDGE_SECRET?.trim();
  if (fallback) {
    return { secret: fallback };
  }
  return null;
}

export async function verifyEdgeWebhookRequest(
  request: Request,
  rawBody: Uint8Array,
  env: Env,
  hookId: string,
  token: string,
): Promise<EdgeWebhookVerifyResult> {
  let config: WebhookSignatureConfig | null;
  try {
    config = resolveEdgeWebhookConfig(env, hookId);
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : "invalid_webhook_secrets_json",
    };
  }
  if (!config) {
    return { ok: true, verifiedAtEdge: false };
  }
  const res = await verifyWebhookAuth({
    secret: config.secret,
    rawBody,
    headers: normalizeHeaders(request.headers),
    token,
    config,
  });
  if (!res.ok) {
    return { ok: false, status: 401, error: res.reason };
  }
  return { ok: true, verifiedAtEdge: true, method: res.method };
}
