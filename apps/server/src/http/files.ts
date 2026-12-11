import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { attachmentDisposition, inlineDisposition, parseByteRange, readCappedOr413 } from "../lib/http.js";
import { attempt } from "./boundary.js";
import { mimeForWorkspacePath } from "../files/mime.js";
import { normalizeWorkspacePath } from "../files/workspace-tree.js";
import type { TockDO } from "../do/index.js";
import type { WorkerEnv as Env } from "../worker-env.js";

const MAX_FILE_UPLOAD_BYTES = 30 * 1024 * 1024;

const ACTIVE_MIME_TYPES = new Set(["text/html", "application/xhtml+xml", "image/svg+xml"]);

/** Active-content MIME types (parameters stripped, case-insensitive). */
function isActiveMimeType(mime: string | null | undefined): boolean {
  if (!mime) return false;
  return ACTIVE_MIME_TYPES.has(mime.split(";")[0]!.trim().toLowerCase());
}

const ACTIVE_CONTENT_CSP = "sandbox; default-src 'none'";

const normalizePath = Option.liftThrowable(normalizeWorkspacePath);

const decodeComponent = Option.liftThrowable(decodeURIComponent);

const decodeHeader = (value: string | null): string => (value ? Option.getOrElse(decodeComponent(value), () => value) : "");

export const handleFileUpload = Effect.fn("Files.upload")(function* (
  request: Request,
  url: URL,
  env: Env,
  stub: DurableObjectStub<TockDO>,
) {
  const name =
    decodeHeader(request.headers.get("x-file-name")) || url.searchParams.get("name") || "upload.bin";
  const mime = request.headers.get("content-type") || "application/octet-stream";
  const sessionId = url.searchParams.get("sessionId") ?? undefined;
  const rawLen = request.headers.get("content-length")?.trim() ?? "";
  const declaredLen = /^\d+$/.test(rawLen) ? Number(rawLen) : NaN;
  if (Number.isFinite(declaredLen) && declaredLen > MAX_FILE_UPLOAD_BYTES) {
    return Response.json(
      { ok: false, error: "payload_too_large", limit: MAX_FILE_UPLOAD_BYTES },
      { status: 413 },
    );
  }

  const r2 = env.FILES;
  if (r2) {
    const id = yield* (yield* SecureRandom.SecureRandom).uuidV4();
    const safeName = (name.replace(/[^a-zA-Z0-9._-]/g, "_") || "upload.bin").slice(0, 200);
    const r2Key = `files/${id}/${safeName}`;
    // Always enforce the cap on the actual streamed bytes, never on the
    // declared Content-Length alone (which a client can understate).
    const capped = yield* readCappedOr413(request, MAX_FILE_UPLOAD_BYTES);
    if (!capped.ok) return capped.response;
    const stored = yield* Effect.promise(() => r2.put(r2Key, capped.bytes, { httpMetadata: { contentType: mime } }));
    const size = stored?.size ?? capped.bytes.byteLength;
    const meta = yield* Effect.promise(() => stub.registerR2File({ id, name, mime, size, r2Key, sessionId }));
    return Response.json(meta, { status: 201 });
  }

  const capped = yield* readCappedOr413(request, MAX_FILE_UPLOAD_BYTES);
  if (!capped.ok) return capped.response;
  const uploaded = yield* Effect.result(attempt(() => stub.uploadFile(name, mime, capped.bytes, sessionId)));
  if (Result.isSuccess(uploaded)) return Response.json(uploaded.success, { status: 201 });
  const refused = uploaded.failure.cause;
  const limit = /file_too_large_without_r2_max_(\d+)/.exec(refused instanceof Error ? refused.message : "");
  if (!limit) return yield* Effect.die(refused);
  return Response.json({ ok: false, error: "file_too_large", limit: Number(limit[1]) }, { status: 413 });
});

export const handleFileDownload = Effect.fn("Files.download")(function* (
  request: Request,
  fileId: string,
  env: Env,
  stub: DurableObjectStub<TockDO>,
) {
  const found = yield* Effect.promise(async () => stub.getFileMetaOrInline(fileId));
  if (!found) return Response.json({ ok: false, error: "not_found" }, { status: 404 });

  const total = found.kind === "inline" ? found.bytes.byteLength : found.meta.size;
  const active = isActiveMimeType(found.meta.mime);
  const baseHeaders: Record<string, string> = {
    "content-type": found.meta.mime,
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=31536000, immutable",
    "x-file-size": String(total),
    "content-disposition": active ? attachmentDisposition(found.meta.name) : inlineDisposition(found.meta.name),
    "x-content-type-options": "nosniff",
    ...(active ? { "content-security-policy": ACTIVE_CONTENT_CSP } : {}),
  };

  if (request.method === "HEAD") {
    return new Response(null, { headers: { ...baseHeaders, "content-length": String(total) } });
  }

  const rangeHeader = request.headers.get("range");
  const parsedRange = rangeHeader !== null ? parseByteRange(rangeHeader, total) : null;
  if (parsedRange?.kind === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, "content-range": `bytes */${total}` },
    });
  }

  const r2 = env.FILES;
  if (found.kind === "r2" && r2) {
    if (parsedRange?.kind === "range") {
      const length = parsedRange.end - parsedRange.start + 1;
      const obj = yield* Effect.promise(() => r2.get(found.r2Key, { range: { offset: parsedRange.start, length } }));
      if (!obj) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
      return new Response(obj.body, {
        status: 206,
        headers: {
          ...baseHeaders,
          "content-range": `bytes ${parsedRange.start}-${parsedRange.end}/${total}`,
          "content-length": String(length),
        },
      });
    }
    const obj = yield* Effect.promise(() => r2.get(found.r2Key));
    if (!obj) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    return new Response(obj.body, { headers: { ...baseHeaders, "content-length": String(total) } });
  }

  const bytes = found.kind === "inline" ? found.bytes : (yield* Effect.promise(async () => stub.getFile(fileId)))?.bytes;
  if (!bytes) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  if (parsedRange?.kind === "range") {
    const slice = bytes.subarray(parsedRange.start, parsedRange.end + 1);
    return new Response(slice, {
      status: 206,
      headers: {
        ...baseHeaders,
        "content-range": `bytes ${parsedRange.start}-${parsedRange.end}/${total}`,
        "content-length": String(slice.byteLength),
      },
    });
  }
  return new Response(bytes, { headers: { ...baseHeaders, "content-length": String(total) } });
});

export const handleWorkspaceFileDownload = Effect.fn("Files.workspaceDownload")(function* (
  request: Request,
  url: URL,
  stub: DurableObjectStub<TockDO>,
) {
  const rawPath = url.searchParams.get("path");
  if (!rawPath) {
    return Response.json({ ok: false, error: "missing_path" }, { status: 400 });
  }
  const normalized = normalizePath(rawPath);
  if (Option.isNone(normalized)) return Response.json({ ok: false, error: "invalid_path" }, { status: 400 });
  const norm = normalized.value;
  const entry = yield* Effect.promise(() => stub.readWorkspaceEntry(norm));
  if (!entry) {
    return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const bytes = new TextEncoder().encode(entry.content);
  const name = entry.path.slice(entry.path.lastIndexOf("/") + 1) || "file.txt";
  const download = url.searchParams.get("download") === "1";
  const mime = mimeForWorkspacePath(entry.path);
  const active = isActiveMimeType(mime);
  const headers: Record<string, string> = {
    "content-type": mime,
    "content-length": String(bytes.byteLength),
    "content-disposition": download || active ? attachmentDisposition(name) : inlineDisposition(name),
    "cache-control": "private, no-cache",
    "x-content-type-options": "nosniff",
    ...(active ? { "content-security-policy": ACTIVE_CONTENT_CSP } : {}),
  };
  if (request.method === "HEAD") {
    return new Response(null, { headers });
  }
  return new Response(bytes, { headers });
});
