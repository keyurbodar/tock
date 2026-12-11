import type { McpClientCapability } from "../platform/DoMcpClient.js";

const MCP_IDLE_GRACE_MS = 60_000;

/**
 * Closes MCP connections a minute after the last run ends, so an idle object can hibernate. Rechecks at fire time:
 * a run may have started in the grace period, and a reconnected server is a new connection that must not be closed.
 */
export class McpIdleCloser {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly deps: {
      readonly client: McpClientCapability;
      readonly busy: () => boolean;
      readonly warn: (key: string, message: string, cause: unknown) => void;
    },
  ) {}

  cancel(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  schedule(): void {
    const closable = Object.values(this.deps.client.loaded()?.mcpConnections ?? {}).some(
      (conn) => conn.connectionState !== "authenticating",
    );
    if (this.deps.busy() || !closable) return;
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.deps.busy()) void this.closeIdle();
    }, MCP_IDLE_GRACE_MS);
  }

  /** Closes every open connection now, unless a run is busy. */
  async closeIdle(): Promise<void> {
    const open = Object.entries(this.deps.client.loaded()?.mcpConnections ?? {}).filter(
      ([, conn]) => conn.connectionState !== "authenticating",
    );
    await Promise.allSettled(
      open.map(async ([id, conn]) => {
        if (this.deps.busy()) return;
        if (this.deps.client.loaded()?.mcpConnections[id] !== conn) return;
        if (conn.connectionState === "authenticating") return;
        await this.deps.client
          .load()
          .then((client) => client.closeConnection(id))
          .catch((cause) => this.deps.warn("mcp:idle-close", `closeConnection(${id}) failed`, cause));
      }),
    );
  }
}
