import {
  CURRENT_RELEASE,
  HttpBodies,
  KIKO_PROTOCOL,
  KIKO_PROTOCOL_HEADER,
  KIKO_WS_PROTOCOL,
  offeredWsProtocols,
  type BackendFailure,
  type BackendHealth,
} from "@kiko/protocol";
import * as Effect from "effect/Effect";
import * as Cookies from "effect/http/Cookies";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { DEFAULT_LOCAL_OWNER, isWebSocketUpgrade, resolveRequestOwner } from "./security/access.js";
import * as AccessVerifier from "./security/AccessVerifier.js";
import { corsPreflight, withCors } from "./security/cors.js";
import { workerRuntime } from "./security/runtime.js";
import { handleLink } from "./http/links.js";
import { fixtureFetch } from "./http/link-fixtures.js";
import { decodePathId, parseJsonBody, readCappedOr413 } from "./lib/http.js";
import { collectServerTiming, formatServerTiming } from "./lib/server-timing.js";
import { handleInboundMcpRequest } from "./http/mcp.js";
import { isInvalidBackupError } from "./files/backup-shared.js";
import { verifyShareToken } from "./storage/Visuals.js";
import { handleFileDownload, handleFileUpload, handleWorkspaceFileDownload } from "./http/files.js";
import {
  extractDeliveryId,
  normalizeHeaders,
  verifyEdgeWebhookRequest,
} from "./security/webhook-auth.js";
import type { WorkerEnv as Env } from "./worker-env.js";

export { TockDO } from "./do/index.js";

const MAX_WEBHOOK_BYTES = 256 * 1024;
const MAX_BACKUP_IMPORT_BYTES = 10 * 1024 * 1024;
/** How long a WebSocket upgrade waits for the owner's Durable Object before answering 503 starting (contract C3). */
const DO_START_BUDGET_MS = 8_000;

/** Spans that become Server-Timing metrics (contract C6). */
const SERVER_TIMING_METRICS = {
  "Worker.fetch": "total",
  "AccessVerifier.verify": "auth",
  "Worker.handler": "handler",
} as const;

type TockStub = DurableObjectStub<import("./do/index.js").TockDO>;

class WorkerHandlerError extends Schema.TaggedError<WorkerHandlerError, { readonly brand: unique symbol }>()(
  "WorkerHandlerError",
  { cause: Schema.Unknown },
) {}

const failure = (body: BackendFailure, status: number, headers?: HeadersInit): Response =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

const unauthorized = (reason: string): Response => failure({ ok: false, error: "unauthorized", reason }, 401);

function withCacheControl(response: Response, cacheControl: string, onlyIfUnset = false): Response {
  if (onlyIfUnset && response.headers.has("cache-control")) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", cacheControl);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function locationHintFor(request: Request): DurableObjectLocationHint | undefined {
  const cf = (request as Request & { cf?: { continent?: string } }).cf;
  switch (cf?.continent) {
    case "NA": return "enam";
    case "EU": return "weur";
    case "AS": return "apac";
    case "OC": return "oc";
    case "SA": return "sam";
    case "AF": return "afr";
    default: return undefined;
  }
}

function normalizeApiPath(pathname: string): string {
  if (pathname === "/api/v1/backup/export") return "/api/export";
  if (pathname === "/api/v1/backup/import") return "/api/import";
  if (pathname.startsWith("/api/v1/")) return `/api/${pathname.slice("/api/v1/".length)}`;
  return pathname;
}

function health(env: Env): Response {
  const r2 = Boolean(env.FILES);
  const body: BackendHealth = {
    ok: true,
    version: env.KIKO_SERVER_VERSION ?? CURRENT_RELEASE.version,
    protocol: KIKO_PROTOCOL,
    capabilities: {
      r2,
      maxFileBytes: r2 ? 100 * 1024 * 1024 : 4 * 1024 * 1024,
      email: Boolean(env.SEND_EMAIL),
      headless: !env.ASSETS,
    },
  };
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}

/**
 * 426 when the client speaks another protocol (contract C3): an `x-kiko-protocol` header with another value, or a
 * WebSocket upgrade that offers `kiko.v*` subprotocols without this one.
 */
function protocolMismatch(request: Request): Response | null {
  const declared = request.headers.get(KIKO_PROTOCOL_HEADER);
  const offered = offeredWsProtocols(request.headers.get("sec-websocket-protocol")).filter((p) => /^kiko\.v\d+$/.test(p));
  const mismatched =
    (declared !== null && declared.trim() !== String(KIKO_PROTOCOL)) ||
    (isWebSocketUpgrade(request) && offered.length > 0 && !offered.includes(KIKO_WS_PROTOCOL));
  return mismatched ? failure({ ok: false, error: "protocol_mismatch", protocol: KIKO_PROTOCOL }, 426) : null;
}

/**
 * Forwards an authenticated upgrade to the owner's DO. A client that offered `kiko.v3` gets it selected on the 101
 * (contract C2); the auth subprotocol never reaches the DO.
 */
async function upgradeWebSocket(request: Request, stub: TockStub, owner: string): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.delete("sec-websocket-protocol");
  headers.set("x-kiko-owner", owner);
  const upgraded = await stub.fetch(new Request(request.url, { method: request.method, headers }));
  if (upgraded.status !== 101 || !offeredWsProtocols(request.headers.get("sec-websocket-protocol")).includes(KIKO_WS_PROTOCOL)) {
    return upgraded;
  }
  return new Response(null, {
    status: 101,
    webSocket: upgraded.webSocket,
    headers: { "sec-websocket-protocol": KIKO_WS_PROTOCOL },
  });
}

/** Static assets and the SPA shell, for the self-hosted Worker that serves the web build itself. */
async function serveAssets(request: Request, url: URL, env: Env): Promise<Response | null> {
  if (url.pathname.startsWith("/assets/") && env.ASSETS) {
    const asset = await env.ASSETS.fetch(request);
    if (asset.headers.get("content-type")?.startsWith("text/html")) {
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    // `_headers` does not apply to run_worker_first Worker responses, so set the
    // immutable cache header for hashed assets explicitly.
    if (asset.status === 200) {
      return withCacheControl(asset, "public, max-age=31536000, immutable");
    }
    return asset;
  }

  if (env.ASSETS && (request.method === "GET" || request.method === "HEAD")) {
    const isWorkerPath =
      url.pathname.startsWith("/api/") ||
      url.pathname === "/ws" ||
      url.pathname.startsWith("/p/") ||
      url.pathname === "/mcp" ||
      url.pathname.startsWith("/mcp/") ||
      url.pathname === "/oauth" ||
      url.pathname.startsWith("/oauth/") ||
      url.pathname.startsWith("/.well-known/");
    if (!isWorkerPath) {
      const asset = await env.ASSETS.fetch(request);
      const isHtml = asset.headers.get("content-type")?.startsWith("text/html");
      if (url.pathname === "/sw.js" || isHtml) {
        return withCacheControl(asset, "no-cache", true);
      }
    }
  }

  return null;
}

/** Routes that answer before authentication: shared pages, vitals and inbound webhooks. */
async function handlePublic(request: Request, url: URL, env: Env): Promise<Response | null> {
  if (url.pathname.startsWith("/p/") && request.method === "GET") {
    const token = url.pathname.slice("/p/".length);
    const verified = await verifyShareToken(token, env.VAULT_MASTER_KEY ?? "");
    if (!verified) {
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(verified.owner));
    const rendered = await stub.renderSharedHtmlVisual(verified.visualId, verified.nonce, url.origin);
    if (!rendered) {
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    return new Response(rendered.document, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      },
    });
  }

  if (url.pathname === "/api/vitals" && request.method === "POST") {
    console.log("vitals", (await request.text()).slice(0, 512));
    return new Response(null, { status: 204 });
  }

  if (url.pathname.startsWith("/api/hooks/") && request.method === "POST") {
    const hookId = url.pathname.slice("/api/hooks/".length);
    const queryOwner = env.DEV_ALLOW_ANON === "1" ? url.searchParams.get("owner")?.trim() : undefined;
    const owner = queryOwner || env.EMAIL_OWNER?.trim() || DEFAULT_LOCAL_OWNER;
    const token =
      request.headers.get("x-kiko-hook-token") ??
      url.searchParams.get("token") ??
      "";
    const filterPlugin = url.searchParams.get("filter") ?? undefined;
    const channelId = url.searchParams.get("channel") ?? undefined;
    const capped = await readCappedOr413(request, MAX_WEBHOOK_BYTES);
    if (!capped.ok) return capped.response;
    const edgeAuth = await verifyEdgeWebhookRequest(request, capped.bytes, env, hookId, token);
    if (!edgeAuth.ok) {
      return Response.json({ ok: false, error: edgeAuth.error }, { status: edgeAuth.status });
    }
    const rawBody = new TextDecoder().decode(capped.bytes);
    let payload: unknown = {};
    if (capped.bytes.byteLength > 0) {
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
      }
    }
    const deliveryId = await extractDeliveryId(request.headers, capped.bytes);
    const headers = normalizeHeaders(request.headers);
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(owner));
    const res = await stub.enqueueWebhook({
      hookId,
      deliveryId,
      token,
      headers,
      rawBody,
      payload,
      verifiedAtEdge: edgeAuth.verifiedAtEdge,
      filterPlugin,
      channelId,
    });
    const status = res.accepted ? 202 : res.code === "webhook_disabled" ? 403 : 401;
    return Response.json(res, { status });
  }

  return null;
}

/** Routes behind authentication, for `owner`. */
async function handleAuthed(request: Request, url: URL, env: Env, owner: string, ctx?: ExecutionContext): Promise<Response> {
  if ((url.pathname === "/api/link" || url.pathname === "/api/link/icon") && request.method === "GET") {
    const cookieHeader = request.headers.get("cookie");
    const fixture =
      env.DEV_ALLOW_ANON === "1" &&
      cookieHeader !== null &&
      Cookies.parseHeader(cookieHeader)["kiko-link-fixture"] === "1";
    if (!fixture) {
      return handleLink(
        url,
        (input, init) => fetch(input, init),
        caches.default,
        ctx ? (p) => ctx.waitUntil(p) : undefined,
      );
    }
    const response = await handleLink(url, fixtureFetch, null);
    return new Response(response.body, {
      status: response.status,
      headers: { ...Object.fromEntries(response.headers), "cache-control": "no-store" },
    });
  }

  const hint = locationHintFor(request);
  const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(owner), hint ? { locationHint: hint } : undefined);

  if (url.pathname.startsWith("/mcp/oauth/")) return stub.fetch(request);

  if (url.pathname === "/api/status" && request.method === "GET") return Response.json(await stub.getHealth());

  if (url.pathname === "/api/export" && request.method === "GET") {
    const zipBytes = await stub.exportBackup();
    return new Response(zipBytes, {
      status: 200,
      headers: {
        "content-type": "application/zip",
        "content-length": String(zipBytes.byteLength),
        "content-disposition": 'attachment; filename="kiko-backup.zip"',
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }

  if (url.pathname === "/api/import" && request.method === "POST") {
    const capped = await readCappedOr413(request, MAX_BACKUP_IMPORT_BYTES);
    if (!capped.ok) return capped.response;
    if (capped.bytes.byteLength === 0) return Response.json({ ok: false, error: "empty_backup" }, { status: 400 });
    try {
      return Response.json({ ok: true, restored: (await stub.importBackup(capped.bytes)).restored });
    } catch (error) {
      if (isInvalidBackupError(error)) return Response.json({ ok: false, error: error.message }, { status: 400 });
      throw error;
    }
  }

  if (url.pathname === "/api/memory/revisions" && request.method === "GET") {
    return Response.json({ revisions: await stub.listMemoryRevisions() });
  }
  const memRestoreMatch = url.pathname.match(/^\/api\/memory\/revisions\/(\d+)\/restore$/);
  if (memRestoreMatch && request.method === "POST") {
    return Response.json(await stub.restoreMemoryRevision(Number(memRestoreMatch[1])));
  }

  if (url.pathname === "/api/models" && request.method === "GET") {
    return Response.json({ models: await stub.listAvailableModels(url.searchParams.get("provider") ?? undefined) });
  }
  if (url.pathname === "/api/sessions" && request.method === "GET") return Response.json(await stub.listSessions());
  if (url.pathname === "/api/providers" && request.method === "GET") {
    return Response.json({ providers: await stub.listProviders() });
  }

  const providerCredMatch = url.pathname.match(/^\/api\/providers\/([^/]+)\/credential$/);
  if (providerCredMatch) {
    let providerId: string;
    try {
      providerId = decodeURIComponent(providerCredMatch[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_provider_id" }, { status: 400 });
    }
    if (request.method === "POST") {
      const parsed = await parseJsonBody(request, HttpBodies.providerCredential);
      return parsed.ok ? Response.json(await stub.setProviderCredential(providerId, parsed.value.apiKey)) : parsed.response;
    }
    if (request.method === "DELETE") return Response.json(await stub.deleteProviderCredential(providerId));
  }

  if (url.pathname === "/api/settings" && request.method === "PATCH") {
    const parsed = await parseJsonBody(request, HttpBodies.settingsPatch);
    return parsed.ok ? Response.json(await stub.updateSettings(parsed.value)) : parsed.response;
  }

  if (url.pathname === "/api/secrets" && request.method === "GET") {
    return Response.json({ secrets: await stub.listSecrets() });
  }
  if (url.pathname === "/api/secrets" && request.method === "POST") {
    const parsed = await parseJsonBody(request, HttpBodies.secretSet);
    if (!parsed.ok) return parsed.response;
    const { name, value, description, scopes, origin } = parsed.value;
    return Response.json(await stub.setSecret(name, value, description, scopes, origin));
  }

  if (url.pathname === "/api/files" && request.method === "GET") {
    return Response.json({ files: await stub.listFiles(url.searchParams.get("sessionId") ?? undefined) });
  }
  if (url.pathname === "/api/files" && request.method === "POST") {
    return handleFileUpload(request, url, env, stub);
  }
  if (url.pathname.startsWith("/api/files/") && (request.method === "GET" || request.method === "HEAD")) {
    const decoded = decodePathId(url.pathname, "/api/files/");
    return decoded.ok ? handleFileDownload(request, decoded.id, env, stub) : decoded.response;
  }
  if (url.pathname === "/api/workspace/raw" && (request.method === "GET" || request.method === "HEAD")) {
    return handleWorkspaceFileDownload(request, url, stub);
  }

  if (url.pathname.startsWith("/api/visuals/") && request.method === "GET") {
    const decoded = decodePathId(url.pathname, "/api/visuals/");
    if (!decoded.ok) return decoded.response;
    const rendered = await stub.renderHtmlVisual(decoded.id, url.origin);
    if (!rendered) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    return new Response(rendered.document, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-cache",
        "x-content-type-options": "nosniff",
      },
    });
  }

  const artifactVerMatch = url.pathname.match(/^\/api\/artifacts\/([^/]+)\/v\/(\d+)$/);
  if (artifactVerMatch && request.method === "GET") {
    let artifactId: string;
    try {
      artifactId = decodeURIComponent(artifactVerMatch[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_artifact_id" }, { status: 400 });
    }
    const version = Number(artifactVerMatch[2]);
    if (!Number.isSafeInteger(version) || version < 1) {
      return Response.json({ ok: false, error: "invalid_artifact_version" }, { status: 400 });
    }
    const rendered = await stub.renderArtifact(artifactId, version);
    if (!rendered) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    const etag = `"${rendered.manifestHash}"`;
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          "cache-control": "private, max-age=31536000, immutable",
          etag,
        },
      });
    }
    return new Response(rendered.html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, max-age=31536000, immutable",
        etag,
        "x-artifact-version": String(rendered.version),
        "x-content-type-options": "nosniff",
      },
    });
  }

  const artifactMatch = url.pathname.match(/^\/api\/artifacts\/([^/]+)$/);
  if (artifactMatch && request.method === "GET") {
    let artifactId: string;
    try {
      artifactId = decodeURIComponent(artifactMatch[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_artifact_id" }, { status: 400 });
    }
    const rendered = await stub.renderArtifact(artifactId);
    if (!rendered) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    const etag = `"${rendered.manifestHash}"`;
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          "cache-control": "private, no-cache",
          etag,
        },
      });
    }
    return new Response(rendered.html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-cache",
        etag,
        "x-artifact-version": String(rendered.version),
        "x-content-type-options": "nosniff",
      },
    });
  }

  if (url.pathname === "/api/skills" && request.method === "GET") {
    return Response.json({ skills: await stub.listSkills() });
  }
  if (url.pathname === "/api/skills" && request.method === "POST") {
    const parsed = await parseJsonBody(request, HttpBodies.skillUpsert);
    return parsed.ok ? Response.json(await stub.upsertSkill(parsed.value), { status: 201 }) : parsed.response;
  }

  if (url.pathname === "/api/mcp/grants" && request.method === "GET") {
    return Response.json({ grants: await stub.oauthListGrants(owner) });
  }
  const revokeGrantMatch = url.pathname.match(/^\/api\/mcp\/grants\/([^/]+)$/);
  if (revokeGrantMatch && request.method === "DELETE") {
    let grantId: string;
    try {
      grantId = decodeURIComponent(revokeGrantMatch[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_grant_id" }, { status: 400 });
    }
    return Response.json({ revoked: await stub.oauthRevokeGrant(owner, grantId) });
  }

  if (url.pathname.startsWith("/api/sessions/") && request.method === "PATCH") {
    const decoded = decodePathId(url.pathname, "/api/sessions/");
    if (!decoded.ok) return decoded.response;
    const parsed = await parseJsonBody(request, HttpBodies.sessionConfigure);
    return parsed.ok ? Response.json(await stub.configureSession(decoded.id, parsed.value)) : parsed.response;
  }

  if (url.pathname === "/api/chat" && request.method === "POST") {
    const parsed = await parseJsonBody(request, HttpBodies.chat);
    if (!parsed.ok) return parsed.response;
    return Response.json(
      await stub.chatPrompt(parsed.value.text, parsed.value.sessionId, {
        model: parsed.value.model,
        thinkingLevel: parsed.value.thinkingLevel,
      }),
    );
  }

  return Response.json({ ok: false, error: "not_found" }, { status: 404 });
}

const step = <A>(span: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new WorkerHandlerError({ cause }) }).pipe(Effect.withSpan(span));

const handler = <A>(run: () => Promise<A>) => step("Worker.handler", run);

const route = Effect.fn("Worker.fetch")(function* (request: Request, env: Env, ctx?: ExecutionContext) {
  const rawUrl = new URL(request.url);
  const normalizedPath = normalizeApiPath(rawUrl.pathname);
  const url = normalizedPath === rawUrl.pathname ? rawUrl : new URL(normalizedPath + rawUrl.search, rawUrl.origin);

  const asset = yield* step("Worker.assets", () => serveAssets(request, url, env));
  if (asset) return asset;

  const inboundMcp = yield* step("Worker.inboundMcp", () => handleInboundMcpRequest(request, env));
  if (inboundMcp) return inboundMcp;

  if (url.pathname === "/api/health") return health(env);

  const mismatch = protocolMismatch(request);
  if (mismatch) return mismatch;

  const publicResponse = yield* step("Worker.public", () => handlePublic(request, url, env));
  if (publicResponse) return publicResponse;

  const verifier = yield* AccessVerifier.AccessVerifier;
  const auth = yield* Effect.result(verifier.verify(request, env));
  if (url.pathname === "/api/auth" && request.method === "GET") {
    return Result.isSuccess(auth)
      ? Response.json({ ok: true }, { headers: { "cache-control": "no-store" } })
      : unauthorized(auth.failure.reason);
  }
  if (url.pathname === "/mcp/oauth/callback" && request.method === "GET" && url.searchParams.has("state")) {
    const owner = Result.isSuccess(auth) ? auth.success : resolveRequestOwner(request, env);
    const hint = locationHintFor(request);
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(owner), hint ? { locationHint: hint } : undefined);
    return yield* handler(() => stub.fetch(request));
  }
  if (Result.isFailure(auth)) return unauthorized(auth.failure.reason);

  if (url.pathname === "/ws" && isWebSocketUpgrade(request)) {
    const hint = locationHintFor(request);
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(auth.success), hint ? { locationHint: hint } : undefined);
    // A Durable Object still starting up holds the upgrade; past the budget the client gets a typed 503 and retries.
    const upgraded = yield* handler(() => upgradeWebSocket(request, stub, auth.success)).pipe(
      Effect.timeoutOption(Number(env.DO_START_BUDGET_MS ?? DO_START_BUDGET_MS)),
    );
    return Option.isSome(upgraded)
      ? upgraded.value
      : failure({ ok: false, error: "starting" }, 503, { "retry-after": "1" });
  }

  return yield* handler(() => handleAuthed(request, url, env, auth.success, ctx));
});

/** One request: CORS on every answer (errors included), Server-Timing from the request's spans. */
const serve = (request: Request, env: Env, ctx?: ExecutionContext) => {
  const preflight = corsPreflight(request, env);
  if (preflight) return Effect.succeed(preflight);
  return collectServerTiming(route(request, env, ctx), SERVER_TIMING_METRICS).pipe(
    Effect.map(([response, timings]) => {
      if (response.status === 101 || timings.length === 0) return response;
      const headers = new Headers(response.headers);
      headers.append("server-timing", formatServerTiming(timings));
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }),
    Effect.catchTags({
      WorkerHandlerError: (error) =>
        Effect.logError("worker handler failed", error.cause).pipe(
          Effect.as(failure({ ok: false, error: "internal_error" }, 500)),
        ),
    }),
    Effect.map((response) => withCors(request, env, response)),
  );
};

export default {
  fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    return workerRuntime.runPromise(serve(request, env, ctx));
  },

  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    const allowedDomain = env.EMAIL_DOMAIN?.trim().toLowerCase();
    const to = (message.to || "").trim();
    if (allowedDomain) {
      const atIdx = to.lastIndexOf("@");
      const recipientDomain = atIdx >= 0 ? to.slice(atIdx + 1).toLowerCase() : "";
      if (recipientDomain !== allowedDomain) {
        message.setReject(`Recipient domain "${recipientDomain}" is not allowed`);
        return;
      }
    }
    const owner = env.EMAIL_OWNER?.trim() || to || DEFAULT_LOCAL_OWNER;
    const subject = message.headers.get("subject") ?? "(no subject)";
    const messageId = message.headers.get("message-id");
    const raw = await new Response(message.raw).text();
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(owner));
    await stub.handleEmail(message.from, to, subject, raw, messageId);
  },
};
