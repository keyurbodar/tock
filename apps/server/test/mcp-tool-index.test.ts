import { env, runInDurableObject } from "cloudflare:test";
import type { MCPClientManager } from "agents/mcp/client";
import { describe, expect, it } from "vitest";
import type { McpToolDef } from "../src/mcp/policy.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { mcpWith } from "./support/domain.js";

const testEnv = env as unknown as Env;

const tool = (serverName: string, name: string, readOnly: boolean): McpToolDef => ({
  serverName,
  name,
  description: `${name} tool`,
  inputSchema: {},
  readOnly,
});

const manager = (answer: (name: string, call: number) => unknown) => {
  const calls: string[] = [];
  const fake = {
    mcpConnections: new Proxy({}, { get: () => ({ connectionState: "ready" }) }),
    waitForConnections: async () => {},
    registerServer: async () => "srv-1",
    connectToServer: async () => ({ state: "ready" }),
    discoverIfConnected: async () => ({ success: true }),
    listTools: () => [],
    removeServer: async () => {},
    closeConnection: async () => {},
    callTool: async (req: { name: string }) => {
      calls.push(req.name);
      return answer(req.name, calls.filter((name) => name === req.name).length);
    },
  } as unknown as MCPClientManager;
  return { fake, calls };
};

const unreachableManager = new Proxy(
  {},
  {
    get: (_target, key) => (key === "then" ? undefined : () => Promise.reject(new Error(`manager.${String(key)} called`))),
  },
) as unknown as MCPClientManager;

describe("MCP tool index", () => {
  it("counts indexed tools per server and across servers", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-index-count@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { mcp } = mcpWith(state, manager(() => ({})).fake);
      await mcp.upsertServer("alpha", "https://alpha.example/mcp", {}, "headers");
      await mcp.upsertServer("beta", "https://beta.example/mcp", {}, "headers");
      mcp.indexTools("alpha", [tool("alpha", "a_one", true), tool("alpha", "a_two", false)]);
      mcp.indexTools("beta", [tool("beta", "b_one", true)]);
      expect([mcp.countIndexedTools("alpha"), mcp.countIndexedTools("beta"), mcp.countIndexedTools()]).toEqual([2, 1, 3]);
    });
  });

  it("drops the tools a new deny list forbids from a signed-in server and records the count that is left", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-index-prune@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { mcp } = mcpWith(state, manager(() => ({})).fake);
      await mcp.upsertServer("gamma", "https://gamma.example/mcp", {}, "oauth");
      mcp.indexTools("gamma", [tool("gamma", "read", true), tool("gamma", "write", false), tool("gamma", "drop", false)]);
      const updated = await mcp.upsertServer("gamma", "https://gamma.example/mcp", {}, "oauth", { denyTools: ["drop"] });
      expect(mcp.listIndexedTools("gamma").map((t) => t.name)).toEqual(["read", "write"]);
      expect(updated.toolCount).toBe(2);
      await mcp.upsertServer("beta", "https://beta.example/mcp", {}, "headers");
      mcp.indexTools("beta", [tool("beta", "read", true)]);
      await mcp.upsertServer("gamma", "https://gamma.example/mcp", {}, "oauth", { denyTools: ["read", "write"] });
      expect(state.storage.sql.exec("SELECT server_name, tool_name FROM tock_mcp_tools_fts").toArray()).toEqual([
        { server_name: "beta", tool_name: "read" },
      ]);
    });
  });

  it("answers whether an indexed tool is read-only from storage, without connecting, after a restart", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-index-readonly@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const warm = mcpWith(state, manager(() => ({})).fake).mcp;
      await warm.upsertServer("delta", "https://delta.example/mcp", {}, "headers");
      warm.indexTools("delta", [tool("delta", "list_items", true), tool("delta", "create_item", false)]);

      const restarted = mcpWith(state, unreachableManager).mcp;
      expect(await restarted.isToolReadOnly("delta", "list_items")).toBe(true);
      expect(await restarted.isToolReadOnly("delta", "create_item")).toBe(false);
    });
  });

  it("after a restart, retries only indexed read-only tools when the transport drops", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-index-retry@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const warm = mcpWith(state, manager(() => ({})).fake).mcp;
      await warm.upsertServer("eps", "https://eps.example/mcp", {}, "headers");
      warm.indexTools("eps", [tool("eps", "list_items", true), tool("eps", "create_item", false)]);

      const { fake, calls } = manager((name, call) => {
        if (call === 1) throw new Error("fetch failed: ECONNRESET");
        return { ok: name };
      });
      const restarted = mcpWith(state, fake).mcp;
      expect(await restarted.callTool("eps", "list_items", {})).toEqual({ ok: "list_items" });
      await expect(restarted.callTool("eps", "create_item", {})).rejects.toMatchObject({ _tag: "McpCallError", kind: "unreachable", serverName: "eps" });
      expect(calls).toEqual(["list_items", "list_items", "create_item"]);
    });
  });
});

describe("MCP failure notifications", () => {
  it("tell the owner what went wrong in plain words for each kind of failure", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-failure-words@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const messages: unknown[] = [];
      const failures: Record<string, string> = {
        expired: "HTTP 401 Unauthorized: token expired",
        busy: "429 Too Many Requests",
        gone: "fetch failed: ECONNREFUSED",
        broken: `Tool rejected the input: ${"x".repeat(400)}`,
      };
      const { fake } = manager((name) => {
        throw new Error(failures[name]);
      });
      const { mcp } = mcpWith(state, fake, (event, payload) => {
        if (event === "mcp.failure") messages.push((payload as { message: string }).message);
      });
      await mcp.upsertServer("zeta", "https://zeta.example/mcp", {}, "headers");
      mcp.indexTools("zeta", Object.keys(failures).map((name) => tool("zeta", name, false)));
      for (const name of Object.keys(failures)) {
        await mcp.callTool("zeta", name, {}).catch(() => undefined);
      }
      expect(messages).toEqual([
        "zeta needs reconnection",
        "zeta is rate-limited; try again shortly",
        "zeta is unreachable",
        failures.broken!.slice(0, 300),
      ]);
    });
  });

  it("repeat a failure at most once a minute, and again as soon as the server has worked", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-failure-cooldown@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      let notified = 0;
      const { fake } = manager((name) => {
        if (name === "create_item") throw new Error("fetch failed: ECONNREFUSED");
        return { ok: true };
      });
      const { mcp } = mcpWith(state, fake, (event) => {
        if (event === "mcp.failure") notified += 1;
      });
      await mcp.upsertServer("eta", "https://eta.example/mcp", {}, "headers");
      mcp.indexTools("eta", [tool("eta", "create_item", false), tool("eta", "ping", false)]);

      await mcp.callTool("eta", "create_item", {}).catch(() => undefined);
      await mcp.callTool("eta", "create_item", {}).catch(() => undefined);
      expect(notified).toBe(1);

      await mcp.callTool("eta", "ping", {});
      await mcp.callTool("eta", "create_item", {}).catch(() => undefined);
      expect(notified).toBe(2);
    });
  });
});
