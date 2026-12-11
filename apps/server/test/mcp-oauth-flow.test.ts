import { env, runInDurableObject } from "cloudflare:test";
import type { MCPClientManager } from "agents/mcp/client";
import { describe, expect, it } from "vitest";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { mcpWith } from "./support/domain.js";

const testEnv = env as unknown as Env;

type ConnectResult = { state: "failed"; error: string } | { state: "authenticating"; authUrl: string; clientId: string } | { state: "connected" };

/** An MCP client that answers each connect attempt from `script`, and records registrations, token resets and discovery. */
const oauthClient = (script: ConnectResult[]) => {
  const seen = { registered: [] as Array<{ id: string; callbackUrl: string }>, invalidated: 0, discovered: 0, connects: 0 };
  const connections: Record<string, unknown> = {};
  const manager = {
    mcpConnections: connections,
    waitForConnections: async () => {},
    registerServer: async (id: string, options: { callbackUrl: string }) => {
      seen.registered.push({ id, callbackUrl: options.callbackUrl });
      connections[id] = {
        connectionState: "connecting",
        options: { transport: { authProvider: { invalidateCredentials: async () => void (seen.invalidated += 1) } } },
      };
      return id;
    },
    connectToServer: async () => {
      seen.connects += 1;
      return script.shift() ?? { state: "failed", error: "script exhausted" };
    },
    discoverIfConnected: async () => {
      seen.discovered += 1;
      return { success: true };
    },
    removeServer: async () => {},
    listTools: () => [],
  } as unknown as MCPClientManager;
  return { manager, seen };
};

const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));

describe("connecting an MCP server with OAuth", () => {
  it("registers the Kiko callback and hands back the provider's sign-in page", () =>
    inDO("mcp-oauth-connect@test", async (state) => {
      const { manager, seen } = oauthClient([{ state: "authenticating", authUrl: "https://auth.example/authorize?s=1", clientId: "client-1" }]);
      const { mcp } = mcpWith(state, manager);
      const res = await mcp.connectOAuth("Linear", "https://mcp.linear.app/mcp", "https://app.kiko.works/");
      expect(seen.registered).toEqual([{ id: res.id, callbackUrl: "https://app.kiko.works/mcp/oauth/callback" }]);
      expect(res).toEqual({ id: res.id, state: "authenticating", authUrl: "https://auth.example/authorize?s=1", clientId: "client-1" });
      expect(res.id).toMatch(/\S/);
    }));

  it("discovers tools at once when the server is already signed in", () =>
    inDO("mcp-oauth-connected@test", async (state) => {
      const { manager, seen } = oauthClient([{ state: "connected" }]);
      const { mcp } = mcpWith(state, manager);
      const res = await mcp.connectOAuth("Notion", "https://mcp.notion.com/mcp", "https://app.kiko.works");
      expect(res).toEqual({ id: res.id, state: "connected" });
      expect(seen.discovered).toBe(1);
    }));

  it("drops stored tokens and retries once when the provider rejects them, but keeps them through an outage", () =>
    inDO("mcp-oauth-token-retry@test", async (state) => {
      const rejected = oauthClient([
        { state: "failed", error: "HTTP 401 Unauthorized" },
        { state: "authenticating", authUrl: "https://auth.example/again", clientId: "client-2" },
      ]);
      const res = await mcpWith(state, rejected.manager).mcp.connectOAuth("Sentry", "https://mcp.sentry.dev/mcp", "https://app.kiko.works");
      expect([res.state, rejected.seen.invalidated, rejected.seen.connects]).toEqual(["authenticating", 1, 2]);

      const outage = oauthClient([{ state: "failed", error: "ECONNREFUSED" }]);
      const down = await mcpWith(state, outage.manager).mcp.connectOAuth("Sentry", "https://mcp.sentry.dev/mcp", "https://app.kiko.works");
      expect([down.state, outage.seen.invalidated, outage.seen.connects]).toEqual(["failed", 0, 1]);
    }));

  it("refuses a fresh sign-in for a server it does not know", () =>
    inDO("mcp-oauth-fresh-unknown@test", async (state) => {
      const { mcp } = mcpWith(state, oauthClient([]).manager);
      await expect(mcp.freshSignIn("ghost", "https://app.kiko.works")).rejects.toThrow("mcp_server_not_found:ghost");
    }));
});

/** A connected Composio hub: tool search reports gmail live and slack not, and connecting answers with a sign-in link. */
const composioHub = () => {
  const calls: string[] = [];
  const manager = {
    mcpConnections: new Proxy({}, { get: () => ({ connectionState: "ready" }) }),
    waitForConnections: async () => {},
    callTool: async (req: { name: string }) => {
      calls.push(req.name);
      if (req.name === "COMPOSIO_SEARCH_TOOLS") {
        return { content: [{ type: "text", text: JSON.stringify({ toolkit_connection_statuses: { gmail: true, slack: false } }) }] };
      }
      return { content: [{ type: "text", text: "Open https://connect.composio.dev/link/lk_slack to connect Slack." }] };
    },
  } as unknown as MCPClientManager;
  return { manager, calls };
};

describe("Composio toolkits through the hub", () => {
  it("reports each toolkit's live connection status from the hub", () =>
    inDO("composio-status@test", async (state) => {
      const { manager } = composioHub();
      const { mcp } = mcpWith(state, manager);
      await mcp.upsertServer("composio", "https://connect.composio.dev/mcp", {}, "headers");
      expect(await mcp.manageComposioToolkit("gmail", "status")).toMatchObject({ hubConnected: true, connected: true, status: "ACTIVE" });
      expect(await mcp.manageComposioToolkit("slack", "status")).toMatchObject({ hubConnected: true, connected: false, status: "NOT_CONNECTED" });
    }));

  it("hands back the sign-in link when connecting a toolkit, and says to connect the hub first without one", () =>
    inDO("composio-connect@test", async (state) => {
      const { manager } = composioHub();
      const { mcp } = mcpWith(state, manager);
      expect(await mcp.manageComposioToolkit("slack", "connect")).toMatchObject({ hubConnected: false, status: "hub_disconnected" });
      await mcp.upsertServer("composio", "https://connect.composio.dev/mcp", {}, "headers");
      expect(await mcp.manageComposioToolkit("slack", "connect")).toMatchObject({
        hubConnected: true,
        connected: false,
        redirectUrl: "https://connect.composio.dev/link/lk_slack",
      });
    }));
});
