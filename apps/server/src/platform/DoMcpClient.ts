import { LifecycleCapability } from "agents/lifecycle";
import type { MCPClientManager } from "agents/mcp/client";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * The DO's MCP client capability. Lifecycle only accepts capabilities before startup, so the DO installs this
 * one at construction, but it loads the MCP client (agents/mcp/client with zod and the MCP SDK) and opens no
 * connection until the first MCP call. A wake with any number of configured servers connects to none (D3).
 */
export class McpClientCapability extends LifecycleCapability {
  #manager: Promise<MCPClientManager> | undefined;
  #loaded: MCPClientManager | undefined;

  constructor() {
    super("mcp");
  }

  /** The client if an MCP call already loaded it; undefined means nothing is connected. */
  loaded(): MCPClientManager | undefined {
    return this.#loaded;
  }

  load(): Promise<MCPClientManager> {
    this.#manager ??= (async () => {
      const { MCPClientManager } = await import("agents/mcp/client");
      const host = () => this.lifecycleServices;
      let starting = true;
      class LazyClient extends MCPClientManager {
        protected override get lifecycleServices() {
          return host();
        }
        override async restoreConnectionsFromStorage(clientName: string): Promise<void> {
          if (!starting) await super.restoreConnectionsFromStorage(clientName);
        }
      }
      const manager = new LazyClient("kiko", "0.1.0");
      // Creates the client's server table on a fresh database; the restore it would run is skipped above.
      await manager.onStart();
      starting = false;
      this.#loaded = manager;
      return manager;
    })();
    return this.#manager;
  }
}

/** The DO's lazily loaded MCP client. */
export class DoMcpClient extends Context.Service<
  DoMcpClient,
  {
    readonly manager: Effect.Effect<MCPClientManager>;
    readonly loaded: () => MCPClientManager | undefined;
    readonly load: () => Promise<MCPClientManager>;
  }
>()("@kiko/server/platform/DoMcpClient") {}

export const layer = (capability: McpClientCapability) =>
  Layer.succeed(
    DoMcpClient,
    DoMcpClient.of({
      manager: Effect.promise(() => capability.load()),
      loaded: () => capability.loaded(),
      load: () => capability.load(),
    }),
  );
