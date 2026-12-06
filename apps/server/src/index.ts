import { accessCookie, accessKeyDigest, authenticateRequest, constantTimeEqual, DEFAULT_LOCAL_OWNER } from "./auth/auth.js";
import { HttpBodies } from "@tock/protocol";
import { parseJsonBody } from "./runtime/schemas.js";
import type { WorkerEnv as Env } from "./worker-env.js";
import { handleLink } from "./channels/links.js";
import { fixtureFetch } from "./dev/links.js";
import { handleInboundMcpRequest } from "./mcp/server.js";
import { searchMcpRegistry } from "./mcp/mcp-catalog.js";
import { isInvalidBackupError } from "./persistence/export.js";
import { verifyShareToken } from "./persistence/visuals.js";
import {
  extractDeliveryId,
  normalizeHeaders,
  verifyEdgeWebhookRequest,
} from "./webhooks/verify.js";

export { TockDO } from "./do.js";

function locationHintFor(request: Request): DurableObjectLocationHint | undefined {
  const cf = (request as Request & { cf?: { continent?: string } }).cf;
  switch (cf?.continent) {
    case "NA":
      return "enam";
    case "EU":
      return "weur";
    case "AS":
      return "apac";
    case "OC":
      return "oc";
    case "SA":
      return "sam";
    case "AF":
      return "afr";
    default:
      return undefined;
  }
}

const MAX_WEBHOOK_BYTES = 256 * 1024;
const MAX_BACKUP_IMPORT_BYTES = 10 * 1024 * 1024;

function inlineDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `inline; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

type ByteRangeResult =
  | { readonly kind: "range"; readonly start: number; readonly end: number }
  | { readonly kind: "unsatisfiable" }
  | { readonly kind: "ignore" };

function parseByteRange(header: string, totalBytes: number): ByteRangeResult {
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
    return { kind: "range", start: Math.max(0, totalBytes - suffix), end: totalBytes - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalBytes) {
    return { kind: "unsatisfiable" };
  }
  if (!rawEnd) {
    return { kind: "range", start, end: totalBytes - 1 };
  }
  const parsedEnd = Number(rawEnd);
  if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) {
    return { kind: "unsatisfiable" };
  }
  return { kind: "range", start, end: Math.min(parsedEnd, totalBytes - 1) };
}

function decodeHeader(value: string | null): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function readCapped(request: Request, maxBytes: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/assets/") && env.ASSETS) {
      const asset = await env.ASSETS.fetch(request);
      if (!asset.headers.get("content-type")?.startsWith("text/html")) return asset;
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }

    const inboundMcp = await handleInboundMcpRequest(request, env);
    if (inboundMcp) return inboundMcp;

    if (url.pathname === "/api/health") {
      return Response.json({ ok: true, service: "tock" });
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
          "cache-control": "private, no-store",
          "content-security-policy":
            "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: https:; font-src data: https:",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        },
      });
    }

    if (url.pathname === "/api/vitals" && request.method === "POST") {
      const body = (await request.text()).slice(0, 512);
      console.log("vitals", body);
      return new Response(null, { status: 204 });
    }

    if (url.pathname.startsWith("/api/hooks/") && request.method === "POST") {
      const hookId = url.pathname.slice("/api/hooks/".length);
      const owner = url.searchParams.get("owner") || DEFAULT_LOCAL_OWNER;
      const token = request.headers.get("x-tock-hook-token") ?? url.searchParams.get("token") ?? "";
      const filterPlugin = url.searchParams.get("filter") ?? undefined;
      const channelId = url.searchParams.get("channel") ?? undefined;
      const declaredLen = Number(request.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLen) && declaredLen > MAX_WEBHOOK_BYTES) {
        return Response.json({ ok: false, error: "payload_too_large" }, { status: 413 });
      }
      const rawBytes = await readCapped(request, MAX_WEBHOOK_BYTES);
      if (!rawBytes) {
        return Response.json({ ok: false, error: "payload_too_large" }, { status: 413 });
      }
      const edgeAuth = await verifyEdgeWebhookRequest(request, rawBytes, env, hookId, token);
      if (!edgeAuth.ok) {
        return Response.json({ ok: false, error: edgeAuth.error }, { status: edgeAuth.status });
      }
      const rawBody = new TextDecoder().decode(rawBytes);
      let payload: unknown = {};
      if (rawBytes.byteLength > 0) {
        try {
          payload = JSON.parse(rawBody);
        } catch {
          return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
        }
      }
      const deliveryId = await extractDeliveryId(request.headers, rawBytes);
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
      const expected = env.TOCK_ACCESS_KEY?.trim();
      const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
      const key = typeof body?.key === "string" ? body.key.trim() : "";
      if (!expected || !key || !constantTimeEqual(await accessKeyDigest(key), await accessKeyDigest(expected))) {
        return Response.json({ ok: false, error: "invalid_access_key" }, { status: 401 });
      }
      return Response.json({ ok: true }, { headers: { "set-cookie": accessCookie(await accessKeyDigest(key), 60 * 60 * 24 * 400) } });
    }

    if (url.pathname === "/api/auth" && request.method === "DELETE") {
      return Response.json({ ok: true }, { headers: { "set-cookie": accessCookie("", 0) } });
    }

    const auth = await authenticateRequest(request, env);
    if (url.pathname === "/api/auth" && request.method === "GET") {
      return Response.json({ ok: auth.ok }, { status: auth.ok ? 200 : 401, headers: { "cache-control": "no-store" } });
    }
    if (!auth.ok) {
      return Response.json({ ok: false, error: auth.reason }, { status: 401 });
    }

    if ((url.pathname === "/api/link" || url.pathname === "/api/link/icon") && request.method === "GET") {
      const fixture = env.DEV_ALLOW_ANON === "1" && /(?:^|;\s*)tock-link-fixture=1(?:;|$)/.test(request.headers.get("cookie") ?? "");
      if (!fixture) return handleLink(url, (input, init) => fetch(input, init), caches.default);
      const response = await handleLink(url, fixtureFetch, null);
      return new Response(response.body, { status: response.status, headers: { ...Object.fromEntries(response.headers), "cache-control": "no-store" } });
    }

    const hint = locationHintFor(request);
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(auth.owner), hint ? { locationHint: hint } : undefined);

    if (url.pathname.startsWith("/mcp/oauth/")) {
      return stub.fetch(request);
    }

    if (url.pathname === "/ws" && request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const headers = new Headers(request.headers);
      headers.set("x-tock-owner", auth.owner);
      return stub.fetch(new Request(request.url, { method: request.method, headers }));
    }

    if (url.pathname === "/api/status" && request.method === "GET") {
      return Response.json(await stub.getHealth());
    }

    if (url.pathname === "/api/export" && request.method === "GET") {
      const zipBytes = await stub.exportBackup();
      return new Response(zipBytes, {
        status: 200,
        headers: {
          "content-type": "application/zip",
          "content-length": String(zipBytes.byteLength),
          "content-disposition": 'attachment; filename="tock-backup.zip"',
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }

    if (url.pathname === "/api/import" && request.method === "POST") {
      const declaredLen = Number(request.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLen) && declaredLen > MAX_BACKUP_IMPORT_BYTES) {
        return Response.json(
          { ok: false, error: "payload_too_large", limit: MAX_BACKUP_IMPORT_BYTES },
          { status: 413 },
        );
      }
      const rawBytes = await readCapped(request, MAX_BACKUP_IMPORT_BYTES);
      if (!rawBytes) {
        return Response.json(
          { ok: false, error: "payload_too_large", limit: MAX_BACKUP_IMPORT_BYTES },
          { status: 413 },
        );
      }
      if (rawBytes.byteLength === 0) {
        return Response.json({ ok: false, error: "empty_backup" }, { status: 400 });
      }
      try {
        const { restored } = await stub.importBackup(rawBytes);
        return Response.json({ ok: true, restored });
      } catch (error) {
        if (isInvalidBackupError(error)) {
          return Response.json({ ok: false, error: error.message }, { status: 400 });
        }
        throw error;
      }
    }

    if (url.pathname === "/api/memory/revisions" && request.method === "GET") {
      return Response.json({ revisions: await stub.listMemoryRevisions() });
    }

    const memRestoreMatch = url.pathname.match(/^\/api\/memory\/revisions\/(\d+)\/restore$/);
    if (memRestoreMatch && request.method === "POST") {
      const id = Number(memRestoreMatch[1]);
      return Response.json(await stub.restoreMemoryRevision(id));
    }

    if (url.pathname === "/api/models" && request.method === "GET") {
      const provider = url.searchParams.get("provider") ?? undefined;
      return Response.json({ models: await stub.listAvailableModels(provider) });
    }

    if (url.pathname === "/api/sessions" && request.method === "GET") {
      return Response.json(await stub.listSessions());
    }

    if (url.pathname === "/api/providers" && request.method === "GET") {
      return Response.json({ providers: await stub.listProviders() });
    }

    const providerCredMatch = url.pathname.match(/^\/api\/providers\/([^/]+)\/credential$/);
    if (providerCredMatch) {
      const providerId = decodeURIComponent(providerCredMatch[1]!);
      if (request.method === "POST") {
        const parsed = await parseJsonBody(request, HttpBodies.providerCredential);
        if (!parsed.ok) return parsed.response;
        return Response.json(await stub.setProviderCredential(providerId, parsed.value.apiKey));
      }
      if (request.method === "DELETE") {
        return Response.json(await stub.deleteProviderCredential(providerId));
      }
    }

    if (url.pathname === "/api/settings" && request.method === "PATCH") {
      const parsed = await parseJsonBody(request, HttpBodies.settingsPatch);
      if (!parsed.ok) return parsed.response;
      return Response.json(await stub.updateSettings(parsed.value));
    }

    if (url.pathname === "/api/secrets" && request.method === "GET") {
      return Response.json({ secrets: await stub.listSecrets() });
    }

    if (url.pathname === "/api/secrets" && request.method === "POST") {
      const parsed = await parseJsonBody(request, HttpBodies.secretSet);
      if (!parsed.ok) return parsed.response;
      return Response.json(
        await stub.setSecret(
          parsed.value.name,
          parsed.value.value,
          parsed.value.description,
          parsed.value.scopes,
          parsed.value.origin,
        ),
      );
    }

    if (url.pathname === "/api/files" && request.method === "GET") {
      const sessionId = url.searchParams.get("sessionId") ?? undefined;
      return Response.json({ files: await stub.listFiles(sessionId) });
    }

    if (url.pathname === "/api/files" && request.method === "POST") {
      const name =
        decodeHeader(request.headers.get("x-file-name")) || url.searchParams.get("name") || "upload.bin";
      const mime = request.headers.get("content-type") || "application/octet-stream";
      const sessionId = url.searchParams.get("sessionId") ?? undefined;
      const bytes = new Uint8Array(await request.arrayBuffer());
      try {
        return Response.json(await stub.uploadFile(name, mime, bytes, sessionId), { status: 201 });
      } catch (error) {
        const limit = /file_too_large_without_r2_max_(\d+)/.exec(error instanceof Error ? error.message : "");
        if (!limit) throw error;
        return Response.json({ ok: false, error: "file_too_large", limit: Number(limit[1]) }, { status: 413 });
      }
    }

    if (url.pathname.startsWith("/api/files/") && (request.method === "GET" || request.method === "HEAD")) {
      let fileId: string;
      try {
        fileId = decodeURIComponent(url.pathname.slice("/api/files/".length));
      } catch {
        return Response.json({ ok: false, error: "invalid_id" }, { status: 400 });
      }
      const found = await stub.getFile(fileId);
      if (!found) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
      const total = found.bytes.byteLength;
      const baseHeaders: Record<string, string> = {
        "content-type": found.meta.mime,
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=31536000, immutable",
        "x-file-size": String(total),
        "content-disposition": inlineDisposition(found.meta.name),
        "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
        "x-content-type-options": "nosniff",
      };
      const rangeHeader = request.method === "GET" ? request.headers.get("range") : null;
      if (rangeHeader !== null) {
        const parsedRange = parseByteRange(rangeHeader, total);
        if (parsedRange.kind === "unsatisfiable") {
          return new Response(null, {
            status: 416,
            headers: {
              ...baseHeaders,
              "content-range": `bytes */${total}`,
            },
          });
        }
        if (parsedRange.kind === "range") {
          const slice = found.bytes.subarray(parsedRange.start, parsedRange.end + 1);
          return new Response(slice, {
            status: 206,
            headers: {
              ...baseHeaders,
              "content-range": `bytes ${parsedRange.start}-${parsedRange.end}/${total}`,
              "content-length": String(slice.byteLength),
            },
          });
        }
      }
      // HEAD answers the viewer's size chip without the bytes. A file never changes under its id, so the browser keeps
      // it: the card, the viewer and every reload after read it from cache instead of the network.
      return new Response(request.method === "HEAD" ? null : found.bytes, {
        headers: {
          ...baseHeaders,
          "content-length": String(total),
        },
      });
    }

    if (url.pathname.startsWith("/api/visuals/") && request.method === "GET") {
      let visualId: string;
      try {
        visualId = decodeURIComponent(url.pathname.slice("/api/visuals/".length));
      } catch {
        return Response.json({ ok: false, error: "invalid_id" }, { status: 400 });
      }
      const rendered = await stub.renderHtmlVisual(visualId, url.origin);
      if (!rendered) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
      const versioned = url.searchParams.has("v");
      return new Response(rendered.document, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": versioned ? "private, max-age=31536000, immutable" : "private, no-cache",
          "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-downloads",
          "x-content-type-options": "nosniff",
        },
      });
    }

    if (url.pathname === "/api/skills" && request.method === "GET") {
      return Response.json({ skills: await stub.listSkills() });
    }

    if (url.pathname === "/api/skills" && request.method === "POST") {
      const parsed = await parseJsonBody(request, HttpBodies.skillUpsert);
      if (!parsed.ok) return parsed.response;
      return Response.json(await stub.upsertSkill(parsed.value), { status: 201 });
    }

    if (url.pathname === "/api/mcp/oauth" && request.method === "POST") {
      const parsed = await parseJsonBody(request, HttpBodies.mcpOAuth);
      if (!parsed.ok) return parsed.response;
      return Response.json(
        await stub.connectMcpOAuth(parsed.value.name, parsed.value.url, url.origin),
      );
    }

    if (url.pathname === "/api/mcp/registry" && request.method === "GET") {
      const query = url.searchParams.get("q") ?? "";
      const cursor = url.searchParams.get("cursor") ?? undefined;
      return Response.json(await searchMcpRegistry(query, cursor));
    }

    if (url.pathname === "/api/mcp/grants" && request.method === "GET") {
      return Response.json({ grants: await stub.oauthListGrants(auth.owner) });
    }

    const revokeGrantMatch = url.pathname.match(/^\/api\/mcp\/grants\/([^/]+)$/);
    if (revokeGrantMatch && request.method === "DELETE") {
      return Response.json({
        revoked: await stub.oauthRevokeGrant(auth.owner, decodeURIComponent(revokeGrantMatch[1]!)),
      });
    }

    if (url.pathname === "/api/codemode" && request.method === "POST") {
      const parsed = await parseJsonBody(request, HttpBodies.codemode);
      if (!parsed.ok) return parsed.response;
      return Response.json(await stub.runCodemode(parsed.value.code, parsed.value.params));
    }

    if (url.pathname === "/api/openui/tool" && request.method === "POST") {
      const MAX_OPENUI_TOOL_BYTES = 64 * 1024;
      const declaredLen = Number(request.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLen) && declaredLen > MAX_OPENUI_TOOL_BYTES) {
        return Response.json({ ok: false, error: "payload_too_large" }, { status: 413 });
      }
      const rawBytes = await readCapped(request, MAX_OPENUI_TOOL_BYTES);
      if (!rawBytes) {
        return Response.json({ ok: false, error: "payload_too_large" }, { status: 413 });
      }
      const parsed = await parseJsonBody(
        new Request(request.url, { method: "POST", body: rawBytes, headers: { "content-type": "application/json" } }),
        HttpBodies.openuiTool,
      );
      if (!parsed.ok) return parsed.response;
      const result = await stub.callOpenUITool(
        parsed.value.tool,
        parsed.value.args ?? {},
        parsed.value.readOnly === true,
      );
      return new Response(result.bodyJson, {
        status: result.status,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }

    if (url.pathname.startsWith("/api/sessions/") && request.method === "PATCH") {
      let sessionId: string;
      try {
        sessionId = decodeURIComponent(url.pathname.slice("/api/sessions/".length));
      } catch {
        return Response.json({ ok: false, error: "invalid_id" }, { status: 400 });
      }
      const parsed = await parseJsonBody(request, HttpBodies.sessionConfigure);
      if (!parsed.ok) return parsed.response;
      return Response.json(await stub.configureSession(sessionId, parsed.value));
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
