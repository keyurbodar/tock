import { parseJsonStringList } from "../lib/sql.js";
import type { McpServerRecord } from "../types.js";

export const SERVER_COLUMNS =
  "id, name, url, headers_json, auth_mode, manager_server_id, enabled, updated_at, tool_count, checked_at, last_error, last_failure_kind, allow_tools_json, deny_tools_json";

export const readStoredClientServerIds = (sql: SqlStorage): string[] => {
  try {
    return sql
      .exec<{ id: string }>("SELECT id FROM cf_agents_mcp_servers WHERE callback_url IS NOT NULL")
      .toArray()
      .map((row) => row.id);
  } catch {
    return [];
  }
};

export const readStoredAuthUrls = (sql: SqlStorage): { id: string; auth_url: string }[] => {
  try {
    return sql
      .exec<{ id: string; auth_url: string }>(
        "SELECT id, auth_url FROM cf_agents_mcp_servers WHERE auth_url IS NOT NULL",
      )
      .toArray();
  } catch {
    // The client creates its table on first load; before that no server has an auth URL.
    return [];
  }
};

export function serverFromRow(r: Record<string, SqlStorageValue>): McpServerRecord {
  const kind = r.last_failure_kind;
  return {
    id: String(r.id),
    name: String(r.name),
    url: String(r.url),
    headersJson: String(r.headers_json ?? "{}"),
    authMode: r.auth_mode === "oauth" ? "oauth" : r.auth_mode === "sse" ? "sse" : "headers",
    managerServerId: r.manager_server_id ? String(r.manager_server_id) : String(r.id),
    enabled: Number(r.enabled) === 1,
    updatedAt: Number(r.updated_at),
    toolCount: r.tool_count === null ? null : Number(r.tool_count),
    checkedAt: r.checked_at === null ? null : Number(r.checked_at),
    lastError: r.last_error === null ? null : String(r.last_error),
    lastFailureKind:
      kind === "auth" || kind === "rate_limited" || kind === "unreachable" || kind === "tool"
        ? kind
        : null,
    allowTools: parseJsonStringList(r.allow_tools_json),
    denyTools: parseJsonStringList(r.deny_tools_json),
  };
}
