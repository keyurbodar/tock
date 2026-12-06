import * as Bytes from "effect/Bytes";
import * as Mac from "effect/crypto/Mac";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Result from "effect/Result";
import { createSingleFlightCache } from "./effect.js";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export function toBytes(input: string | Uint8Array): Uint8Array<ArrayBuffer> {
  if (typeof input === "string") {
    const encoded = utf8Encoder.encode(input);
    const copy = new Uint8Array(encoded.byteLength);
    copy.set(encoded);
    return copy;
  }
  if (input.buffer instanceof ArrayBuffer && input.byteOffset === 0 && input.byteLength === input.buffer.byteLength) {
    return input as Uint8Array<ArrayBuffer>;
  }
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  return copy;
}

export function bytesToBase64(bytes: Uint8Array | string): string {
  return Base64.encode(bytes);
}

export function base64ToBytes(raw: string): Uint8Array<ArrayBuffer> {
  const cleaned = raw.trim().replace(/\s+/g, "");
  const decoded = Base64.decodeLenient(cleaned);
  if (Result.isFailure(decoded)) {
    throw new Error("invalid_base64");
  }
  return toBytes(decoded.success);
}

export function bytesToBase64Url(bytes: Uint8Array | string): string {
  return Base64Url.encode(bytes);
}

export function base64UrlToBytes(raw: string): Uint8Array<ArrayBuffer> {
  const decoded = Base64Url.decode(raw);
  if (Result.isFailure(decoded)) {
    throw new Error("invalid_base64url");
  }
  return toBytes(decoded.success);
}

export function bytesToHex(bytes: Uint8Array): string {
  return Hex.encode(bytes);
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length % 2 !== 0) return null;
  const decoded = Hex.decode(hex);
  return Result.isSuccess(decoded) ? toBytes(decoded.success) : null;
}

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  return Bytes.concat(parts);
}

export async function sha256Bytes(input: string | Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await crypto.subtle.digest("SHA-256", toBytes(input));
  return new Uint8Array(digest);
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  return bytesToHex(await sha256Bytes(input));
}

export async function sha256Base64Url(input: string | Uint8Array): Promise<string> {
  return bytesToBase64Url(await sha256Bytes(input));
}

export function constantTimeEqual(a: string, b: string): boolean {
  const aBytes = utf8Encoder.encode(a);
  const bBytes = utf8Encoder.encode(b);
  let diff = aBytes.byteLength ^ bBytes.byteLength;
  const max = Math.max(aBytes.byteLength, bBytes.byteLength);
  for (let i = 0; i < max; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export const constantTimeEqualBytes = Mac.timingSafeEqual;

const hmacKeyCache = createSingleFlightCache<string, CryptoKey>({
  capacity: 64,
  lookup: async (cacheKey) => {
    const sep = cacheKey.indexOf("\0");
    const domain = cacheKey.slice(0, sep);
    const secret = cacheKey.slice(sep + 1);
    const material = await sha256Bytes(`${domain}:${secret}`);
    return crypto.subtle.importKey("raw", material, { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
      "verify",
    ]);
  },
});

export function importDomainHmacKey(secret: string, domain: string): Promise<CryptoKey> {
  return hmacKeyCache.get(`${domain}\0${secret}`);
}

export interface HmacTokenCodec<T> {
  sign(payload: T, secret: string): Promise<string>;
  verify(token: string, secret: string): Promise<T | null>;
}

export function createHmacTokenCodec<T>(options: {
  readonly domain: string;
  readonly tokenPrefix?: string;
  readonly signingPrefix?: string;
  readonly validate?: (value: unknown) => T | null;
}): HmacTokenCodec<T> {
  const tokenPrefix = options.tokenPrefix ?? "";
  const signingPrefix = options.signingPrefix ?? "";
  return {
    async sign(payload: T, secret: string): Promise<string> {
      const bodyB64 = bytesToBase64Url(utf8Encoder.encode(JSON.stringify(payload)));
      const key = await importDomainHmacKey(secret, options.domain);
      const sig = new Uint8Array(
        await crypto.subtle.sign("HMAC", key, utf8Encoder.encode(`${signingPrefix}${bodyB64}`)),
      );
      return `${tokenPrefix}${bodyB64}.${bytesToBase64Url(sig)}`;
    },
    async verify(token: string, secret: string): Promise<T | null> {
      if (!token || !secret) return null;
      if (tokenPrefix && !token.startsWith(tokenPrefix)) return null;
      const body = tokenPrefix ? token.slice(tokenPrefix.length) : token;
      const dot = body.indexOf(".");
      if (dot <= 0 || dot !== body.lastIndexOf(".")) return null;
      const bodyB64 = body.slice(0, dot);
      const sigB64 = body.slice(dot + 1);
      if (!bodyB64 || !sigB64) return null;
      try {
        const key = await importDomainHmacKey(secret, options.domain);
        const expected = new Uint8Array(
          await crypto.subtle.sign("HMAC", key, utf8Encoder.encode(`${signingPrefix}${bodyB64}`)),
        );
        const expectedB64 = bytesToBase64Url(expected);
        if (!constantTimeEqual(expectedB64, sigB64)) return null;
        const parsed = JSON.parse(utf8Decoder.decode(base64UrlToBytes(bodyB64))) as unknown;
        return options.validate ? options.validate(parsed) : (parsed as T);
      } catch {
        return null;
      }
    },
  };
}
