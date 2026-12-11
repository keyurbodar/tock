import { env, runInDurableObject } from "cloudflare:test";
import type { MCPClientManager } from "agents/mcp/client";
import { describe, expect, it } from "vitest";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { mcpWith } from "./support/domain.js";

const testEnv = env as unknown as Env;

/** An MCP client whose servers are all connected; it reports the servers and tools the test gives it and records removals. */
const client = (options: {
  readonly servers?: ReadonlyArray<{ id: string }>;
  readonly tools?: (serverId: string) => ReadonlyArray<{ name: string; readOnly: boolean }>;
  readonly discovery?: { success: boolean; error?: string };
}) => {
  const removed: string[] = [];
  const manager = {
    mcpConnections: new Proxy({}, { get: () => ({ connectionState: "ready" }) }),
    waitForConnections: async () => {},
    listServers: () => options.servers ?? [],
    removeServer: async (id: string) => void removed.push(id),
    closeConnection: async () => {},
    discoverIfConnected: async () => options.discovery ?? { success: true },
    listTools: () =>
      (options.servers ?? []).flatMap((server) =>
        (options.tools?.(server.id) ?? []).map((tool) => ({
          serverId: server.id,
          name: tool.name,
          description: "",
          annotations: { readOnlyHint: tool.readOnly },
        })),
      ),
  } as unknown as MCPClientManager;
  return { manager, removed };
};

const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));

describe("MCP connection housekeeping", () => {
  it("drops client connections for servers Kiko no longer knows", () =>
    inDO("mcp-orphans@test", async (state) => {
      const setup = mcpWith(state, client({}).manager).mcp;
      const known = await setup.upsertServer("known", "https://known.example/mcp", {}, "headers");
      const { manager, removed } = client({ servers: [{ id: known.managerServerId ?? known.id }, { id: "srv-orphan" }] });
      await mcpWith(state, manager).mcp.dropOrphanServers();
      expect(removed).toEqual(["srv-orphan"]);
    }));

  it("reconnects the servers whose headers use a secret when that secret changes", () =>
    inDO("mcp-secret@test", async (state) => {
      const { manager, removed } = client({});
      const { mcp } = mcpWith(state, manager);
      const bound = await mcp.upsertServer("bound", "https://bound.example/mcp", { authorization: "Bearer {{secret:crm_key}}" }, "headers");
      await mcp.upsertServer("free", "https://free.example/mcp", { authorization: "Bearer plain" }, "headers");
      removed.length = 0;
      await mcp.invalidateSecret("crm_key");
      expect(removed).toEqual([bound.managerServerId ?? bound.id]);
    }));
});

describe("MCP tool discovery", () => {
  it("refuses to index tools for a server it does not know", () =>
    inDO("mcp-index-unknown@test", async (state) => {
      const { mcp } = mcpWith(state, client({}).manager);
      const tool = { serverName: "ghost", name: "t", description: "", inputSchema: {}, readOnly: true };
      expect(() => mcp.indexTools("ghost", [tool])).toThrow("mcp_server_not_found:ghost");
      expect(() => mcp.indexMcpTools("ghost", [{ name: "t", description: "", inputSchemaJson: "{}", readOnly: true }])).toThrow(
        "mcp_server_not_found:ghost",
      );
    }));

  it("fails a forced rediscovery the server could not answer", () =>
    inDO("mcp-discovery-failed@test", async (state) => {
      const { mcp } = mcpWith(state, client({ discovery: { success: false, error: "tools/list timed out" } }).manager);
      await mcp.upsertServer("slow", "https://slow.example/mcp", {}, "headers");
      await expect(mcp.discoverTools("slow", true)).rejects.toThrow("mcp_slow_discovery_failed: tools/list timed out");
    }));

  it("asks the connected server whether a tool it has never indexed is read-only", () =>
    inDO("mcp-readonly-live@test", async (state) => {
      const setup = mcpWith(state, client({}).manager).mcp;
      const server = await setup.upsertServer("live", "https://live.example/mcp", {}, "headers");
      const id = server.managerServerId ?? server.id;
      const { manager } = client({
        servers: [{ id }],
        tools: () => [
          { name: "list_rows", readOnly: true },
          { name: "drop_table", readOnly: false },
        ],
      });
      const { mcp } = mcpWith(state, manager);
      expect([await mcp.isToolReadOnly("live", "list_rows"), await mcp.isToolReadOnly("live", "drop_table")]).toEqual([true, false]);
    }));
});
