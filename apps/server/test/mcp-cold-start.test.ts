import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Mcp } from "../src/mcp/Mcp.js";
import type { McpClientCapability } from "../src/platform/DoMcpClient.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { domainOf } from "./support/domain.js";

const testEnv = env as unknown as Env;
const SERVERS = 10;
const host = (i: number) => `mcp${i}.cold.test`;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Records every outbound request to a cold.test host and refuses it, so a connect attempt is observable and cheap. */
const recordMcpRequests = (): string[] => {
  const seen: string[] = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname.endsWith(".cold.test")) {
      seen.push(url.hostname);
      return Promise.reject(new TypeError("network refused in test"));
    }
    return realFetch(input, init);
  }) as typeof fetch;
  return seen;
};

describe("DO cold start with MCP servers configured", () => {
  it("opens no MCP connection and loads no MCP client at wake, and connects only the server a tool call needs", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-cold-start@test"));

    // Ten servers, each stored both in the server table and in the MCP client's own store (what a restore reads).
    await runInDurableObject(stub, async (instance: TockDO) => {
      const client = await (
        instance as unknown as { mcpClient: McpClientCapability }
      ).mcpClient.load();
      for (let i = 0; i < SERVERS; i++) {
        const server = await instance.domain.runPromise(Mcp.use((mcp) => mcp.upsertServer(`cold${i}`, `https://${host(i)}/mcp`)));
        await client.registerServer(server.managerServerId ?? server.id, {
          url: server.url,
          name: server.name,
          transport: { type: "auto" },
        });
      }
    });

    await evictDurableObject(stub);
    const seen = recordMcpRequests();

    // Wake: a real request runs the constructor and the Lifecycle start.
    const health = await stub.getHealth();
    expect(health.ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 50));

    await runInDurableObject(stub, async (instance: TockDO) => {
      expect(seen).toEqual([]);
      expect(
        (instance as unknown as { mcpClient: McpClientCapability }).mcpClient.loaded(),
      ).toBeUndefined();

      // The first tool call connects exactly the server it targets.
      const { mcp } = instance as unknown as { mcp: Mcp["Service"] };
      const call = await domainOf(instance).runPromiseExit(mcp.callTool("cold3", "ping", {}));
      expect(call._tag).toBe("Failure");
      expect(new Set(seen)).toEqual(new Set([host(3)]));
    });
  });
});
