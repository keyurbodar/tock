import type { MCPClientManager } from "agents/mcp/client";

/** A remote MCP server behind the client: it connects on request, lists `tools`, answers calls with `answer`, and persists what it was registered with the way the agents client does. */
export const remote = (
  state: DurableObjectState,
  tools: ReadonlyArray<string>,
  answer: (tool: string) => Promise<unknown> = async () => ({ content: [{ type: "text", text: "done" }] }),
) => {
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
      return answer(name);
    },
    removeServer: async (id: string) => void delete connections[id],
    closeConnection: async (id: string) => void delete connections[id],
    listServers: () => [],
  } as unknown as MCPClientManager;
  const persistedOptions = (id: string) =>
    state.storage.sql.exec("SELECT server_options FROM cf_agents_mcp_servers WHERE id = ?", id).toArray()[0]?.server_options;
  return { manager, registered, called, persistedOptions };
};
