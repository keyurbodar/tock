import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import { testSeed } from "./support/domain.js";
import type { MCPClientManager } from "agents/mcp/client";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { McpHub, type McpFailureEvent } from "../src/mcp/hub.js";
import { Vault } from "../src/storage/Vault.js";
import { ExecutionGuards } from "../src/lib/guards.js";
import { classifyProviderFailure } from "../src/runtime/resilience.js";

const testEnv = env as unknown as Env;

describe("MCP and provider error resilience", () => {
  it("classifies provider auth, quota, rate-limit, model-not-found, overflow, and transient failures", () => {
    expect(classifyProviderFailure("401 Unauthorized: Invalid API key")).toMatchObject({
      kind: "auth_invalid",
      retryable: false,
    });
    expect(classifyProviderFailure("Your credit balance is too low to access the API")).toMatchObject({
      kind: "quota_exceeded",
      retryable: false,
    });
    expect(classifyProviderFailure("429 Too Many Requests: rate_limit_exceeded")).toMatchObject({
      kind: "rate_limited",
      retryable: true,
    });
    expect(classifyProviderFailure("404 model_not_found: gpt-99 does not exist")).toMatchObject({
      kind: "model_not_found",
      retryable: false,
    });
    expect(classifyProviderFailure("maximum context length exceeded")).toMatchObject({
      kind: "context_overflow",
      retryable: false,
    });
    expect(classifyProviderFailure("503 Service Unavailable: upstream overloaded")).toMatchObject({
      kind: "transient",
      retryable: true,
    });
  });

  it("evicts stale MCP connection on auth failure and retries read-only tools once on dropped transport", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-resilience@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const removedIds: string[] = [];
      const failureEvents: McpFailureEvent[] = [];
      let readCalls = 0;
      let writeCalls = 0;
      let authCalls = 0;

      const fakeManager = {
        mcpConnections: {},
        waitForConnections: async () => {},
        registerServer: async () => "srv-1",
        connectToServer: async () => ({ state: "ready" }),
        discoverIfConnected: async () => ({ success: true }),
        listTools: () => [
          { serverId: "srv-1", name: "list_items", description: "Read items", annotations: { readOnlyHint: true } },
          { serverId: "srv-1", name: "create_item", description: "Write item", annotations: { readOnlyHint: false } },
          { serverId: "srv-1", name: "secret_read", description: "Authed read", annotations: { readOnlyHint: true } },
        ],
        removeServer: async (id: string) => {
          removedIds.push(id);
        },
        callTool: async (req: { name: string }) => {
          if (req.name === "list_items") {
            readCalls++;
            if (readCalls === 1) throw new Error("fetch failed: ECONNRESET");
            return { items: ["ok"] };
          }
          if (req.name === "create_item") {
            writeCalls++;
            throw new Error("fetch failed: ECONNRESET");
          }
          authCalls++;
          throw new Error("HTTP 401 Unauthorized: token expired");
        },
      } as unknown as MCPClientManager;

      const domain = makeDomainRuntime(testSeed({ ctx: state, env: testEnv }));
      const vault = domain.runSync(Vault);
      const guards = new ExecutionGuards();
      const hub = new McpHub(domain, state.storage, vault, guards, fakeManager, (ev) => {
        failureEvents.push(ev);
      });

      await hub.upsertServer("demo", "https://demo.example/mcp", {}, "headers");
      hub.indexTools("demo", [
        { serverName: "demo", name: "list_items", description: "Read items", inputSchema: {}, readOnly: true },
        { serverName: "demo", name: "create_item", description: "Write item", inputSchema: {}, readOnly: false },
        { serverName: "demo", name: "secret_read", description: "Authed read", inputSchema: {}, readOnly: true },
      ]);

      // Read-only tool auto-recovers after stale transport drop
      const ok = await hub.callTool("demo", "list_items", {});
      expect(ok).toEqual({ items: ["ok"] });
      expect(readCalls).toBe(2);
      expect(removedIds.length).toBe(1);
      expect(failureEvents).toHaveLength(0);

      // Non-idempotent write tool does NOT auto-retry on transport drop
      await expect(hub.callTool("demo", "create_item", {})).rejects.toThrow("mcp_unreachable:demo");
      expect(writeCalls).toBe(1);
      expect(failureEvents.at(-1)?.kind).toBe("unreachable");

      // Auth failure evicts cached connection and notifies listener
      const removedBeforeAuth = removedIds.length;
      await expect(hub.callTool("demo", "secret_read", {})).rejects.toThrow("mcp_auth_expired:demo:reconnect_required");
      expect(authCalls).toBe(1);
      expect(removedIds.length).toBe(removedBeforeAuth + 1);
      expect(failureEvents.at(-1)).toMatchObject({ serverName: "demo", kind: "auth" });
    });
  });

  it("preserves OAuth tokens via closeConnection, restores idle OAuth, skips waitForConnections when ready, and serves warm SQLite discoverTools", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-oauth-perf-regression@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const removedIds: string[] = [];
      const closedIds: string[] = [];
      let waitCalls = 0;
      let restoreCalls = 0;
      let connectCalls = 0;
      let discoverCalls = 0;
      let listToolsCalls = 0;
      let oauthToolAttempts = 0;

      const mcpConnections: Record<string, { connectionState: string }> = {};

      const fakeManager = {
        mcpConnections,
        listServers: () => [],
        waitForConnections: async () => {
          waitCalls++;
        },
        restoreConnectionsFromStorage: async () => {
          restoreCalls++;
          for (const rec of hub.listServers()) {
            if (rec.authMode === "oauth") {
              const sid = rec.managerServerId ?? rec.id;
              mcpConnections[sid] = { connectionState: "ready" };
            }
          }
        },
        registerServer: async () => {},
        connectToServer: async (id: string) => {
          connectCalls++;
          await Promise.resolve();
          mcpConnections[id] = { connectionState: "ready" };
          return { state: "connected" };
        },
        discoverIfConnected: async () => {
          discoverCalls++;
          return { success: true };
        },
        listTools: () => {
          listToolsCalls++;
          return [
            {
              serverId: oauthServerId,
              name: "list_calendar",
              description: "List calendar events",
              annotations: { readOnlyHint: true },
            },
          ];
        },
        closeConnection: async (id: string) => {
          closedIds.push(id);
          delete mcpConnections[id];
        },
        removeServer: async (id: string) => {
          removedIds.push(id);
          delete mcpConnections[id];
        },
        callTool: async (req: { serverId: string; name: string }) => {
          if (req.serverId === oauthServerId) {
            oauthToolAttempts++;
            if (oauthToolAttempts === 1) {
              throw new Error("HTTP 401 Unauthorized: token expired");
            }
            return { events: ["standup"] };
          }
          return { ok: true, tool: req.name };
        },
      } as unknown as MCPClientManager;

      const domain = makeDomainRuntime(testSeed({ ctx: state, env: testEnv }));
      const vault = domain.runSync(Vault);
      const guards = new ExecutionGuards();
      const hub = new McpHub(domain, state.storage, vault, guards, fakeManager);

      const oauthServer = await hub.upsertServer("gcal", "https://gcal.example/mcp", {}, "oauth");
      const oauthServerId = oauthServer.managerServerId ?? oauthServer.id;
      hub.indexTools("gcal", [
        {
          serverName: "gcal",
          name: "list_calendar",
          description: "List calendar events",
          inputSchema: { type: "object", properties: {} },
          readOnly: true,
        },
      ]);

      // 1. Ready MCP server skips waitForConnections(5000) completely
      mcpConnections[oauthServerId] = { connectionState: "ready" };
      await expect(hub.callTool("gcal", "list_calendar", {})).rejects.toThrow(
        "mcp_auth_expired:gcal:reconnect_required",
      );
      expect(waitCalls).toBe(0);

      // 2. OAuth evictConnection uses closeConnection and NEVER calls removeServer (tokens preserved)
      expect(closedIds).toEqual([oauthServerId]);
      expect(removedIds).toEqual([]);
      expect(mcpConnections[oauthServerId]).toBeUndefined();

      // 3. After closeConnection / idle closeAllConnections, ensureConnected restores OAuth from storage
      const restoredResult = await hub.callTool("gcal", "list_calendar", {});
      expect(restoredResult).toEqual({ events: ["standup"] });
      expect(restoreCalls).toBe(1);

      // 4. Warm SQLite discoverTools(serverName, false) skips network discovery when toolCache is cold
      const coldHub = new McpHub(domain, state.storage, vault, guards, fakeManager);
      const waitBeforeWarm = waitCalls;
      const discoverBeforeWarm = discoverCalls;
      const listToolsBeforeWarm = listToolsCalls;
      const warmTools = await coldHub.discoverTools("gcal", false);
      expect(warmTools.map((t) => t.name)).toEqual(["list_calendar"]);
      expect(waitCalls).toBe(waitBeforeWarm);
      expect(discoverCalls).toBe(discoverBeforeWarm);
      expect(listToolsCalls).toBe(listToolsBeforeWarm);

      // 5. Parallel cold connects share a single in-flight handshake
      const fastServer = await hub.upsertServer("fast", "https://fast.example/mcp", {}, "headers");
      const fastId = fastServer.managerServerId ?? fastServer.id;
      delete mcpConnections[fastId];
      const connectsBefore = connectCalls;
      const [r1, r2, r3] = await Promise.all([
        hub.callTool("fast", "ping_1", {}),
        hub.callTool("fast", "ping_2", {}),
        hub.callTool("fast", "ping_3", {}),
      ]);
      expect([r1, r2, r3]).toEqual([
        { ok: true, tool: "ping_1" },
        { ok: true, tool: "ping_2" },
        { ok: true, tool: "ping_3" },
      ]);
      expect(connectCalls - connectsBefore).toBe(1);
    });
  });
});
