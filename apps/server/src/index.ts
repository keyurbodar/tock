import { HttpBodies } from "@kiko/protocol";
import * as Cookies from "effect/http/Cookies";
import {
  accessCookie,
  accessKeyDigest,
  authenticateRequest,
  DEFAULT_LOCAL_OWNER,
  legacyAccessCookie,
  mintWsTicket,
  resolveRequestOwner,
} from "./security/access.js";
import { handleCorsPreflight, withCors } from "./http/cors.js";
import { handleLink } from "./http/links.js";
import { fixtureFetch } from "./http/link-fixtures.js";
import { constantTimeEqual } from "./lib/crypto.js";
import { decodePathId, parseJsonBody, readCappedOr413 } from "./lib/http.js";
import { handleInboundMcpRequest } from "./http/mcp.js";
import { isInvalidBackupError } from "./files/backup-shared.js";
import { verifyShareToken } from "./storage/visuals.js";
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

function withCacheControl(response: Response, cacheControl: string, onlyIfUnset = false): Response {
  if (onlyIfUnset && response.headers.has("cache-control")) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", cacheControl);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Set both the current and legacy access cookies (multiple `set-cookie` headers). */
function withAccessCookies(digest: string, maxAgeSeconds: number, legacyMaxAgeSeconds = 0): Headers {
  const headers = new Headers();
  headers.append("set-cookie", accessCookie(digest, maxAgeSeconds));
  headers.append("set-cookie", legacyAccessCookie(legacyMaxAgeSeconds > 0 ? digest : "", legacyMaxAgeSeconds));
  return headers;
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

async function handleFetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const rawUrl = new URL(request.url);
    const normalizedPath = normalizeApiPath(rawUrl.pathname);
    const url = normalizedPath === rawUrl.pathname ? rawUrl : new URL(normalizedPath + rawUrl.search, rawUrl.origin);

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

    const inboundMcp = await handleInboundMcpRequest(request, env);
    if (inboundMcp) return inboundMcp;

    if (url.pathname === "/api/health") {
      const r2 = Boolean(env.FILES);
      return Response.json({
        ok: true,
        service: "kiko",
        version: env.KIKO_SERVER_VERSION ?? "0.2.0",
        protocolVersion: 1,
        schemaVersion: 1,
        capabilities: {
          r2,
          maxFileBytes: r2 ? 100 * 1024 * 1024 : 4 * 1024 * 1024,
          email: Boolean(env.SEND_EMAIL),
          headless: !env.ASSETS,
        },
      });
    }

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

    if (url.pathname === "/api/auth" && request.method === "POST") {
      const expected = env.KIKO_ACCESS_KEY?.trim() || env.TOCK_ACCESS_KEY?.trim();
      const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
      const key = typeof body?.key === "string" ? body.key.trim() : "";
      if (!expected || !key || !constantTimeEqual(await accessKeyDigest(key), await accessKeyDigest(expected))) {
        return Response.json({ ok: false, error: "invalid_access_key" }, { status: 401 });
      }
      return Response.json(
        { ok: true },
        { headers: withAccessCookies(await accessKeyDigest(key), 60 * 60 * 24 * 400) },
      );
    }

    if (url.pathname === "/api/auth" && request.method === "DELETE") {
      return Response.json({ ok: true }, { headers: withAccessCookies("", 0) });
    }

    const auth = await authenticateRequest(request, env);
    if (url.pathname === "/api/auth" && request.method === "GET") {
      return Response.json(
        auth.ok ? { ok: true } : { ok: false, error: auth.reason },
        { status: auth.ok ? 200 : 401, headers: { "cache-control": "no-store" } },
      );
    }
    if (url.pathname === "/mcp/oauth/callback" && request.method === "GET" && url.searchParams.has("state")) {
      const owner = auth.ok ? auth.owner : resolveRequestOwner(request, env);
      const hint = locationHintFor(request);
      const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(owner), hint ? { locationHint: hint } : undefined);
      return stub.fetch(request);
    }
    if (!auth.ok) return Response.json({ ok: false, error: auth.reason }, { status: 401 });

    if (url.pathname === "/api/auth/ws-ticket" && request.method === "POST") {
      const accessKey = env.KIKO_ACCESS_KEY?.trim() || env.TOCK_ACCESS_KEY?.trim();
      if (!accessKey) {
        return Response.json({ ok: true, ticket: null, expiresAt: null }, { headers: { "cache-control": "no-store" } });
      }
      const minted = await mintWsTicket(accessKey, auth.owner);
      return Response.json(
        { ok: true, ticket: minted.ticket, expiresAt: minted.expiresAt },
        { headers: { "cache-control": "no-store" } },
      );
    }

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
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(auth.owner), hint ? { locationHint: hint } : undefined);

    if (url.pathname.startsWith("/mcp/oauth/")) return stub.fetch(request);

    if (url.pathname === "/ws" && request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const headers = new Headers(request.headers);
      headers.set("x-kiko-owner", auth.owner);
      return stub.fetch(new Request(request.url, { method: request.method, headers }));
    }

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
      return Response.json({ grants: await stub.oauthListGrants(auth.owner) });
    }
    const revokeGrantMatch = url.pathname.match(/^\/api\/mcp\/grants\/([^/]+)$/);
    if (revokeGrantMatch && request.method === "DELETE") {
      let grantId: string;
      try {
        grantId = decodeURIComponent(revokeGrantMatch[1]!);
      } catch {
        return Response.json({ ok: false, error: "invalid_grant_id" }, { status: 400 });
      }
      return Response.json({ revoked: await stub.oauthRevokeGrant(auth.owner, grantId) });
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

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const preflight = handleCorsPreflight(request, env);
    if (preflight) return preflight;
    const response = await handleFetch(request, env, ctx);
    return withCors(request, env, response);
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
