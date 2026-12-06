import { MCPClientManager } from "agents/mcp/client";
import { DurableObjectOAuthClientProvider } from "agents/mcp/do-oauth-client-provider";
import type { McpServerRecord, McpServerView } from "../types.js";
import type { Vault } from "../secrets/vault.js";
import type { ExecutionGuards } from "../runtime/guards.js";

export interface McpToolDef {
  serverName: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

export interface McpToolSummary {
  serverName: string;
  name: string;
  description: string;
  readOnly: boolean;
}

export interface McpToolPolicy {
  allowTools?: readonly string[] | null;
  denyTools?: readonly string[] | null;
}

export type McpFailureKind = "auth" | "rate_limited" | "unreachable" | "tool";

const SECRET_REF_RE = /\{\{secret:([a-zA-Z0-9_.-]+)\}\}/g;

function matchToolPattern(toolName: string, pattern: string): boolean {
  if (!pattern.includes("*")) return toolName === pattern;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(toolName);
}

export function isToolAllowed(toolName: string, policy: McpToolPolicy): boolean {
  if (policy.denyTools && policy.denyTools.length > 0) {
    if (policy.denyTools.some((pattern) => matchToolPattern(toolName, pattern))) {
      return false;
    }
  }
  if (policy.allowTools && policy.allowTools.length > 0) {
    return policy.allowTools.some((pattern) => matchToolPattern(toolName, pattern));
  }
  return true;
}

export function oneLineDescription(description: string, maxLen = 160): string {
  const collapsed = description.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 1)}…`;
}

function sanitizeMcpFtsQuery(raw: string): string {
  const tokens = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 12);
  if (tokens.length === 0) return "";
  return tokens
    .map((t) => {
      const escaped = t.replace(/"/g, '""');
      return t.length >= 3 ? `"${escaped}"*` : `"${escaped}"`;
    })
    .join(" OR ");
}

function parseToolPatternList(raw: SqlStorageValue | undefined): string[] | null {
  if (raw === null || raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return null;
    const cleaned = parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    return cleaned.length > 0 ? cleaned : null;
  } catch {
    return null;
  }
}

function normalizePatternList(list: readonly string[] | null | undefined): string[] | null {
  if (!list || list.length === 0) return null;
  const cleaned = list.map((s) => s.trim()).filter((s) => s.length > 0);
  return cleaned.length > 0 ? cleaned : null;
}
export function classifyAppFailure(message: string): McpFailureKind {
  if (
    /\b(401|403)\b|unauthori[sz]ed|forbidden|invalid[_ ]token|token (has )?expired|auth[_ ]expired|sign[_ ]in[_ ]required|reauth/i.test(
      message,
    )
  ) {
    return "auth";
  }
  if (
    /\b429\b|rate[_ -]?limit(?:ed|ing)?|too many requests|quota exceeded|retry[_ -]?after/i.test(
      message,
    )
  ) {
    return "rate_limited";
  }
  if (
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|network|timed? ?out|\b(502|503|504)\b|not connected/i.test(
      message,
    )
  ) {
    return "unreachable";
  }
  return "tool";
}

function formatMcpCallError(
  serverName: string,
  kind: Exclude<McpFailureKind, "tool">,
  message: string,
): string {
  switch (kind) {
    case "auth":
      return `mcp_auth_expired:${serverName}:reconnect_required — ${serverName} rejected the request because its sign-in expired or was revoked. Ask the owner to reconnect ${serverName} before retrying.`;
    case "rate_limited":
      return `mcp_rate_limited:${serverName}:retry_later — ${serverName} rate-limited the request (${message.slice(0, 120)}). Back off and retry later.`;
    case "unreachable":
      return `mcp_unreachable:${serverName}:retry_once — ${serverName} could not be reached (${message.slice(0, 120)}). Do not retry more than once.`;
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

export function toolResultError(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const record = result as { isError?: unknown; content?: unknown };
  if (record.isError !== true) return null;
  if (!Array.isArray(record.content)) return "The MCP tool returned an error without a message";
  const text = record.content
    .map((item) =>
      item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string"
        ? (item as { text: string }).text
        : "",
    )
    .filter(Boolean)
    .join("\n")
    .trim();
  return text || "The MCP tool returned an error without a message";
}

function validateMcpUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid MCP server URL: "${raw}"`);
  }
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error(`MCP server URL must use https:// (got "${parsed.protocol}")`);
  }
  return parsed.toString();
}

function referencedSecrets(headersJson: string): string[] {
  const names = new Set<string>();
  for (const match of headersJson.matchAll(SECRET_REF_RE)) {
    if (match[1]) names.add(match[1]);
  }
  return [...names];
}

const COLUMNS =
  "id, name, url, headers_json, auth_mode, manager_server_id, enabled, updated_at, tool_count, checked_at, last_error, last_failure_kind, allow_tools_json, deny_tools_json";

export function mcpServerView(
  server: McpServerRecord,
  live?: { state?: string; authUrl?: string },
): McpServerView {
  const { headersJson, managerServerId: _manager, ...rest } = server;
  return {
    ...rest,
    headerNames: Object.keys(JSON.parse(headersJson || "{}") as object),
    ...(live?.state ? { connectionState: live.state } : {}),
    ...(live?.authUrl ? { authUrl: live.authUrl } : {}),
  };
}

export interface McpFailureEvent {
  readonly serverName: string;
  readonly kind: McpFailureKind;
  readonly message: string;
  readonly authMode: McpServerRecord["authMode"];
}

export class McpHub {
  private readonly storage: DurableObjectStorage;
  private readonly sql: SqlStorage;
  private readonly vault: Vault;
  private readonly guards: ExecutionGuards;
  private readonly onFailure?: (event: McpFailureEvent) => void;
  private readonly toolCache = new Map<string, McpToolDef[]>();
  private serverCache: Map<string, McpServerRecord> | null = null;
  private readonly secretBoundServers = new Map<string, Set<string>>();
  readonly manager: MCPClientManager;

  constructor(
    storage: DurableObjectStorage,
    vault: Vault,
    guards: ExecutionGuards,
    manager?: MCPClientManager,
    onFailure?: (event: McpFailureEvent) => void,
  ) {
    this.storage = storage;
    this.sql = storage.sql;
    this.vault = vault;
    this.guards = guards;
    this.manager = manager ?? new MCPClientManager("tock", "0.1.0");
    this.onFailure = onFailure;
  }

  private ensureCache(): Map<string, McpServerRecord> {
    if (this.serverCache) return this.serverCache;
    const rows = this.sql
      .exec(`SELECT ${COLUMNS} FROM tock_mcp_servers ORDER BY name ASC`)
      .toArray();
    const map = new Map<string, McpServerRecord>();
    for (const r of rows) {
      const rec = this.mapRow(r);
      map.set(rec.name, rec);
    }
    this.serverCache = map;
    return map;
  }

  listServers(): McpServerRecord[] {
    return [...this.ensureCache().values()];
  }

  listServerViews(): McpServerView[] {
    const storedById = new Map(
      this.manager.listServers().map((s) => [s.id, s] as const),
    );
    return this.listServers().map((server) => {
      const sid = server.managerServerId ?? server.id;
      const conn = this.manager.mcpConnections[sid];
      const stored = storedById.get(sid);
      return mcpServerView(server, {
        state: conn?.connectionState,
        authUrl: stored?.auth_url ?? undefined,
      });
    });
  }

  async dropOrphanServers(): Promise<void> {
    const knownIds = new Set(
      this.listServers().map((s) => s.managerServerId ?? s.id),
    );
    const stored = this.manager.listServers?.() ?? [];
    for (const s of stored) {
      if (!knownIds.has(s.id)) {
        await this.manager.removeServer(s.id).catch((err) => {
          console.warn(`mcp.dropOrphanServers removeServer(${s.id}) failed:`, err);
        });
      }
    }
  }

  async invalidateSecret(secretName: string): Promise<void> {
    const affected = new Set<string>(this.secretBoundServers.get(secretName) ?? []);
    for (const server of this.listServers()) {
      if (referencedSecrets(server.headersJson).includes(secretName)) {
        affected.add(server.name);
      }
    }
    for (const name of affected) {
      const server = this.ensureCache().get(name);
      if (!server) continue;
      this.toolCache.delete(name);
      await this.manager.removeServer(server.managerServerId ?? server.id).catch((err) => {
        console.warn(`mcp.invalidateSecret removeServer(${name}) failed:`, err);
      });
    }
    this.secretBoundServers.delete(secretName);
  }

  async upsertServer(
    name: string,
    url: string,
    headers?: Record<string, string>,
    authMode: "headers" | "oauth" | "sse" = "headers",
    policy?: McpToolPolicy,
  ): Promise<McpServerRecord> {
    const validatedUrl = validateMcpUrl(url);
    const previous = this.ensureCache().get(name);
    const headersJson = headers
      ? JSON.stringify(headers)
      : (previous?.headersJson ?? "{}");
    const allowTools =
      policy && "allowTools" in policy
        ? normalizePatternList(policy.allowTools)
        : (previous?.allowTools ?? null);
    const denyTools =
      policy && "denyTools" in policy
        ? normalizePatternList(policy.denyTools)
        : (previous?.denyTools ?? null);
    const allowToolsJson = allowTools ? JSON.stringify(allowTools) : null;
    const denyToolsJson = denyTools ? JSON.stringify(denyTools) : null;
    const shouldReconnect =
      previous !== undefined &&
      (authMode !== "oauth" ||
        previous.url !== validatedUrl ||
        previous.headersJson !== headersJson ||
        previous.authMode !== authMode);
    if (previous && shouldReconnect) {
      await this.manager
        .removeServer(previous.managerServerId ?? previous.id)
        .catch((err) => {
          console.warn(`mcp.upsertServer removeServer(${name}) failed:`, err);
        });
    }
    const id = crypto.randomUUID();
    const now = Date.now();
    const changed = shouldReconnect ? 1 : 0;
    this.sql.exec(
      `INSERT INTO tock_mcp_servers (id, name, url, headers_json, auth_mode, manager_server_id, enabled, updated_at, allow_tools_json, deny_tools_json)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         url = excluded.url,
         headers_json = excluded.headers_json,
         auth_mode = excluded.auth_mode,
         updated_at = excluded.updated_at,
         allow_tools_json = excluded.allow_tools_json,
         deny_tools_json = excluded.deny_tools_json,
         tool_count = CASE WHEN ? THEN NULL ELSE tool_count END,
         checked_at = CASE WHEN ? THEN NULL ELSE checked_at END,
         last_error = CASE WHEN ? THEN NULL ELSE last_error END,
         last_failure_kind = CASE WHEN ? THEN NULL ELSE last_failure_kind END`,
      id,
      name,
      validatedUrl,
      headersJson,
      authMode,
      id,
      now,
      allowToolsJson,
      denyToolsJson,
      changed,
      changed,
      changed,
      changed,
    );
    this.toolCache.delete(name);
    this.serverCache = null;
    if (shouldReconnect) {
      this.clearIndexedTools(name);
    } else if (policy && ("allowTools" in policy || "denyTools" in policy)) {
      this.pruneDisallowedIndexedTools(name, { allowTools, denyTools });
    }
    return this.findServer(name);
  }

  async connectOAuth(
    name: string,
    url: string,
    callbackHost: string,
  ): Promise<{ id: string; authUrl?: string; clientId?: string; state: string }> {
    const server = await this.upsertServer(name, url, {}, "oauth");
    const serverId = server.managerServerId ?? server.id;
    const callbackUrl = `${callbackHost.replace(/\/$/, "")}/mcp/oauth/callback`;
    const authProvider = new DurableObjectOAuthClientProvider(this.storage, "tock", callbackUrl);
    authProvider.serverId = serverId;
    await this.manager.registerServer(serverId, {
      url: server.url,
      name: server.name,
      callbackUrl,
      transport: {
        authProvider,
        type: "auto",
      },
    });
    try {
      const res = await this.manager.connectToServer(serverId);
      if (res.state === "authenticating") {
        return { id: serverId, state: res.state, authUrl: res.authUrl, clientId: res.clientId };
      }
      if (res.state === "connected") {
        await this.manager.discoverIfConnected(serverId);
      }
      return { id: serverId, state: res.state };
    } catch (err) {
      const live = this.manager.mcpConnections[serverId];
      if (live?.connectionState !== "authenticating") {
        await this.manager.removeServer(serverId).catch((err) => {
          console.warn(`mcp.connectOAuth cleanup removeServer(${serverId}) failed:`, err);
        });
      }
      throw err;
    }
  }

  async freshSignIn(
    idOrName: string,
    callbackHost: string,
  ): Promise<{ id: string; state: string; authUrl: string | null }> {
    const server = this.findServer(idOrName);
    const serverId = server.managerServerId ?? server.id;
    if (!this.manager.mcpConnections[serverId]) {
      const res = await this.connectOAuth(server.name, server.url, callbackHost);
      return { id: serverId, state: res.state, authUrl: res.authUrl ?? null };
    }
    let result = await this.manager.connectToServer(serverId);
    if (result.state === "failed" && /missing authUrl/i.test(result.error ?? "")) {
      const provider = this.manager.mcpConnections[serverId]?.options.transport.authProvider;
      await provider?.invalidateCredentials?.("tokens");
      result = await this.manager.connectToServer(serverId);
    }
    if (result.state === "connected") {
      await this.manager.discoverIfConnected(serverId);
      this.toolCache.delete(server.name);
    }
    return {
      id: serverId,
      state: result.state,
      authUrl: result.state === "authenticating" ? (result.authUrl ?? null) : null,
    };
  }

  async reconnect(idOrName: string, callbackHost?: string): Promise<McpServerView> {
    const server = this.findServer(idOrName);
    const serverId = server.managerServerId ?? server.id;
    this.toolCache.delete(server.name);
    if (server.authMode === "oauth") {
      if (this.manager.mcpConnections[serverId]) {
        const res = await this.manager.connectToServer(serverId);
        if (res.state === "connected") {
          await this.manager.discoverIfConnected(serverId);
        }
        return mcpServerView(this.findServer(server.id), {
          state: res.state,
          authUrl: res.state === "authenticating" ? res.authUrl : undefined,
        });
      }
      if (callbackHost) {
        const res = await this.connectOAuth(server.name, server.url, callbackHost);
        return mcpServerView(this.findServer(server.id), {
          state: res.state,
          authUrl: res.authUrl,
        });
      }
    }
    await this.manager.removeServer(serverId).catch((err) => {
      console.warn(`mcp.reconnect removeServer(${serverId}) failed:`, err);
    });
    const checked = await this.checkServer(server.id);
    return mcpServerView(checked, {
      state: this.manager.mcpConnections[serverId]?.connectionState,
    });
  }

  isOAuthCallback(request: Request): boolean {
    return this.manager.isCallbackRequest(request);
  }

  async handleOAuthCallback(request: Request): Promise<Response> {
    const result = await this.manager.handleCallbackRequest(request);
    if (result.authSuccess && result.serverId) {
      await this.manager.establishConnection(result.serverId).catch((err) => {
        console.warn(`mcp.handleOAuthCallback establishConnection(${result.serverId}) failed:`, err);
      });
      this.toolCache.clear();
      await this.checkServer(result.serverId).catch((err) => {
        console.warn(`mcp.handleOAuthCallback checkServer(${result.serverId}) failed:`, err);
      });
    }
    const wantsJson = (request.headers.get("accept") ?? "").includes("application/json");
    if (wantsJson) {
      return Response.json({
        ok: result.authSuccess,
        serverId: result.serverId,
        ...(result.authSuccess ? {} : { error: result.authError }),
      });
    }
    const redirect = result.authSuccess
      ? `/?mcp=connected&server=${encodeURIComponent(result.serverId ?? "")}`
      : `/?mcp=error&error=${encodeURIComponent(result.authError ?? "oauth_failed")}`;
    return new Response(null, { status: 302, headers: { location: redirect } });
  }

  async deleteServer(idOrName: string): Promise<boolean> {
    const matches = this.listServers().filter((s) => s.id === idOrName || s.name === idOrName);
    if (matches.length === 0) return false;
    for (const s of matches) {
      this.toolCache.delete(s.name);
      await this.manager.removeServer(s.managerServerId ?? s.id).catch((err) => {
        console.warn(`mcp.deleteServer removeServer(${s.name}) failed:`, err);
      });
      this.clearIndexedTools(s.name);
    }
    this.sql.exec(`DELETE FROM tock_mcp_servers WHERE id = ? OR name = ?`, idOrName, idOrName);
    this.serverCache = null;
    return true;
  }

  async setEnabled(idOrName: string, enabled: boolean): Promise<McpServerRecord> {
    const server = this.findServer(idOrName);
    if (!enabled) {
      this.toolCache.delete(server.name);
      await this.manager.removeServer(server.managerServerId ?? server.id).catch((err) => {
        console.warn(`mcp.setEnabled removeServer(${server.name}) failed:`, err);
      });
      this.clearIndexedTools(server.name);
    }
    this.sql.exec(
      `UPDATE tock_mcp_servers SET enabled = ?, updated_at = ? WHERE id = ?`,
      enabled ? 1 : 0,
      Date.now(),
      server.id,
    );
    this.serverCache = null;
    return this.findServer(server.id);
  }

  async checkServer(idOrName: string): Promise<McpServerRecord> {
    const server = this.findServer(idOrName);
    if (!server.enabled) {
      throw new Error(`mcp_server_disabled:${server.name}`);
    }
    try {
      await this.discoverTools(server.name, true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.recordCheck(server.name, null, message, classifyAppFailure(message));
    }
    return this.findServer(server.id);
  }

  private findServer(idOrName: string): McpServerRecord {
    const cached = this.ensureCache();
    const byName = cached.get(idOrName);
    if (byName) return byName;
    for (const server of cached.values()) {
      if (server.id === idOrName || server.managerServerId === idOrName) return server;
    }
    throw new Error(`mcp_server_not_found:${idOrName}`);
  }

  private recordCheck(
    name: string,
    toolCount: number | null,
    error: string | null,
    failureKind: McpFailureKind | null = null,
  ): void {
    const now = Date.now();
    this.sql.exec(
      `UPDATE tock_mcp_servers SET tool_count = ?, checked_at = ?, last_error = ?, last_failure_kind = ? WHERE name = ?`,
      toolCount,
      now,
      error,
      failureKind,
      name,
    );
    const cached = this.serverCache?.get(name);
    if (cached) {
      cached.toolCount = toolCount;
      cached.checkedAt = now;
      cached.lastError = error;
      cached.lastFailureKind = failureKind;
    }
  }

  private mapRow(r: Record<string, SqlStorageValue>): McpServerRecord {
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
      allowTools: parseToolPatternList(r.allow_tools_json),
      denyTools: parseToolPatternList(r.deny_tools_json),
    };
  }

  private getServer(name: string): McpServerRecord | undefined {
    const server = this.ensureCache().get(name);
    return server && server.enabled ? server : undefined;
  }

  private stripPersistedSecrets(serverId: string): void {
    try {
      this.sql.exec(
        `UPDATE cf_agents_mcp_servers SET server_options = NULL WHERE id = ?`,
        serverId,
      );
    } catch {
      return;
    }
  }

  private async ensureConnected(server: McpServerRecord): Promise<string> {
    const serverId = server.managerServerId ?? server.id;
    await this.manager.waitForConnections({ timeout: 5_000 });
    const existing = this.manager.mcpConnections[serverId];
    if (
      existing &&
      (existing.connectionState === "ready" || existing.connectionState === "connected")
    ) {
      return serverId;
    }
    if (server.authMode === "oauth") {
      if (existing && existing.connectionState === "failed") {
        const retry = await this.manager.connectToServer(serverId).catch((err) => {
          console.warn(`mcp.ensureConnected retry connectToServer(${serverId}) failed:`, err);
          return null;
        });
        if (retry && retry.state === "connected") {
          await this.discover(serverId, server.name);
          return serverId;
        }
      }
      throw new Error(`mcp_${server.name}_sign_in_required`);
    }
    const check = this.guards.recordSubrequest(1);
    if (!check.allowed) {
      throw new Error(`subrequest_budget_exceeded_${check.limit}`);
    }
    const rawHeaders = JSON.parse(server.headersJson || "{}") as Record<string, string>;
    const secretRefs = referencedSecrets(server.headersJson);
    const resolvedHeaders = await this.vault.injectRecordForUrl(server.url, rawHeaders);
    const transportType = server.authMode === "sse" ? "sse" : "auto";
    await this.manager.registerServer(serverId, {
      url: server.url,
      name: server.name,
      transport: {
        type: transportType,
        headers: Object.keys(resolvedHeaders).length > 0 ? resolvedHeaders : undefined,
      },
    });
    if (secretRefs.length > 0) {
      this.stripPersistedSecrets(serverId);
      for (const secretName of secretRefs) {
        let bound = this.secretBoundServers.get(secretName);
        if (!bound) {
          bound = new Set();
          this.secretBoundServers.set(secretName, bound);
        }
        bound.add(server.name);
      }
    }
    const conn = await this.manager.connectToServer(serverId);
    if (conn.state === "failed") {
      throw new Error(`mcp_${server.name}_connect_failed: ${conn.error}`);
    }
    if (conn.state === "authenticating") {
      throw new Error(`mcp_${server.name}_auth_required: ${conn.authUrl}`);
    }
    await this.discover(serverId, server.name);
    return serverId;
  }

  private async discover(serverId: string, name: string): Promise<void> {
    const result = await this.manager.discoverIfConnected(serverId);
    if (result && !result.success) {
      throw new Error(`mcp_${name}_discovery_failed: ${result.error ?? result.state}`);
    }
  }

  private clearIndexedTools(serverName: string): void {
    this.sql.exec(`DELETE FROM tock_mcp_tools WHERE server_name = ?`, serverName);
    this.sql.exec(`DELETE FROM tock_mcp_tools_fts WHERE server_name = ?`, serverName);
  }

  private pruneDisallowedIndexedTools(serverName: string, policy: McpToolPolicy): void {
    const existing = this.sql
      .exec<{ tool_name: string }>(`SELECT tool_name FROM tock_mcp_tools WHERE server_name = ?`, serverName)
      .toArray();
    if (existing.length === 0) return;
    let kept = 0;
    for (const row of existing) {
      const toolName = String(row.tool_name);
      if (!isToolAllowed(toolName, policy)) {
        this.sql.exec(
          `DELETE FROM tock_mcp_tools WHERE server_name = ? AND tool_name = ?`,
          serverName,
          toolName,
        );
        this.sql.exec(
          `DELETE FROM tock_mcp_tools_fts WHERE server_name = ? AND tool_name = ?`,
          serverName,
          toolName,
        );
      } else {
        kept++;
      }
    }
    this.recordCheck(serverName, kept, null, null);
  }

  indexTools(serverName: string, rawTools: readonly McpToolDef[]): McpToolDef[] {
    const server = this.getServer(serverName);
    if (!server) {
      throw new Error(`mcp_server_not_found:${serverName}`);
    }
    const filtered = rawTools
      .filter((t) => isToolAllowed(t.name, server))
      .map((t) => ({ ...t, serverName }));
    const now = Date.now();
    this.clearIndexedTools(serverName);
    for (const tool of filtered) {
      this.sql.exec(
        `INSERT INTO tock_mcp_tools (server_name, tool_name, description, input_schema_json, read_only, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        serverName,
        tool.name,
        tool.description,
        JSON.stringify(tool.inputSchema),
        tool.readOnly ? 1 : 0,
        now,
      );
      const tokenizedName = tool.name.replace(/[_.-]+/g, " ");
      const ftsDescription = tool.description
        ? `${tool.description} ${tokenizedName}`
        : tokenizedName;
      this.sql.exec(
        `INSERT INTO tock_mcp_tools_fts (server_name, tool_name, description) VALUES (?, ?, ?)`,
        serverName,
        tool.name,
        ftsDescription,
      );
    }
    this.toolCache.set(serverName, filtered);
    this.recordCheck(serverName, filtered.length, null, null);
    return filtered;
  }

  countIndexedTools(serverName?: string): number {
    const row = serverName
      ? this.sql
          .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tock_mcp_tools WHERE server_name = ?`, serverName)
          .one()
      : this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tock_mcp_tools`).one();
    return Number(row.n ?? 0);
  }

  listIndexedTools(serverName: string): McpToolDef[] {
    const server = this.getServer(serverName);
    if (!server) return [];
    const rows = this.sql
      .exec(
        `SELECT server_name, tool_name, description, input_schema_json, read_only
         FROM tock_mcp_tools
         WHERE server_name = ?
         ORDER BY tool_name ASC`,
        serverName,
      )
      .toArray();
    const out: McpToolDef[] = [];
    for (const r of rows) {
      const name = String(r.tool_name);
      if (!isToolAllowed(name, server)) continue;
      let inputSchema: Record<string, unknown> = { type: "object", properties: {} };
      try {
        inputSchema = JSON.parse(String(r.input_schema_json ?? "{}")) as Record<string, unknown>;
      } catch {
        inputSchema = { type: "object", properties: {} };
      }
      out.push({
        serverName: String(r.server_name),
        name,
        description: String(r.description ?? ""),
        inputSchema,
        readOnly: Number(r.read_only) === 1,
      });
    }
    return out;
  }

  searchTools(
    query: string,
    opts?: { serverName?: string; limit?: number },
  ): { matches: McpToolSummary[]; tools: McpToolDef[] } {
    const ftsQuery = sanitizeMcpFtsQuery(query);
    if (!ftsQuery) return { matches: [], tools: [] };
    const topSchemaLimit = Math.max(1, Math.min(25, Math.floor(opts?.limit ?? 5)));
    const maxCompactHits = Math.max(topSchemaLimit * 4, 20);
    const rows = opts?.serverName
      ? this.sql
          .exec(
            `SELECT t.server_name, t.tool_name, t.description, t.input_schema_json, t.read_only
             FROM tock_mcp_tools_fts f
             JOIN tock_mcp_tools t
               ON t.server_name = f.server_name AND t.tool_name = f.tool_name
             JOIN tock_mcp_servers s
               ON s.name = t.server_name AND s.enabled = 1
             WHERE tock_mcp_tools_fts MATCH ? AND t.server_name = ?
             ORDER BY bm25(tock_mcp_tools_fts) ASC
             LIMIT ?`,
            ftsQuery,
            opts.serverName,
            maxCompactHits,
          )
          .toArray()
      : this.sql
          .exec(
            `SELECT t.server_name, t.tool_name, t.description, t.input_schema_json, t.read_only
             FROM tock_mcp_tools_fts f
             JOIN tock_mcp_tools t
               ON t.server_name = f.server_name AND t.tool_name = f.tool_name
             JOIN tock_mcp_servers s
               ON s.name = t.server_name AND s.enabled = 1
             WHERE tock_mcp_tools_fts MATCH ?
             ORDER BY bm25(tock_mcp_tools_fts) ASC
             LIMIT ?`,
            ftsQuery,
            maxCompactHits,
          )
          .toArray();

    const matches: McpToolSummary[] = [];
    const tools: McpToolDef[] = [];
    for (const r of rows) {
      const serverName = String(r.server_name);
      const name = String(r.tool_name);
      const server = this.getServer(serverName);
      if (!server || !isToolAllowed(name, server)) continue;
      const description = String(r.description ?? "");
      const readOnly = Number(r.read_only) === 1;
      matches.push({
        serverName,
        name,
        description: oneLineDescription(description),
        readOnly,
      });
      if (tools.length < topSchemaLimit) {
        let inputSchema: Record<string, unknown>;
        try {
          inputSchema = JSON.parse(String(r.input_schema_json ?? "{}")) as Record<string, unknown>;
        } catch (err) {
          throw new Error(
            `corrupt_mcp_tool_schema:${serverName}/${name}:${err instanceof Error ? err.message : String(err)}`,
          );
        }
        tools.push({ serverName, name, description, inputSchema, readOnly });
      }
    }
    return { matches, tools };
  }

  async discoverTools(serverName: string, force = false): Promise<McpToolDef[]> {
    if (!force && this.toolCache.has(serverName)) {
      return this.toolCache.get(serverName)!;
    }
    const server = this.getServer(serverName);
    if (!server) {
      throw new Error(`mcp_server_not_found:${serverName}`);
    }
    const serverId = await this.ensureConnected(server);
    if (force) {
      await this.discover(serverId, serverName);
    }
    const list = this.manager.listTools().filter((t) => t.serverId === serverId);
    const rawTools: McpToolDef[] = list.map((t) => ({
      serverName,
      name: t.name,
      description: t.description ?? "",
      inputSchema: (t.inputSchema ?? { type: "object", properties: {} }) as Record<string, unknown>,
      readOnly: t.annotations?.readOnlyHint === true,
    }));
    return this.indexTools(serverName, rawTools);
  }

  async isToolReadOnly(serverName: string, toolName: string): Promise<boolean> {
    const server = this.getServer(serverName);
    if (!server || !isToolAllowed(toolName, server)) return false;
    const serverId = await this.ensureConnected(server);
    const tool = this.manager
      .listTools()
      .find((t) => t.serverId === serverId && t.name === toolName);
    return tool?.annotations?.readOnlyHint === true;
  }

  private isIndexedToolReadOnly(serverName: string, toolName: string): boolean {
    const cached = this.toolCache.get(serverName)?.find((t) => t.name === toolName);
    if (cached) return cached.readOnly;
    const row = this.sql
      .exec<{ read_only: number }>(
        `SELECT read_only FROM tock_mcp_tools WHERE server_name = ? AND tool_name = ? LIMIT 1`,
        serverName,
        toolName,
      )
      .toArray()[0];
    return Number(row?.read_only ?? 0) === 1;
  }

  private async evictConnection(server: McpServerRecord): Promise<void> {
    const serverId = server.managerServerId ?? server.id;
    await this.manager.removeServer(serverId).catch((err) => {
      console.warn(`mcp.evictConnection removeServer(${server.name}) failed:`, err);
    });
  }

  async callTool(
    serverName: string,
    toolName: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    const server = this.getServer(serverName);
    if (!server) {
      throw new Error(`mcp_server_not_found:${serverName}`);
    }
    if (!isToolAllowed(toolName, server)) {
      throw new Error(`mcp_tool_blocked:${serverName}/${toolName}`);
    }
    const check = this.guards.recordSubrequest(1);
    if (!check.allowed) {
      throw new Error(`subrequest_budget_exceeded_${check.limit}`);
    }
    const invoke = async (): Promise<unknown> => {
      const serverId = await this.ensureConnected(server);
      return this.manager.callTool({ serverId, name: toolName, arguments: args });
    };
    let result: unknown;
    try {
      result = await invoke();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const kind = classifyAppFailure(message);
      if (kind === "unreachable" && this.isIndexedToolReadOnly(server.name, toolName)) {
        await this.evictConnection(server);
        try {
          result = await invoke();
        } catch (retryErr) {
          const retryMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
          const retryKind = classifyAppFailure(retryMsg);
          if (retryKind === "auth") await this.evictConnection(server);
          this.recordCheck(server.name, server.toolCount, retryMsg.slice(0, 300), retryKind);
          this.onFailure?.({ serverName: server.name, kind: retryKind, message: retryMsg.slice(0, 300), authMode: server.authMode });
          if (retryKind !== "tool") {
            throw new Error(formatMcpCallError(server.name, retryKind, retryMsg));
          }
          throw retryErr;
        }
      } else {
        if (kind === "auth") await this.evictConnection(server);
        this.recordCheck(server.name, server.toolCount, message.slice(0, 300), kind);
        this.onFailure?.({ serverName: server.name, kind, message: message.slice(0, 300), authMode: server.authMode });
        if (kind !== "tool") {
          throw new Error(formatMcpCallError(server.name, kind, message));
        }
        throw err;
      }
    }
    const toolErr = toolResultError(result);
    if (toolErr) {
      const kind = classifyAppFailure(toolErr);
      if (kind === "auth") await this.evictConnection(server);
      this.recordCheck(server.name, server.toolCount, toolErr.slice(0, 300), kind);
      this.onFailure?.({ serverName: server.name, kind, message: toolErr.slice(0, 300), authMode: server.authMode });
      if (kind !== "tool") {
        throw new Error(formatMcpCallError(server.name, kind, toolErr));
      }
      throw new Error(`${server.name}/${toolName} error: ${toolErr}`);
    }
    const serialized = typeof result === "string" ? result : JSON.stringify(result);
    const safe = await this.vault.redact(serialized);
    try {
      return JSON.parse(safe);
    } catch {
      return safe;
    }
  }
}
