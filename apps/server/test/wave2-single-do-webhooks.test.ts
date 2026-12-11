import { describe, expect, it } from "vitest";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import { freshGuards, testSeed } from "./support/domain.js";
import { env, runInDurableObject, SELF } from "cloudflare:test";
import type { MCPClientManager } from "agents/mcp/client";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { classifyAppFailure, McpHub } from "../src/mcp/hub.js";
import { sha256Base64Url } from "../src/lib/crypto.js";
import { Vault } from "../src/storage/Vault.js";
import { signHmacSha256 } from "../src/security/webhook-auth.js";

const testEnv = env as unknown as Env;

describe("Workstream W8: Single-DO OAuth, Durable Webhooks Registry & MCP Error Polish", () => {
  it("runs inbound OAuth DCR, PKCE, token issuance, /mcp, and /api/mcp/grants 100% inside TockDO with no OAUTH_STORE binding", async () => {
    expect("OAUTH_STORE" in (env as Record<string, unknown>)).toBe(false);

    const owner = "w8-single-do-oauth@test";
    const regRes = await SELF.fetch("https://kiko.local/oauth/register", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-kiko-owner": owner,
      },
      body: JSON.stringify({
        client_name: "Wave2 Local Client",
        redirect_uris: ["https://client.example/cb"],
      }),
    });
    expect(regRes.status).toBe(201);
    const { client_id } = (await regRes.json()) as { client_id: string };

    const verifier = "wave2-single-do-pkce-verifier-0123456789abcdef";
    const challenge = await sha256Base64Url(verifier);

    const consentRes = await SELF.fetch(
      `https://kiko.local/oauth/authorize?client_id=${encodeURIComponent(client_id)}&redirect_uri=${encodeURIComponent("https://client.example/cb")}&code_challenge=${encodeURIComponent(challenge)}&scope=read&state=st1`,
      { headers: { "x-kiko-owner": owner } },
    );
    expect(consentRes.status).toBe(200);
    const consentHtml = await consentRes.text();
    expect(consentHtml).toContain("Wave2 Local Client");
    const csrfToken = /name="csrf_token" value="([^"]+)"/.exec(consentHtml)?.[1] ?? "";

    const form = new FormData();
    form.set("csrf_token", csrfToken);
    form.set("client_id", client_id);
    form.set("redirect_uri", "https://client.example/cb");
    form.set("state", "st1");
    form.set("code_challenge", challenge);
    form.set("scope", "read");
    form.set("decision", "approve");

    const authRes = await SELF.fetch("https://kiko.local/oauth/authorize", {
      method: "POST",
      headers: { "x-kiko-owner": owner },
      body: form,
      redirect: "manual",
    });
    expect(authRes.status).toBe(302);
    const code = new URL(authRes.headers.get("location")!).searchParams.get("code")!;
    expect(code).toBeTruthy();

    const tokRes = await SELF.fetch("https://kiko.local/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        client_id,
        redirect_uri: "https://client.example/cb",
        code_verifier: verifier,
      }),
    });
    expect(tokRes.status).toBe(200);
    const { access_token, scope } = (await tokRes.json()) as {
      access_token: string;
      scope: string;
    };
    expect(scope).toBe("read");

    const mcpRes = await SELF.fetch("https://kiko.local/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${access_token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_channels", arguments: {} },
      }),
    });
    expect(mcpRes.status).toBe(200);
    const mcpBody = (await mcpRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(mcpBody.result.content[0]!.text)).toBeInstanceOf(Array);

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(owner));
    await runInDurableObject(stub, (_instance, state) => {
      const clientRow = state.storage.sql
        .exec<{ client_id: string }>(`SELECT client_id FROM oauth_clients`)
        .one();
      const tokenRow = state.storage.sql
        .exec<{ client_id: string }>(`SELECT client_id FROM oauth_tokens WHERE owner = ?`, owner)
        .one();
      expect(tokenRow.client_id).toBe(clientRow.client_id);
    });

    const grantsRes = await SELF.fetch("https://kiko.local/api/mcp/grants", {
      headers: { "x-kiko-owner": owner },
    });
    expect(grantsRes.status).toBe(200);
    const { grants } = (await grantsRes.json()) as {
      grants: Array<{ id: string; label: string; scope: string; owner: string }>;
    };
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      label: "Wave2 Local Client",
      scope: "read",
      owner,
    });

    const shortPrefixRes = await SELF.fetch(
      `https://kiko.local/api/mcp/grants/${encodeURIComponent(grants[0]!.id.slice(0, 4))}`,
      {
        method: "DELETE",
        headers: { "x-kiko-owner": owner },
      },
    );
    expect(shortPrefixRes.status).toBe(200);
    expect(await shortPrefixRes.json()).toEqual({ revoked: false });

    const revokeRes = await SELF.fetch(
      `https://kiko.local/api/mcp/grants/${encodeURIComponent(grants[0]!.id)}`,
      {
        method: "DELETE",
        headers: { "x-kiko-owner": owner },
      },
    );
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toEqual({ revoked: true });

    const afterRevokeRes = await SELF.fetch("https://kiko.local/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    expect(afterRevokeRes.status).toBe(401);

    const tamperedRes = await SELF.fetch("https://kiko.local/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer kiko_t_ZmFrZQ.invalidsig",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
    });
    expect(tamperedRes.status).toBe(401);
  });

  it("supports durable tock_webhooks CRUD, automatic secret/filter/channel resolution, and disabled rejection", async () => {
    const owner = "w8-webhooks-registry@test";
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(owner));
    const customSecret = "stripe-custom-signing-secret-888";
    await stub.setSecret("stripe_billing_secret", customSecret);

    const channels = await stub.listChannelsForMcp();
    const defaultChannelId = channels[0]!.id;

    await stub.runCodemode(
      `await kiko.fsWrite("/workspace/scripts/stripe-paid.ts", ${JSON.stringify(
        `if (payload.type !== "invoice.paid") return { pass: false };
         return { pass: true, summary: "Paid $" + payload.amount };`,
      )});`,
    );
    await stub.runCodemode(
      `await kiko.fsWrite("/workspace/scripts/override-pass.ts", 'return { pass: true, summary: "Overridden" };');`,
    );

    const created = await stub.upsertWebhook({
      id: "stripe-billing",
      name: "Stripe Billing",
      secretName: "stripe_billing_secret",
      filterScript: "stripe-paid",
      channelId: defaultChannelId,
      enabled: true,
    });
    expect(created).toMatchObject({
      id: "stripe-billing",
      name: "Stripe Billing",
      secretName: "stripe_billing_secret",
      filterScript: "stripe-paid",
      channelId: defaultChannelId,
      enabled: true,
    });

    const listed = await stub.listWebhooks();
    expect(listed.map((h) => h.id)).toEqual(["stripe-billing"]);

    const skipped = await stub.handleWebhook(
      "stripe-billing",
      customSecret,
      { type: "customer.created" },
      undefined,
      undefined,
      { deliveryId: "st-deliv-1" },
    );
    expect(skipped).toEqual({ accepted: true, filtered: true });

    const matched = await stub.handleWebhook(
      "stripe-billing",
      customSecret,
      { type: "invoice.paid", amount: 99 },
      undefined,
      undefined,
      { deliveryId: "st-deliv-2" },
    );
    expect(matched).toEqual({
      accepted: true,
      filtered: false,
      channelId: defaultChannelId,
    });

    const overridden = await stub.handleWebhook(
      "stripe-billing",
      customSecret,
      { type: "customer.created" },
      "override-pass",
      "explicit-channel",
      { deliveryId: "st-deliv-3" },
    );
    expect(overridden).toEqual({
      accepted: true,
      filtered: false,
      channelId: "explicit-channel",
    });

    const httpBody = JSON.stringify({ type: "invoice.paid", amount: 150 });
    const httpSig = `t=1700000000,v1=${await signHmacSha256(customSecret, `1700000000.${httpBody}`, "hex")}`;
    const httpRes = await SELF.fetch(
      `https://kiko.local/api/hooks/stripe-billing?owner=${encodeURIComponent(owner)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": httpSig,
          "x-delivery-id": "st-http-001",
        },
        body: httpBody,
      },
    );
    expect(httpRes.status).toBe(202);
    expect(await httpRes.json()).toEqual({
      accepted: true,
      queued: true,
      deliveryId: "st-http-001",
    });

    const disabledHook = await stub.upsertWebhook({
      id: "stripe-billing",
      enabled: false,
    });
    expect(disabledHook.enabled).toBe(false);
    expect(disabledHook.secretName).toBe("stripe_billing_secret");
    expect(disabledHook.filterScript).toBe("stripe-paid");

    const disabledRpc = await stub.handleWebhook(
      "stripe-billing",
      customSecret,
      { type: "invoice.paid", amount: 200 },
      undefined,
      undefined,
      { deliveryId: "st-deliv-disabled" },
    );
    expect(disabledRpc).toEqual({
      accepted: false,
      code: "webhook_disabled",
      reason: "webhook_disabled:stripe-billing",
    });

    const disabledHttp = await SELF.fetch(
      `https://kiko.local/api/hooks/stripe-billing?owner=${encodeURIComponent(owner)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": httpSig,
          "x-delivery-id": "st-http-disabled",
        },
        body: httpBody,
      },
    );
    expect(disabledHttp.status).toBe(403);
    expect(await disabledHttp.json()).toEqual({
      accepted: false,
      code: "webhook_disabled",
      reason: "webhook_disabled:stripe-billing",
    });

    expect(await stub.deleteWebhook("stripe-billing")).toBe(true);
    expect(await stub.deleteWebhook("stripe-billing")).toBe(false);
    expect(await stub.listWebhooks()).toEqual([]);
  });

  it("emits structured mcp_auth_expired and mcp_rate_limited recovery errors from McpHub.callTool", async () => {
    expect(classifyAppFailure("HTTP 401 Unauthorized")).toBe("auth");
    expect(classifyAppFailure("auth_expired: refresh token revoked")).toBe("auth");
    expect(classifyAppFailure("HTTP 429 Too Many Requests")).toBe("rate_limited");
    expect(classifyAppFailure("Rate limit exceeded, Retry-After: 30")).toBe("rate_limited");

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w8-mcp-errors@test"));
    await stub.upsertMcpServer("linear", "https://linear.example.com/mcp");

    await runInDurableObject(stub, async (_instance, state) => {
      const serverRow = state.storage.sql
        .exec<{ id: string; manager_server_id: string | null }>(
          `SELECT id, manager_server_id FROM tock_mcp_servers WHERE name = ?`,
          "linear",
        )
        .one();
      const serverId = serverRow.manager_server_id ?? serverRow.id;
      let nextBehavior: () => Promise<unknown> = async () => ({ content: [] });

      const fakeManager = {
        waitForConnections: async () => {},
        removeServer: async () => {},
        mcpConnections: {
          [serverId]: { connectionState: "ready" },
        },
        callTool: async () => nextBehavior(),
      } as unknown as MCPClientManager;

      const domain = makeDomainRuntime(testSeed({ ctx: state, env: testEnv }));
      const hub = new McpHub(
        domain,
        state.storage,
        domain.runSync(Vault),
        freshGuards(),
        fakeManager,
      );

      nextBehavior = async () => {
        throw new Error("401 invalid_token: access token expired");
      };
      await expect(hub.callTool("linear", "list_issues", {})).rejects.toThrow(
        "mcp_auth_expired:linear:reconnect_required",
      );
      expect(hub.listServers().find((s) => s.name === "linear")?.lastFailureKind).toBe("auth");

      nextBehavior = async () => {
        throw new Error("429 Too Many Requests: rate limit exceeded");
      };
      await expect(hub.callTool("linear", "list_issues", {})).rejects.toThrow(
        "mcp_rate_limited:linear:retry_later",
      );
      expect(hub.listServers().find((s) => s.name === "linear")?.lastFailureKind).toBe("rate_limited");

      nextBehavior = async () => ({
        isError: true,
        content: [{ type: "text", text: "Quota exceeded — rate limited" }],
      });
      await expect(hub.callTool("linear", "list_issues", {})).rejects.toThrow(
        "mcp_rate_limited:linear:retry_later",
      );

      nextBehavior = async () => ({
        isError: true,
        content: [{ type: "text", text: "Token has expired; please reauth" }],
      });
      await expect(hub.callTool("linear", "list_issues", {})).rejects.toThrow(
        "mcp_auth_expired:linear:reconnect_required",
      );
    });
  });

  it("omits tock_mcp_event_watches from canonical TockDO schema while creating OAuth and webhook tables", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w8-schema-check@test"));
    await runInDurableObject(stub, (_instance, state) => {
      const tables = new Set(
        state.storage.sql
          .exec<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`)
          .toArray()
          .map((row) => row.name),
      );
      expect(tables.has("tock_mcp_event_watches")).toBe(false);
      expect(tables.has("tock_webhooks")).toBe(true);
      expect(tables.has("oauth_clients")).toBe(true);
      expect(tables.has("oauth_codes")).toBe(true);
      expect(tables.has("oauth_tokens")).toBe(true);
    });
  });
});
