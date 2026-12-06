import { describe, expect, it } from "vitest";
import { env, runInDurableObject, SELF } from "cloudflare:test";
import worker from "../src/index.js";
import type { Env } from "../src/types.js";
import {
  isToolAllowed,
  MAX_EVENT_POLL_INTERVAL_S,
  McpHub,
  MIN_EVENT_POLL_INTERVAL_S,
  nextEventPollIntervalSeconds,
  type McpToolDef,
} from "../src/mcp/mcp.js";
import {
  extractDeliveryId,
  signHmacSha256,
  verifyEdgeWebhookRequest,
  verifyWebhookAuth,
} from "../src/webhooks/verify.js";
import { WebhookStore } from "../src/webhooks/store.js";
import { Vault } from "../src/secrets/vault.js";
import { ExecutionGuards } from "../src/runtime/guards.js";
import { createTockExtension } from "../src/runtime/tools.js";
import type { MCPClientManager } from "agents/mcp/client";

const testEnv = env as unknown as Env;

function makeToolInput(name: string, description: string, readOnly = true) {
  return {
    name,
    description,
    inputSchemaJson: JSON.stringify({
      type: "object",
      properties: {
        id: { type: "string", description: `Identifier for ${name}` },
      },
      required: ["id"],
    }),
    readOnly,
  };
}

function makeTool(serverName: string, name: string, description: string, readOnly = true): McpToolDef {
  return {
    serverName,
    name,
    description,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: `Identifier for ${name}` },
      },
      required: ["id"],
    },
    readOnly,
  };
}

async function createWriteMcpToken(owner: string): Promise<string> {
  const regRes = await SELF.fetch("https://tock.local/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Test Write MCP Client",
      redirect_uris: ["https://client.example/cb"],
    }),
  });
  expect(regRes.status).toBe(201);
  const { client_id } = (await regRes.json()) as { client_id: string };

  const verifier = "pkce-verifier-write-scope-0123456789abcdef";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const form = new FormData();
  form.set("client_id", client_id);
  form.set("redirect_uri", "https://client.example/cb");
  form.set("code_challenge", challenge);
  form.set("scope", "write");
  form.set("decision", "approve");

  const authRes = await SELF.fetch("https://tock.local/oauth/authorize", {
    method: "POST",
    headers: { "x-tock-owner": owner },
    body: form,
    redirect: "manual",
  });
  expect(authRes.status).toBe(302);
  const code = new URL(authRes.headers.get("location")!).searchParams.get("code")!;

  const tokRes = await SELF.fetch("https://tock.local/oauth/token", {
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
  const { access_token } = (await tokRes.json()) as { access_token: string };
  return access_token;
}

describe("Workstream 4: Generic MCP Engine + Edge-Verified Push Webhooks", () => {
  it("indexes 100+ MCP tools in FTS5 and returns progressive compact matches + top schemas", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-fts@test"));
    await stub.upsertMcpServer("crm", "https://crm.example.com/mcp");
    await stub.upsertMcpServer("router", "https://router.example.com/mcp");

    const crmTools = [];
    for (let i = 0; i < 95; i++) {
      crmTools.push(
        makeToolInput(`contact_action_${i}`, `Manage generic customer contact record number ${i}`),
      );
    }
    crmTools.push(
      makeToolInput("invoice_create", "Create a new customer billing invoice", false),
      makeToolInput("invoice_refund", "Issue a partial or full refund for a paid invoice", false),
      makeToolInput("invoice_list", "List customer invoices and payment status", true),
      makeToolInput("invoice_void", "Void an unpaid draft invoice", false),
      makeToolInput("invoice_get", "Fetch details of a single invoice by id", true),
      makeToolInput("invoice_export_pdf", "Export an invoice document as PDF", true),
    );
    await stub.indexMcpTools("crm", crmTools);

    const routerTools = [
      makeToolInput("search_actions", "Search available meta actions", true),
      makeToolInput("execute_action", "Execute a selected meta action", false),
      makeToolInput("list_connections", "List active external connections", true),
    ];
    await stub.indexMcpTools("router", routerTools);

    const searchRes = await stub.searchMcpTools("invoice refund", { limit: 3 });
    expect(searchRes.matches.length).toBeGreaterThanOrEqual(6);
    expect(searchRes.tools).toHaveLength(3);
    expect(searchRes.tools[0]?.name).toBe("invoice_refund");
    expect(JSON.parse(searchRes.tools[0]!.inputSchemaJson)).toHaveProperty("properties");

    const scopedRes = await stub.searchMcpTools("meta action", { serverName: "router", limit: 5 });
    expect(scopedRes.matches.every((m) => m.serverName === "router")).toBe(true);
    expect(scopedRes.tools.map((t) => t.name)).toContain("search_actions");
  });

  it("enforces generic per-server allowTools and denyTools in discovery, FTS5, and callTool", async () => {
    expect(isToolAllowed("issue_list", { allowTools: ["issue_*"], denyTools: ["issue_delete"] })).toBe(true);
    expect(isToolAllowed("issue_delete", { allowTools: ["issue_*"], denyTools: ["issue_delete"] })).toBe(false);
    expect(isToolAllowed("billing_charge", { allowTools: ["issue_*"] })).toBe(false);

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-policy@test"));
    await stub.upsertMcpServer("tracker", "https://tracker.example.com/mcp", {}, "headers", {
      allowTools: ["issue_*", "search_docs"],
      denyTools: ["issue_delete", "*_admin"],
    });

    const { indexed } = await stub.indexMcpTools("tracker", [
      makeToolInput("issue_list", "List project issues", true),
      makeToolInput("issue_create", "Create a new issue", false),
      makeToolInput("issue_delete", "Permanently delete an issue", false),
      makeToolInput("issue_admin", "Administer issue permissions", false),
      makeToolInput("search_docs", "Search workspace documentation", true),
      makeToolInput("billing_charge", "Charge a credit card", false),
    ]);

    expect([...indexed].sort()).toEqual(["issue_create", "issue_list", "search_docs"]);

    const searchDelete = await stub.searchMcpTools("delete permanently");
    expect(searchDelete.matches.map((m) => m.name)).not.toContain("issue_delete");

    const searchBilling = await stub.searchMcpTools("billing charge");
    expect(searchBilling.matches.map((m) => m.name)).not.toContain("billing_charge");

    const blockedDelete = await stub.runCodemode(
      `return await tock.callMcp("tracker", "issue_delete", {});`,
    );
    expect(blockedDelete.ok).toBe(false);
    expect(blockedDelete.error).toContain("mcp_tool_blocked:tracker/issue_delete");

    const blockedBilling = await stub.runCodemode(
      `return await tock.callMcp("tracker", "billing_charge", {});`,
    );
    expect(blockedBilling.ok).toBe(false);
    expect(blockedBilling.error).toContain("mcp_tool_blocked:tracker/billing_charge");

    await stub.upsertMcpServer("tracker", "https://tracker.example.com/mcp", {}, "headers", {
      allowTools: ["issue_list"],
      denyTools: null,
    });
    const afterNarrow = await stub.searchMcpTools("search workspace documentation", { serverName: "tracker" });
    expect(afterNarrow.matches).toHaveLength(0);
    const blockedCreate = await stub.runCodemode(
      `return await tock.callMcp("tracker", "issue_create", {});`,
    );
    expect(blockedCreate.ok).toBe(false);
    expect(blockedCreate.error).toContain("mcp_tool_blocked:tracker/issue_create");
  });

  it("supports mcp_discover progressive modes (list, compact >10, full <=10, FTS query)", async () => {
    const mockToolsByServer = new Map<string, McpToolDef[]>();
    const largeTools = Array.from({ length: 15 }, (_, i) =>
      makeTool("big", `tool_${i}`, `Line one for tool ${i}\nLine two detail`),
    );
    const smallTools = [
      makeTool("small", "meta_search", "Search tools"),
      makeTool("small", "meta_run", "Run tool", false),
    ];
    mockToolsByServer.set("big", largeTools);
    mockToolsByServer.set("small", smallTools);

    const fakeMcp = {
      listServers: () => [
        { name: "big", url: "https://big.example/mcp", authMode: "headers", enabled: true, toolCount: 15 },
        { name: "small", url: "https://small.example/mcp", authMode: "headers", enabled: true, toolCount: 2 },
      ],
      countIndexedTools: (s?: string) => (s ? (mockToolsByServer.get(s)?.length ?? 0) : 17),
      discoverTools: async (s: string) => mockToolsByServer.get(s) ?? [],
      searchTools: (query: string, opts?: { serverName?: string; limit?: number }) => {
        const limit = opts?.limit ?? 5;
        const pool = opts?.serverName
          ? (mockToolsByServer.get(opts.serverName) ?? [])
          : [...largeTools, ...smallTools];
        const hits = pool.filter(
          (t) => t.name.includes(query) || t.description.toLowerCase().includes(query.toLowerCase()),
        );
        return {
          matches: hits.map((t) => ({
            serverName: t.serverName,
            name: t.name,
            description: t.description.replace(/\s+/g, " "),
            readOnly: t.readOnly,
          })),
          tools: hits.slice(0, limit),
        };
      },
    };

    const ext = createTockExtension({
      mcp: fakeMcp as unknown as McpHub,
      getChannelForSession: () => undefined,
    } as unknown as Parameters<typeof createTockExtension>[0]);

    const discover = ext.tools?.find((t) => t.name === "mcp_discover");
    expect(discover).toBeDefined();

    const exec = async (args: Record<string, unknown>) => {
      const res = await discover!.execute(
        args as never,
        {} as never,
        {} as never,
      );
      const first = res.output?.[0] as { text: string } | undefined;
      expect(first).toBeDefined();
      return JSON.parse(first!.text) as Record<string, unknown>;
    };

    const listOut = await exec({});
    expect((listOut.servers as Array<{ name: string; toolCount: number }>).map((s) => [s.name, s.toolCount])).toEqual([
      ["big", 15],
      ["small", 2],
    ]);

    const smallOut = await exec({ server: "small" });
    expect(smallOut.mode).toBe("full");
    expect((smallOut.tools as McpToolDef[])[0]).toHaveProperty("inputSchema");

    const bigOut = await exec({ server: "big" });
    expect(bigOut.mode).toBe("compact");
    expect(bigOut.totalTools).toBe(15);
    expect((bigOut.tools as Array<Record<string, unknown>>)[0]).not.toHaveProperty("inputSchema");
    expect(String((bigOut.tools as Array<{ description: string }>)[0]?.description)).not.toContain("\n");

    const queryOut = await exec({ query: "tool_1", limit: 2 });
    expect((queryOut.matches as unknown[]).length).toBeGreaterThan(2);
    expect((queryOut.tools as McpToolDef[]).length).toBe(2);
    expect((queryOut.tools as McpToolDef[])[0]).toHaveProperty("inputSchema");
  });

  it("auto-deletes zero-token async watchers on state change when autoDeleteOnMatch is true", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("routine-autodelete@test"));
    await stub.runCodemode(`await tock.fsWrite("/workspace/job-state.txt", "pending");`);

    const routine = await stub.upsertRoutine({
      name: "Async Job Watcher",
      schedule: "300",
      scheduleType: "interval",
      prompt: "Report completed async job to the user.",
      checkScript: `return await tock.fsRead("/workspace/job-state.txt");`,
      quietIfUnchanged: true,
      enabled: true,
      autoDeleteOnMatch: true,
    });
    expect(routine.autoDeleteOnMatch).toBe(true);

    const r1 = await stub.triggerRoutineNow(routine.id);
    expect(r1).toEqual({ ran: true, skippedUnchanged: true, wokeModel: false });
    expect((await stub.listRoutines()).some((r) => r.id === routine.id)).toBe(true);

    const r2 = await stub.triggerRoutineNow(routine.id);
    expect(r2).toEqual({ ran: true, skippedUnchanged: true, wokeModel: false });
    expect((await stub.listRoutines()).some((r) => r.id === routine.id)).toBe(true);

    await stub.runCodemode(`await tock.fsWrite("/workspace/job-state.txt", "completed:ok");`);
    const r3 = await stub.triggerRoutineNow(routine.id);
    expect(r3).toEqual({ ran: true, skippedUnchanged: false, wokeModel: true });
    expect((await stub.listRoutines()).some((r) => r.id === routine.id)).toBe(false);
  });

  it("enforces minimum 5-minute interval and exponential backoff on opt-in MCP event polling", async () => {
    expect(MIN_EVENT_POLL_INTERVAL_S).toBe(300);
    expect(nextEventPollIntervalSeconds(300, false)).toBe(600);
    expect(nextEventPollIntervalSeconds(600, false)).toBe(1200);
    expect(nextEventPollIntervalSeconds(2400, false)).toBe(MAX_EVENT_POLL_INTERVAL_S);
    expect(nextEventPollIntervalSeconds(2400, true)).toBe(MIN_EVENT_POLL_INTERVAL_S);

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-event-backoff@test"));
    await stub.upsertMcpServer("events-srv", "https://events.example/mcp");

    await runInDurableObject(stub, async (_instance, state) => {
      let nextPollResponse: { events?: unknown[]; cursor?: string } | Error = { events: [] };
      const serverRow = state.storage.sql
        .exec<{ id: string; manager_server_id: string | null }>(
          `SELECT id, manager_server_id FROM tock_mcp_servers WHERE name = ?`,
          "events-srv",
        )
        .one();
      const serverId = serverRow.manager_server_id ?? serverRow.id;
      const fakeManager = {
        waitForConnections: async () => {},
        mcpConnections: {
          [serverId]: {
            connectionState: "ready",
            client: {
              request: async () => {
                if (nextPollResponse instanceof Error) throw nextPollResponse;
                return nextPollResponse;
              },
            },
          },
        },
      } as unknown as MCPClientManager;

      const hub = new McpHub(state.storage, {} as Vault, new ExecutionGuards(), fakeManager);

      const watch = hub.watchEvent({
        serverName: "events-srv",
        channelId: "ch-1",
        eventName: "build.done",
        note: "watch build",
        pollIntervalSeconds: MIN_EVENT_POLL_INTERVAL_S - 1,
      });
      expect(watch.pollIntervalS).toBe(MIN_EVENT_POLL_INTERVAL_S);

      const early = await hub.pollEventWatches(watch.createdAt + 60_000);
      expect(early).toHaveLength(0);
      expect(hub.listEventWatches()[0]?.pollIntervalS).toBe(MIN_EVENT_POLL_INTERVAL_S);

      const t1 = watch.nextPollAt;
      await hub.pollEventWatches(t1);
      const afterEmpty1 = hub.listEventWatches()[0]!;
      expect(afterEmpty1.pollIntervalS).toBe(600);
      expect(hub.nextEventPollDelaySeconds(t1)).toBe(600);

      nextPollResponse = new Error("upstream_503");
      const t2 = afterEmpty1.nextPollAt;
      await hub.pollEventWatches(t2);
      const afterErr = hub.listEventWatches()[0]!;
      expect(afterErr.failures).toBe(1);
      expect(afterErr.pollIntervalS).toBe(1200);

      nextPollResponse = { events: [{ id: "evt-1" }], cursor: "c2" };
      const t3 = afterErr.nextPollAt;
      const deliveries = await hub.pollEventWatches(t3);
      expect(deliveries).toHaveLength(1);
      expect(deliveries[0]?.watch.pollIntervalS).toBe(MIN_EVENT_POLL_INTERVAL_S);
      expect(deliveries[0]?.watch.failures).toBe(0);
      expect(deliveries[0]?.watch.cursor).toBe("c2");
    });
  });

  it("fixes inbound MCP send_channel_message to resolve channelId and fail loudly on unknown channels", async () => {
    const owner = "mcp-channel-fix@test";
    const token = await createWriteMcpToken(owner);

    const badRes = await SELF.fetch("https://tock.local/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "send_channel_message",
          arguments: { text: "hello", channelId: "nonexistent-channel-xyz" },
        },
      }),
    });
    expect(badRes.status).toBe(200);
    const badBody = (await badRes.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    expect(badBody.result.isError).toBe(true);
    expect(badBody.result.content[0]?.text).toContain("unknown_channel:nonexistent-channel-xyz");

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(owner));
    const channelsBefore = await stub.listChannelsForMcp();
    expect(channelsBefore.some((c) => c.id === "nonexistent-channel-xyz")).toBe(false);

    const mainChannelId = channelsBefore[0]!.id;
    const okRes = await SELF.fetch("https://tock.local/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "send_channel_message",
          arguments: { text: "ping from mcp", channelId: mainChannelId },
        },
      }),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    expect(okBody.result.isError).not.toBe(true);
    const parsedOut = JSON.parse(okBody.result.content[0]!.text) as { channelId?: string; status: string };
    expect(parsedOut.channelId).toBe(mainChannelId);
    const channelsAfter = await stub.listChannelsForMcp();
    expect(channelsAfter.length).toBe(channelsBefore.length);
  });

  it("verifies HMAC-SHA256 webhook signatures at the edge with 0 DO calls on rejection", async () => {
    const secret = "edge-hmac-secret-999";
    const bodyStr = JSON.stringify({ event: "push", ref: "refs/heads/main" });
    const bodyBytes = new TextEncoder().encode(bodyStr);

    const ghSig = `sha256=${await signHmacSha256(secret, bodyBytes, "hex")}`;
    expect(
      (await verifyWebhookAuth({ secret, rawBody: bodyBytes, headers: { "x-hub-signature-256": ghSig } })).ok,
    ).toBe(true);
    expect(
      (await verifyWebhookAuth({ secret, rawBody: bodyBytes, headers: { "x-hub-signature-256": "sha256=deadbeef" } })).ok,
    ).toBe(false);

    // Composio / Standard Webhooks (webhook-id + webhook-timestamp + webhook-signature v1,<base64>)
    const whId = "msg_123";
    const whTs = "1700000000";
    const swSig = `v1,${await signHmacSha256(secret, `${whId}.${whTs}.${bodyStr}`, "base64")}`;
    expect(
      (
        await verifyWebhookAuth({
          secret,
          rawBody: bodyBytes,
          headers: { "webhook-id": whId, "webhook-timestamp": whTs, "webhook-signature": swSig },
        })
      ).ok,
    ).toBe(true);

    // Standard Webhooks whsec_<base64> key decoding (Composio / Svix / Clerk)
    const rawKeyBytes = new Uint8Array([11, 22, 33, 44, 55, 66, 77, 88, 99, 101, 112, 123, 134, 145, 156, 167]);
    const whsecSecret = `whsec_${btoa(String.fromCharCode(...rawKeyBytes))}`;
    const whsecSig = `v1,${await signHmacSha256(rawKeyBytes, `${whId}.${whTs}.${bodyStr}`, "base64")}`;
    expect(
      (
        await verifyWebhookAuth({
          secret: whsecSecret,
          rawBody: bodyBytes,
          headers: { "webhook-id": whId, "webhook-timestamp": whTs, "webhook-signature": whsecSig },
        })
      ).ok,
    ).toBe(true);
    const badWhsecSig = `v1,${await signHmacSha256(whsecSecret, `${whId}.${whTs}.${bodyStr}`, "base64")}`;
    expect(
      (
        await verifyWebhookAuth({
          secret: whsecSecret,
          rawBody: bodyBytes,
          headers: { "webhook-id": whId, "webhook-timestamp": whTs, "webhook-signature": badWhsecSig },
        })
      ).ok,
    ).toBe(false);

    // Stripe stripe-signature (t=<ts>,v1=<hex>)
    const stripeSig = `t=1700000000,v1=${await signHmacSha256(secret, `1700000000.${bodyStr}`, "hex")}`;
    expect(
      (await verifyWebhookAuth({ secret, rawBody: bodyBytes, headers: { "stripe-signature": stripeSig } })).ok,
    ).toBe(true);

    // Linear linear-signature (<hex>)
    const linearSig = await signHmacSha256(secret, bodyBytes, "hex");
    expect(
      (await verifyWebhookAuth({ secret, rawBody: bodyBytes, headers: { "linear-signature": linearSig } })).ok,
    ).toBe(true);

    let doGetCalls = 0;
    const spyEnv: Env = {
      ...testEnv,
      WEBHOOK_EDGE_SECRET: secret,
      TOCK_DO: {
        idFromName: () => {
          doGetCalls++;
          throw new Error("DO should not be touched on edge auth failure");
        },
        get: () => {
          doGetCalls++;
          throw new Error("DO should not be touched on edge auth failure");
        },
      } as unknown as Env["TOCK_DO"],
    };

    const badEdgeReq = new Request("https://tock.local/api/hooks/github?owner=edge@test", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": "sha256=0000000000000000000000000000000000000000000000000000000000000000",
      },
      body: bodyStr,
    });
    const badEdgeRes = await worker.fetch(badEdgeReq, spyEnv);
    expect(badEdgeRes.status).toBe(401);
    expect(doGetCalls).toBe(0);

    const goodEdgeReq = new Request("https://tock.local/api/hooks/github?owner=edge@test", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": ghSig,
      },
      body: bodyStr,
    });
    const edgeCheck = await verifyEdgeWebhookRequest(goodEdgeReq, bodyBytes, spyEnv, "github", "");
    expect(edgeCheck).toEqual({ ok: true, verifiedAtEdge: true, method: "hmac" });

    const brokenSecretsEnv: Env = {
      ...spyEnv,
      WEBHOOK_SECRETS_JSON: "{not-valid-json",
    };
    const brokenEdgeRes = await worker.fetch(goodEdgeReq.clone(), brokenSecretsEnv);
    expect(brokenEdgeRes.status).toBe(500);
    expect(doGetCalls).toBe(0);

    expect(await extractDeliveryId(new Headers({ "x-github-delivery": "deliv-1" }), bodyBytes)).toBe("deliv-1");
    expect(await extractDeliveryId(new Headers(), bodyBytes)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("returns fast 202 Accepted, deduplicates retries, passes {headers, payload} to djs filters, routes dynamically, and fails loud on filter errors", async () => {
    const owner = "webhooks-e2e@test";
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(owner));
    const secret = "vault-hmac-secret-42";
    await stub.setSecret("webhook_linear", secret);

    const channels = await stub.listChannelsForMcp();
    const targetChannel = channels[0]!.id;
    await stub.runCodemode(
      `await tock.fsWrite("/workspace/scripts/route-linear.ts", ${JSON.stringify(
        `const ev = headers["x-linear-event"] || "";
         if (ev !== "Issue") return { pass: false };
         return { pass: true, summary: "Linear issue: " + payload.title, channelId: ${JSON.stringify(targetChannel)} };`,
      )});`,
    );
    await stub.runCodemode(
      `await tock.fsWrite("/workspace/scripts/broken-filter.ts", 'throw new Error("filter_boom_123");');`,
    );

    const payloadObj = { title: "Fix edge webhook dedupe" };
    const bodyStr = JSON.stringify(payloadObj);
    const sig = await signHmacSha256(secret, bodyStr, "hex");

    const res1 = await SELF.fetch(
      `https://tock.local/api/hooks/linear?owner=${encodeURIComponent(owner)}&filter=route-linear`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "linear-signature": sig,
          "x-linear-delivery": "lin-deliv-001",
          "x-linear-event": "Issue",
        },
        body: bodyStr,
      },
    );
    expect(res1.status).toBe(202);
    const body1 = (await res1.json()) as { accepted: boolean; queued?: boolean; deliveryId?: string };
    expect(body1).toEqual({ accepted: true, queued: true, deliveryId: "lin-deliv-001" });

    const resDup = await SELF.fetch(
      `https://tock.local/api/hooks/linear?owner=${encodeURIComponent(owner)}&filter=route-linear`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "linear-signature": sig,
          "x-linear-delivery": "lin-deliv-001",
          "x-linear-event": "Issue",
        },
        body: bodyStr,
      },
    );
    expect(resDup.status).toBe(202);
    const bodyDup = (await resDup.json()) as { accepted: boolean; duplicate?: boolean; deliveryId?: string };
    expect(bodyDup).toEqual({ accepted: true, duplicate: true, deliveryId: "lin-deliv-001" });

    const filteredOut = await stub.handleWebhook("linear", secret, payloadObj, "route-linear", undefined, {
      headers: { "x-linear-event": "Comment" },
      deliveryId: "lin-deliv-002",
    });
    expect(filteredOut).toEqual({ accepted: true, filtered: true });

    const routed = await stub.handleWebhook("linear", secret, payloadObj, "route-linear", undefined, {
      headers: { "x-linear-event": "Issue" },
      deliveryId: "lin-deliv-003",
    });
    expect(routed).toEqual({ accepted: true, filtered: false, channelId: targetChannel });

    const missingRes = await stub.handleWebhook("linear", secret, payloadObj, "does-not-exist", undefined, {
      deliveryId: "lin-deliv-004",
    });
    expect(missingRes.accepted).toBe(true);
    expect(missingRes.filtered).toBe(true);
    expect(missingRes.error).toContain("webhook_filter_not_found:does-not-exist");

    const brokenRes = await stub.handleWebhook("linear", secret, payloadObj, "broken-filter", undefined, {
      deliveryId: "lin-deliv-005",
    });
    expect(brokenRes.accepted).toBe(true);
    expect(brokenRes.filtered).toBe(true);
    expect(brokenRes.error).toContain("filter_boom_123");

    const errors = await stub.listWebhookErrors("linear");
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors.map((e) => e.deliveryId)).toContain("lin-deliv-004");
    expect(errors.map((e) => e.deliveryId)).toContain("lin-deliv-005");
  });

  it("expires old webhook delivery deduplication rows after TTL", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("webhook-ttl@test"));
    await runInDurableObject(stub, (_instance, state) => {
      const store = new WebhookStore(state.storage.sql);
      expect(store.recordDelivery("gh", "d1", 10_000, 60_000)).toBe(true);
      expect(store.recordDelivery("gh", "d1", 20_000, 60_000)).toBe(false);
      expect(store.recordDelivery("gh", "d1", 80_000, 60_000)).toBe(true);
    });
  });
});
