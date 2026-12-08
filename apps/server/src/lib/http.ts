import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { concatBytes } from "./crypto.js";

export type ByteRangeResult =
  | { readonly kind: "range"; readonly start: number; readonly end: number }
  | { readonly kind: "unsatisfiable" }
  | { readonly kind: "ignore" };

export function parseByteRange(header: string, totalBytes: number): ByteRangeResult {
  const trimmed = header.trim();
  if (/^bytes=.*,/i.test(trimmed)) return { kind: "ignore" };
  if (totalBytes <= 0) return { kind: "unsatisfiable" };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) return { kind: "unsatisfiable" };
  const rawStart = match[1]!;
  const rawEnd = match[2]!;
  if (!rawStart && !rawEnd) return { kind: "unsatisfiable" };

  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: "unsatisfiable" };
    const start = Math.max(0, totalBytes - suffix);
    return { kind: "range", start, end: totalBytes - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalBytes) {
    return { kind: "unsatisfiable" };
  }
  if (!rawEnd) {
    return { kind: "range", start, end: totalBytes - 1 };
  }
  const end = Number(rawEnd);
  if (!Number.isSafeInteger(end) || end < start) return { kind: "unsatisfiable" };
  return { kind: "range", start, end: Math.min(end, totalBytes - 1) };
}

function formatContentDisposition(type: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function inlineDisposition(name: string): string {
  return formatContentDisposition("inline", name);
}

export function attachmentDisposition(name: string): string {
  return formatContentDisposition("attachment", name);
}

export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return concatBytes(...chunks);
}

export async function readCappedOr413(
  request: Request,
  maxBytes: number,
): Promise<{ readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> } | { readonly ok: false; readonly response: Response }> {
  const declaredLen = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    return {
      ok: false,
      response: Response.json({ ok: false, error: "payload_too_large", limit: maxBytes }, { status: 413 }),
    };
  }
  const bytes = await readCapped(request.body, maxBytes);
  if (bytes === null) {
    return {
      ok: false,
      response: Response.json({ ok: false, error: "payload_too_large", limit: maxBytes }, { status: 413 }),
    };
  }
  return { ok: true, bytes };
}

export function decodePathId(
  pathname: string,
  prefix: string,
): { readonly ok: true; readonly id: string } | { readonly ok: false; readonly response: Response } {
  try {
    const id = decodeURIComponent(pathname.slice(prefix.length));
    if (!id) {
      return { ok: false, response: Response.json({ ok: false, error: "invalid_id" }, { status: 400 }) };
    }
    return { ok: true, id };
  } catch {
    return { ok: false, response: Response.json({ ok: false, error: "invalid_id" }, { status: 400 }) };
  }
}

export async function parseJsonBody<A>(
  request: Request,
  schema: Schema.Codec<A, unknown, never, never>,
): Promise<{ readonly ok: true; readonly value: A } | { readonly ok: false; readonly response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: Response.json({ ok: false, error: "invalid_json" }, { status: 400 }) };
  }
  const decoded = Schema.decodeUnknownResult(schema)(raw);
  if (Result.isFailure(decoded)) {
    return { ok: false, response: Response.json({ ok: false, error: "invalid_body" }, { status: 400 }) };
  }
  return { ok: true, value: decoded.success };
}

const MAX_PUBLIC_URL_LENGTH = 2048;

const PRIVATE_V4: readonly [number, number][] = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xe0000000, 3],
];

function privateV4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return false;
  const ip = parts.reduce((acc, p) => acc * 256 + Number(p), 0);
  return PRIVATE_V4.some(([base, bits]) => Math.floor(ip / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
}

export function publicUrl(raw: string): URL | null {
  if (raw.length > MAX_PUBLIC_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host.startsWith("[")) return null;
  if (/(^|\.)(localhost|local|internal|home\.arpa|localdomain)$/.test(host)) return null;
  if (privateV4(host)) return null;
  return url;
}
