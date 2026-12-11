import { env, runInDurableObject } from "cloudflare:test";
import type { MCPClientManager } from "agents/mcp/client";
import { describe, expect, it } from "vitest";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import * as Guards from "../src/runtime/Guards.js";
import { Vault } from "../src/storage/Vault.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { mcpWith, promised, testSeed } from "./support/domain.js";

const testEnv = env as unknown as Env;

/** A remote MCP server behind the client: it connects on request, lists `tools`, answers calls, and persists what it was registered with the way the agents client does. */
const remote = (state: DurableObjectState, tools: ReadonlyArray<string>) => {
  state.storage.sql.exec(`CREATE TABLE IF NOT EXISTS cf_agents_mcp_servers (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, server_url TEXT NOT NULL, callback_url TEXT NOT NULL,
    client_id TEXT, auth_url TEXT, server_options TEXT)`);
  const connections: Record<string, { connectionState: string }> = {};
  const registered: Array<{ id: string; headers?: Record<string, string> }> = [];
  const called: string[] = [];
  const manager = {
    mcpConnections: connections,
    waitForConnections: async () => {},
    registerServer: async (id: string, options: { url: string; transport: { headers?: Record<string, string> } }) => {
      registered.push({ id, headers: options.transport.headers });
      state.storage.sql.exec(
        "INSERT OR REPLACE INTO cf_agents_mcp_servers (id, name, server_url, callback_url, server_options) VALUES (?, ?, ?, '', ?)",
        id,
        id,
        options.url,
        JSON.stringify(options.transport),
      );
    },
    connectToServer: async (id: string) => {
      connections[id] = { connectionState: "ready" };
      return { state: "connected" };
    },
    discoverIfConnected: async () => ({ success: true }),
    listTools: () =>
      Object.keys(connections).flatMap((serverId) =>
        tools.map((name) => ({ serverId, name, description: "", annotations: { readOnlyHint: true } })),
      ),
    callTool: async ({ name }: { name: string }) => {
      called.push(name);
      return { content: [{ type: "text", text: "done" }] };
    },
    removeServer: async (id: string) => void delete connections[id],
    closeConnection: async (id: string) => void delete connections[id],
    listServers: () => [],
  } as unknown as MCPClientManager;
  const persistedOptions = (id: string) =>
    state.storage.sql.exec("SELECT server_options FROM cf_agents_mcp_servers WHERE id = ?", id).toArray()[0]?.server_options;
  return { manager, registered, called, persistedOptions };
};

const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));

const storeSecret = (state: DurableObjectState, name: string, value: string, origin: string) => {
  const domain = makeDomainRuntime(testSeed({ ctx: state, env: testEnv }));
  return promised(domain, domain.runSync(Vault)).set(name, value, "", "", origin);
};

describe("connecting an MCP server for a tool call", () => {
  it("sends the resolved secret header and leaves no resolved secret stored with the client", () =>
    inDO("mcp-connect-secret@test", async (state) => {
      await storeSecret(state, "crm_key", "crm-live-123", "https://crm.example");
      const server = remote(state, ["lookup"]);
      const { mcp } = mcpWith(state, server.manager);
      const crm = await mcp.upsertServer("crm", "https://crm.example/mcp", { authorization: "Bearer {{secret:crm_key}}" }, "headers");

      expect(await mcp.callTool("crm", "lookup")).toEqual({ content: [{ type: "text", text: "done" }] });
      expect(server.registered).toEqual([{ id: crm.id, headers: { authorization: "Bearer crm-live-123" } }]);
      expect(server.persistedOptions(crm.id)).toBeNull();
    }));

  it("fails a call, without reaching the server, when a header secret cannot be decrypted", () =>
    inDO("mcp-connect-keyless@test", async (state) => {
      const server = remote(state, ["lookup"]);
      const announced: Array<[string, unknown]> = [];
      const { mcp } = mcpWith(state, server.manager, (event, payload) => announced.push([event, payload]), { VAULT_MASTER_KEY: "" });
      await mcp.upsertServer("crm", "https://crm.example/mcp", { authorization: "Bearer {{secret:crm_key}}" }, "headers");

      await expect(mcp.callTool("crm", "lookup")).rejects.toMatchObject({ _tag: "VaultKeyMissing" });
      expect(server.called).toEqual([]);
      expect(announced).toContainEqual(["mcp.failure", expect.objectContaining({ serverName: "crm" })]);
    }));

  it("fails a call, without reaching the server, when a header secret is bound to another origin", () =>
    inDO("mcp-connect-refused@test", async (state) => {
      await storeSecret(state, "crm_key", "crm-live-123", "https://crm.example");
      const server = remote(state, ["lookup"]);
      const { mcp } = mcpWith(state, server.manager);
      await mcp.upsertServer("other", "https://other.example/mcp", { authorization: "Bearer {{secret:crm_key}}" }, "headers");

      await expect(mcp.callTool("other", "lookup")).rejects.toMatchObject({
        _tag: "SecretRefused",
        reason: "origin_mismatch",
        secret: "crm_key",
        origin: "https://crm.example",
        target: "https://other.example",
      });
      expect(server.called).toEqual([]);
    }));

  it("fails a call, without reaching the server, when connecting would pass the slice's subrequest budget", () =>
    inDO("mcp-connect-budget@test", async (state) => {
      const server = remote(state, ["lookup"]);
      const { domain, mcp } = mcpWith(state, server.manager);
      await mcp.upsertServer("crm", "https://crm.example/mcp", {}, "headers");
      domain.runSync(Guards.Guards.use((guards) => guards.recordSubrequest(34)));

      await expect(mcp.callTool("crm", "lookup")).rejects.toMatchObject({ _tag: "SubrequestBudgetError", limit: 35 });
      expect(server.called).toEqual([]);
    }));

  it("refuses a call once the slice's subrequest budget is spent", () =>
    inDO("mcp-call-budget@test", async (state) => {
      const server = remote(state, ["lookup"]);
      const { domain, mcp } = mcpWith(state, server.manager);
      await mcp.upsertServer("crm", "https://crm.example/mcp", {}, "headers");
      domain.runSync(Guards.Guards.use((guards) => guards.recordSubrequest(35)));

      await expect(mcp.callTool("crm", "lookup")).rejects.toMatchObject({ _tag: "SubrequestBudgetError", limit: 35 });
      expect(server.called).toEqual([]);
    }));

  it("withholds a tool's output it cannot check for secrets", () =>
    inDO("mcp-call-unredacted@test", async (state) => {
      const server = remote(state, ["lookup"]);
      const { mcp } = mcpWith(state, server.manager, undefined, { VAULT_MASTER_KEY: "" });
      await mcp.upsertServer("crm", "https://crm.example/mcp", {}, "headers");

      await expect(mcp.callTool("crm", "lookup")).rejects.toMatchObject({ _tag: "VaultKeyMissing" });
      expect(server.called).toEqual(["lookup"]);
    }));
});

describe("managing MCP servers", () => {
  it("reconnects a header server and reports the tools it found", () =>
    inDO("mcp-reconnect@test", async (state) => {
      const server = remote(state, ["lookup", "search"]);
      const { mcp } = mcpWith(state, server.manager);
      const crm = await mcp.upsertServer("crm", "https://crm.example/mcp", {}, "headers");

      expect(await mcp.reconnect("crm")).toMatchObject({ id: crm.id, toolCount: 2, connectionState: "ready", lastError: null });
      expect(server.registered.map((r) => r.id)).toEqual([crm.id]);
    }));

  it("fails to reconnect, enable or disable a server it does not know", () =>
    inDO("mcp-unknown-server@test", async (state) => {
      const { mcp } = mcpWith(state, remote(state, []).manager);
      const notFound = { _tag: "McpServerError", code: "not_found", server: "ghost" };

      await expect(mcp.reconnect("ghost")).rejects.toMatchObject(notFound);
      await expect(mcp.setEnabled("ghost", true)).rejects.toMatchObject(notFound);
      await expect(mcp.setEnabled("ghost", false)).rejects.toMatchObject(notFound);
    }));
});
