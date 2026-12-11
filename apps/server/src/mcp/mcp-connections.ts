import * as Effect from "effect/Effect";
import { DoMcpClient } from "../platform/DoMcpClient.js";
import type { MCPClientManager } from "agents/mcp/client";
import type { McpServerRecord } from "../types.js";
import { referencedSecrets, type McpToolDef } from "./policy.js";

export function makeConnectionHousekeeping({
  client,
  toolCache,
  secretBoundServers,
  connections,
  ensureCache,
  listServers,
}: {
  readonly client: DoMcpClient["Service"];
  readonly toolCache: Map<string, McpToolDef[]>;
  readonly secretBoundServers: Map<string, Set<string>>;
  readonly connections: () => MCPClientManager["mcpConnections"];
  readonly ensureCache: () => Map<string, McpServerRecord>;
  readonly listServers: () => Effect.Effect<McpServerRecord[]>;
}) {
  const removeConnection = Effect.fnUntraced(function* (serverId: string, label: string) {
    yield* Effect.promise(async () =>
      (await client.load()).removeServer(serverId).catch((err) => {
        console.warn(`mcp.${label} removeServer(${serverId}) failed:`, err);
      }),
    );
  });

  const evictConnection = Effect.fnUntraced(function* (server: McpServerRecord) {
    const serverId = server.managerServerId ?? server.id;
    if (server.authMode === "oauth") {
      if (connections()[serverId]) {
        yield* Effect.promise(async () =>
          (await client.load()).closeConnection(serverId).catch((err) => {
            console.warn(`mcp.evictConnection closeConnection(${server.name}) failed:`, err);
          }),
        );
      }
      return;
    }
    yield* removeConnection(serverId, `evictConnection(${server.name})`);
  });

  const dropOrphanServers = Effect.fn("Mcp.dropOrphanServers")(function* () {
    const knownIds = new Set((yield* listServers()).map((s) => s.managerServerId ?? s.id));
    for (const s of (yield* Effect.promise(() => client.load())).listServers() ?? []) {
      if (!knownIds.has(s.id)) {
        yield* removeConnection(s.id, "dropOrphanServers");
      }
    }
  });

  const invalidateSecret = Effect.fn("Mcp.invalidateSecret")(function* (secretName: string) {
    const affected = new Set<string>(secretBoundServers.get(secretName) ?? []);
    for (const server of yield* listServers()) {
      if (referencedSecrets(server.headersJson).includes(secretName)) {
        affected.add(server.name);
      }
    }
    for (const name of affected) {
      const server = ensureCache().get(name);
      if (!server) continue;
      toolCache.delete(name);
      yield* evictConnection(server);
    }
    secretBoundServers.delete(secretName);
  });

  return { evictConnection, removeConnection, dropOrphanServers, invalidateSecret };
}
