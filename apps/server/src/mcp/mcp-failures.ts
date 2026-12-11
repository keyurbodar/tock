import * as Effect from "effect/Effect";
import { DomainEvents } from "../platform/DomainEvents.js";
import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import type { McpFailureKind, McpServerRecord } from "../types.js";
import { classifyAppFailure, formatMcpCallError, type McpToolDef } from "./policy.js";
import type { McpToolIndex } from "./tool-index.js";
import { McpCallError, McpServerError } from "./mcp-errors.js";

const FAILURE_NOTIFY_COOLDOWN_MS = 60_000;

export function makeFailureReporting({
  sql,
  events,
  index,
  toolCache,
  cachedServer,
  evictConnection,
  clock,
}: {
  readonly clock: Clock.Clock;
  readonly sql: SqlStorage;
  readonly events: DomainEvents["Service"];
  readonly index: McpToolIndex;
  readonly toolCache: Map<string, McpToolDef[]>;
  readonly cachedServer: (name: string) => McpServerRecord | undefined;
  readonly evictConnection: (server: McpServerRecord) => Effect.Effect<void>;
}) {
  const lastFailureNotifiedAt = new Map<string, number>();

  function recordCheck(
    name: string,
    toolCount: number | null,
    error: string | null,
    failureKind: McpFailureKind | null = null,
  ): void {
    const now = clock.currentTimeMillisUnsafe();
    sql.exec(
      `UPDATE tock_mcp_servers SET tool_count = ?, checked_at = ?, last_error = ?, last_failure_kind = ? WHERE name = ?`,
      toolCount,
      now,
      error,
      failureKind,
      name,
    );
    const cached = cachedServer(name);
    if (cached)
      Object.assign(cached, {
        toolCount,
        checkedAt: now,
        lastError: error,
        lastFailureKind: failureKind,
      });
  }

  function clearFailureCooldown(serverId: string): void {
    const prefix = `${serverId}:`;
    for (const key of lastFailureNotifiedAt.keys()) {
      if (key.startsWith(prefix)) {
        lastFailureNotifiedAt.delete(key);
      }
    }
  }

  function clearLastError(name: string): void {
    const cached = cachedServer(name);
    if (cached) {
      clearFailureCooldown(cached.id);
    }
    if (cached && cached.lastError === null && cached.lastFailureKind === null) {
      return;
    }
    sql.exec(
      `UPDATE tock_mcp_servers SET last_error = NULL, last_failure_kind = NULL WHERE name = ?`,
      name,
    );
    if (cached) {
      cached.lastError = null;
      cached.lastFailureKind = null;
    }
  }

  function formatFailureNotification(
    serverName: string,
    kind: McpFailureKind,
    rawMessage: string,
  ): string {
    switch (kind) {
      case "auth":
        return `${serverName} needs reconnection`;
      case "rate_limited":
        return `${serverName} is rate-limited; try again shortly`;
      case "unreachable":
        return `${serverName} is unreachable`;
      case "tool":
        return rawMessage.slice(0, 300);
      default: {
        const _exhaustive: never = kind;
        return _exhaustive;
      }
    }
  }

  const emitFailureNotification = Effect.fnUntraced(function* (
    server: McpServerRecord,
    kind: McpFailureKind,
    rawMessage: string,
  ) {
    const key = `${server.id}:${kind}`;
    const now = yield* Clock.currentTimeMillis;
    const lastNotified = lastFailureNotifiedAt.get(key);
    if (lastNotified !== undefined && now - lastNotified < FAILURE_NOTIFY_COOLDOWN_MS) {
      return;
    }
    lastFailureNotifiedAt.set(key, now);
    yield* events.announce("mcp.failure", {
      serverName: server.name,
      kind,
      message: formatFailureNotification(server.name, kind, rawMessage),
      authMode: server.authMode,
    });
  });

  const handleToolFailure = Effect.fnUntraced(function* (
    server: McpServerRecord,
    message: string,
    rawErr: unknown,
    evict = false,
    silent = false,
  ) {
    const kind = classifyAppFailure(message);
    if (evict || kind === "auth") {
      yield* evictConnection(server);
      if (kind === "auth") {
        toolCache.delete(server.name);
        index.clear(server.name);
      }
    }
    const clipped = message.slice(0, 300);
    recordCheck(server.name, kind === "auth" ? null : server.toolCount, clipped, kind);
    if (!silent) {
      yield* emitFailureNotification(server, kind, clipped);
    }
    if (kind !== "tool") {
      return yield* new McpCallError({
        serverName: server.name,
        kind,
        detail: formatMcpCallError(server.name, kind, message),
      });
    }
    if (Schema.is(McpServerError)(rawErr)) return yield* rawErr;
    return yield* Effect.die(rawErr);
  });

  return { recordCheck, clearFailureCooldown, clearLastError, handleToolFailure };
}
