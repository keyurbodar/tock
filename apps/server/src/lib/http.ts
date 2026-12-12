import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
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

  const totalBig = BigInt(Math.floor(totalBytes));
  if (!rawStart) {
    const suffix = BigInt(rawEnd);
    if (suffix <= 0n) return { kind: "unsatisfiable" };
    const start = suffix >= totalBig ? 0 : totalBytes - Number(suffix);
    return { kind: "range", start, end: totalBytes - 1 };
  }

  const startBig = BigInt(rawStart);
  if (startBig < 0n || startBig >= totalBig) {
    return { kind: "unsatisfiable" };
  }
  const start = Number(startBig);
  if (!rawEnd) {
    return { kind: "range", start, end: totalBytes - 1 };
  }
  const endBig = BigInt(rawEnd);
  if (endBig < startBig) return { kind: "unsatisfiable" };
  const end = endBig > totalBig - 1n ? totalBytes - 1 : Number(endBig);
  return { kind: "range", start, end };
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

/** The stream's bytes, or null once they pass `maxBytes` (reading stops there). */
export const readCappedStream = <E>(stream: Stream.Stream<Uint8Array, E>, maxBytes: number) =>
  Effect.suspend(() => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    return stream.pipe(
      Stream.runForEachWhile((chunk) =>
        Effect.sync(() => {
          total += chunk.byteLength;
          chunks.push(chunk);
          return total <= maxBytes;
        }),
      ),
      Effect.map(() => (total > maxBytes ? null : concatBytes(...chunks))),
    );
  });

class BodyReadFailed extends Schema.TaggedError<BodyReadFailed, { readonly brand: unique symbol }>()("BodyReadFailed", {
  cause: Schema.Defect(),
}) {}

/** A request or response body's bytes, or null once they pass `maxBytes` (reading stops there). */
export const readCapped = (body: ReadableStream<Uint8Array> | null, maxBytes: number) =>
  body === null
    ? Effect.succeed<Uint8Array<ArrayBuffer> | null>(new Uint8Array(0))
    : readCappedStream(Stream.fromReadableStream({ evaluate: () => body, onError: (cause) => new BodyReadFailed({ cause }) }), maxBytes);

const tooLarge = (maxBytes: number) => Response.json({ ok: false, error: "payload_too_large", limit: maxBytes }, { status: 413 });

export const readCappedOr413 = Effect.fn("Http.readCappedOr413")(function* (request: Request, maxBytes: number) {
  const declaredLen = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) return { ok: false as const, response: tooLarge(maxBytes) };
  const bytes = yield* Effect.orDie(readCapped(request.body, maxBytes));
  return bytes === null ? { ok: false as const, response: tooLarge(maxBytes) } : { ok: true as const, bytes };
});

const decodeComponent = Option.liftThrowable(decodeURIComponent);

export function decodePathId(
  pathname: string,
  prefix: string,
): { readonly ok: true; readonly id: string } | { readonly ok: false; readonly response: Response } {
  const id = decodeComponent(pathname.slice(prefix.length));
  return Option.isSome(id) && id.value
    ? { ok: true, id: id.value }
    : { ok: false, response: Response.json({ ok: false, error: "invalid_id" }, { status: 400 }) };
}

const DEFAULT_MAX_JSON_BODY_BYTES = 10 * 1024 * 1024;

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

export const parseJsonBody = Effect.fn("Http.parseJsonBody")(function* <A>(
  request: Request,
  schema: Schema.Codec<A, unknown, never, never>,
  maxBytes: number = DEFAULT_MAX_JSON_BODY_BYTES,
) {
  const capped = yield* readCappedOr413(request, maxBytes);
  if (!capped.ok) return { ok: false as const, response: capped.response };
  const raw = decodeJson(new TextDecoder().decode(capped.bytes));
  if (Option.isNone(raw)) return { ok: false as const, response: Response.json({ ok: false, error: "invalid_json" }, { status: 400 }) };
  const decoded = Schema.decodeUnknownResult(schema)(raw.value);
  if (Result.isFailure(decoded)) return { ok: false as const, response: Response.json({ ok: false, error: "invalid_body" }, { status: 400 }) };
  return { ok: true as const, value: decoded.success };
});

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
