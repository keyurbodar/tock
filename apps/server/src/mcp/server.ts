import { authenticateRequest, resolveRequestOwner } from "../auth/auth.js";
import type { WorkerEnv as Env } from "../worker-env.js";
import { signOAuthEnvelope, verifyOAuthEnvelope, type McpScope } from "./oauth-store.js";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface ToolDef {
  name: string;
  description: string;
  scope: McpScope;
  inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: readonly ToolDef[] = [
  {
    name: "list_channels",
    description: "List the owner's Tock channels with titles, previews, and unread status.",
    scope: "read",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "search_memory",
    description: "Search the owner's global and channel-scoped long-term memory.",
    scope: "read",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number" },
        channelId: { type: "string" },
      },
      required: ["query"],
    },
  },
  {
    name: "read_workspace_file",
    description: "Read a file from the owner's /workspace durable filesystem.",
    scope: "read",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  {
    name: "send_channel_message",
    description: "Send a message to a Tock channel and return the assistant reply.",
    scope: "write",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        channelId: { type: "string" },
      },
      required: ["text"],
    },
  },
  {
    name: "trigger_routine",
    description: "Trigger a saved Tock routine immediately.",
    scope: "write",
    inputSchema: {
      type: "object",
      properties: { routineId: { type: "string" } },
      required: ["routineId"],
    },
  },
];

function tockStub(env: Env, owner: string) {
  return env.TOCK_DO.get(env.TOCK_DO.idFromName(owner));
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function rpcOk(id: string | number | null | undefined, result: unknown): Response {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, result });
}

function rpcErr(id: string | number | null | undefined, code: number, message: string): Response {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

export async function handleInboundMcpRequest(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const origin = url.origin;
  const signingKey = env.VAULT_MASTER_KEY ?? "";

  if (url.pathname === "/.well-known/oauth-protected-resource" && request.method === "GET") {
    return Response.json({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      scopes_supported: ["read", "write"],
      bearer_methods_supported: ["header"],
    });
  }

  if (url.pathname === "/.well-known/oauth-authorization-server" && request.method === "GET") {
    return Response.json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["read", "write"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  }

  if (url.pathname === "/oauth/register" && request.method === "POST") {
    if (!signingKey.trim()) {
      return Response.json({ error: "oauth_not_configured" }, { status: 503 });
    }
    const body = (await request.json().catch(() => null)) as {
      client_name?: string;
      redirect_uris?: string[];
    } | null;
    if (!body?.redirect_uris?.length) {
      return Response.json({ error: "invalid_client_metadata" }, { status: 400 });
    }
    const owner = resolveRequestOwner(request, env);
    try {
      const client = await tockStub(env, owner).oauthRegisterClient({
        clientName: body.client_name ?? "MCP Client",
        redirectUris: body.redirect_uris,
      });
      const routedClientId = await signOAuthEnvelope("client", owner, client.clientId, signingKey);
      return Response.json(
        {
          client_id: routedClientId,
          client_name: client.clientName,
          redirect_uris: client.redirectUris,
          token_endpoint_auth_method: "none",
        },
        { status: 201 },
      );
    } catch (err) {
      return Response.json(
        {
          error: "invalid_client_metadata",
          error_description: err instanceof Error ? err.message : String(err),
        },
        { status: 400 },
      );
    }
  }

  if (url.pathname === "/oauth/authorize") {
    if (!signingKey.trim()) {
      return Response.json({ error: "oauth_not_configured" }, { status: 503 });
    }
    const auth = await authenticateRequest(request, env);
    if (!auth.ok) {
      return Response.json({ error: "unauthorized", reason: auth.reason }, { status: 401 });
    }
    if (request.method === "GET") {
      const clientId = url.searchParams.get("client_id") ?? "";
      const redirectUri = url.searchParams.get("redirect_uri") ?? "";
      const state = url.searchParams.get("state") ?? "";
      const codeChallenge = url.searchParams.get("code_challenge") ?? "";
      const scope: McpScope = (url.searchParams.get("scope") ?? "read").includes("write")
        ? "write"
        : "read";
      const clientRef = await verifyOAuthEnvelope("client", clientId, signingKey);
      const client = clientRef
        ? await tockStub(env, clientRef.owner).oauthGetClient(clientRef.value)
        : null;
      if (!client || !client.redirectUris.includes(redirectUri) || !codeChallenge) {
        return new Response("Invalid OAuth authorization request", { status: 400 });
      }
      const html = `<!doctype html><html><body style="font-family:system-ui;max-width:420px;margin:48px auto;padding:16px">
        <h2>Authorize ${escapeHtml(client.clientName)}</h2>
        <p>Grant <strong>${escapeHtml(scope)}</strong> access to your Tock workspace (${escapeHtml(auth.owner)})?</p>
        <form method="POST" action="/oauth/authorize">
          <input type="hidden" name="client_id" value="${escapeHtml(clientId)}" />
          <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />
          <input type="hidden" name="state" value="${escapeHtml(state)}" />
          <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}" />
          <input type="hidden" name="scope" value="${escapeHtml(scope)}" />
          <button type="submit" name="decision" value="approve">Approve</button>
          <button type="submit" name="decision" value="deny">Deny</button>
        </form></body></html>`;
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (request.method === "POST") {
      const form = await request.formData();
      const clientId = String(form.get("client_id") ?? "");
      const redirectUri = String(form.get("redirect_uri") ?? "");
      const state = String(form.get("state") ?? "");
      const codeChallenge = String(form.get("code_challenge") ?? "");
      const scope: McpScope = String(form.get("scope") ?? "read") === "write" ? "write" : "read";
      const decision = String(form.get("decision") ?? "deny");
      const clientRef = await verifyOAuthEnvelope("client", clientId, signingKey);
      const client = clientRef
        ? await tockStub(env, clientRef.owner).oauthGetClient(clientRef.value)
        : null;
      if (!client || !clientRef || !client.redirectUris.includes(redirectUri)) {
        return new Response("Invalid client or redirect_uri", { status: 400 });
      }
      const target = new URL(redirectUri);
      if (decision !== "approve") {
        target.searchParams.set("error", "access_denied");
        if (state) target.searchParams.set("state", state);
        return Response.redirect(target.toString(), 302);
      }
      const rawCode = await tockStub(env, auth.owner).oauthIssueCode({
        clientId: clientRef.value,
        owner: auth.owner,
        redirectUri,
        codeChallenge,
        scope,
        label: client.clientName,
      });
      const routedCode = await signOAuthEnvelope("code", auth.owner, rawCode, signingKey);
      target.searchParams.set("code", routedCode);
      if (state) target.searchParams.set("state", state);
      return Response.redirect(target.toString(), 302);
    }
  }

  if (url.pathname === "/oauth/token" && request.method === "POST") {
    if (!signingKey.trim()) {
      return Response.json({ error: "oauth_not_configured" }, { status: 503 });
    }
    const ct = request.headers.get("content-type") ?? "";
    let params: Record<string, string> = {};
    if (ct.includes("application/json")) {
      params = (await request.json().catch(() => ({}))) as Record<string, string>;
    } else {
      const fd = await request.formData().catch(() => null);
      if (fd) {
        for (const [k, v] of fd.entries()) params[k] = String(v);
      }
    }
    if (params.grant_type !== "authorization_code") {
      return Response.json({ error: "unsupported_grant_type" }, { status: 400 });
    }
    const [codeRef, clientRef] = await Promise.all([
      verifyOAuthEnvelope("code", params.code ?? "", signingKey),
      verifyOAuthEnvelope("client", params.client_id ?? "", signingKey),
    ]);
    if (!codeRef || !clientRef) {
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    const res = await tockStub(env, codeRef.owner).oauthExchangeCode({
      code: codeRef.value,
      clientId: clientRef.value,
      redirectUri: params.redirect_uri ?? "",
      codeVerifier: params.code_verifier ?? "",
    });
    if (!res.ok) {
      return Response.json({ error: res.error }, { status: 400 });
    }
    const routedToken = await signOAuthEnvelope("token", res.owner, res.accessToken, signingKey);
    return Response.json({
      access_token: routedToken,
      token_type: "Bearer",
      expires_in: res.expiresIn,
      scope: res.scope,
    });
  }

  if (url.pathname === "/mcp") {
    if (!signingKey.trim()) {
      return Response.json({ error: "mcp_not_configured" }, { status: 503 });
    }
    const authHeader = request.headers.get("authorization") ?? "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const tokenRef = token ? await verifyOAuthEnvelope("token", token, signingKey) : null;
    const stub = tokenRef ? tockStub(env, tokenRef.owner) : null;
    const grant = stub && tokenRef ? await stub.oauthVerifyToken(tokenRef.value) : null;
    if (!grant || !stub || !tokenRef || grant.owner !== tokenRef.owner) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: {
          "content-type": "application/json",
          "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
        },
      });
    }
    if (request.method !== "POST") {
      return new Response(null, { status: 405 });
    }
    const body = (await request.json().catch(() => null)) as JsonRpcRequest | null;
    if (!body?.method) {
      return rpcErr(body?.id, -32600, "Invalid Request");
    }
    if (body.method === "initialize") {
      return rpcOk(body.id, {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "tock", version: "0.2.0" },
      });
    }
    if (body.method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    }
    const visibleTools = MCP_TOOLS.filter(
      (t) => grant.scope === "write" || t.scope === "read",
    );
    if (body.method === "tools/list") {
      return rpcOk(body.id, {
        tools: visibleTools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: t.scope === "read" },
        })),
      });
    }
    if (body.method === "tools/call") {
      const name = String(body.params?.name ?? "");
      const args = (body.params?.arguments ?? {}) as Record<string, unknown>;
      const tool = visibleTools.find((t) => t.name === name);
      if (!tool) return rpcErr(body.id, -32601, `Unknown or forbidden tool: ${name}`);
      try {
        let out: unknown;
        switch (name) {
          case "list_channels":
            out = await stub.listChannelsForMcp();
            break;
          case "search_memory":
            out = await stub.searchMemory(
              String(args.query ?? ""),
              typeof args.limit === "number" ? args.limit : 6,
              typeof args.channelId === "string" ? args.channelId : undefined,
            );
            break;
          case "read_workspace_file":
            out = await stub.readWorkspaceFile(String(args.path ?? ""));
            break;
          case "send_channel_message":
            out = await stub.sendChannelMessageForMcp(
              String(args.text ?? ""),
              typeof args.channelId === "string" ? args.channelId : undefined,
            );
            break;
          case "trigger_routine":
            out = await stub.triggerRoutineNow(String(args.routineId ?? ""));
            break;
        }
        return rpcOk(body.id, {
          content: [{ type: "text", text: JSON.stringify(out) }],
        });
      } catch (err) {
        return rpcOk(body.id, {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        });
      }
    }
    return rpcErr(body.id, -32601, `Method not found: ${body.method}`);
  }

  return null;
}
