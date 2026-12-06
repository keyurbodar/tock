import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { MCPClientManager } from "agents/mcp/client";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { McpHub, type McpFailureEvent } from "../src/mcp/mcp.js";
import { Vault } from "../src/secrets/vault.js";
import { ExecutionGuards } from "../src/runtime/guards.js";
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

      const vault = new Vault(state.storage.sql, "test-master-key");
      const guards = new ExecutionGuards();
      const hub = new McpHub(state.storage, vault, guards, fakeManager, (ev) => {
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
});
