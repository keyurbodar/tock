import type { DomainRuntime } from "../platform/DomainRuntime.js";
import { MCPClientManager } from "agents/mcp/client";
import { DurableObjectOAuthClientProvider } from "agents/mcp/do-oauth-client-provider";
import { newConnectorId } from "@kiko/protocol";
import { McpCallError, runSettledBounded } from "../lib/effect.js";
import { parseJsonStringList } from "../lib/sql.js";
import type { Guards } from "../runtime/Guards.js";
import type { Vault } from "../storage/Vault.js";
import type { McpFailureKind, McpServerRecord, McpServerView } from "../types.js";
import {
  classifyAppFailure,
  formatMcpCallError,
  isToolAllowed,
  mcpServerView,
  normalizePatternList,
  referencedSecrets,
  toolResultError,
  validateMcpUrl,
  type McpFailureEvent,
  type McpToolDef,
  type McpToolPolicy,
  type McpToolSummary,
} from "./policy.js";
import { McpToolIndex } from "./tool-index.js";

export {
  classifyAppFailure,
  isToolAllowed,
  mcpServerView,
  oneLineDescription,
  toolResultError,
  type McpFailureEvent,
  type McpFailureKind,
  type McpToolDef,
  type McpToolPolicy,
  type McpToolSummary,
} from "./policy.js";

const COLUMNS =
  "id, name, url, headers_json, auth_mode, manager_server_id, enabled, updated_at, tool_count, checked_at, last_error, last_failure_kind, allow_tools_json, deny_tools_json";
const FAILURE_NOTIFY_COOLDOWN_MS = 60_000;

export class McpHub {
  private readonly storage: DurableObjectStorage;
  private readonly sql: SqlStorage;
  private readonly vault: Vault["Service"];
  private readonly guards: Guards["Service"];
  private readonly index: McpToolIndex;
  private readonly onFailure?: (event: McpFailureEvent) => void;
  private readonly lastFailureNotifiedAt = new Map<string, number>();
  private readonly toolCache = new Map<string, McpToolDef[]>();
  private readonly connecting = new Map<string, Promise<string>>();
  private serverCache: Map<string, McpServerRecord> | null = null;
  private readonly secretBoundServers = new Map<string, Set<string>>();
  readonly manager: MCPClientManager;

  constructor(
    private readonly domain: DomainRuntime,
    storage: DurableObjectStorage,
    vault: Vault["Service"],
    guards: Guards["Service"],
    manager?: MCPClientManager,
    onFailure?: (event: McpFailureEvent) => void,
  ) {
    this.storage = storage;
    this.sql = storage.sql;
    this.vault = vault;
    this.guards = guards;
    this.index = new McpToolIndex(storage.sql);
    this.manager = manager ?? new MCPClientManager("kiko", "0.1.0");
    this.onFailure = onFailure;
  }

  private ensureCache(): Map<string, McpServerRecord> {
    if (this.serverCache) return this.serverCache;
    const rows = this.sql.exec(`SELECT ${COLUMNS} FROM tock_mcp_servers ORDER BY name ASC`).toArray();
    this.serverCache = new Map(rows.map((r) => { const rec = this.mapRow(r); return [rec.name, rec]; }));
    return this.serverCache;
  }

  listServers(): McpServerRecord[] {
    return [...this.ensureCache().values()];
  }

  listServerViews(): McpServerView[] {
    const storedById = new Map(this.manager.listServers().map((s) => [s.id, s] as const));
    return this.listServers().map((server) => {
      const sid = server.managerServerId ?? server.id;
      return mcpServerView(server, {
        state: this.manager.mcpConnections[sid]?.connectionState,
        authUrl: storedById.get(sid)?.auth_url ?? undefined,
      });
    });
  }

  private async removeConnection(serverId: string, label: string): Promise<void> {
    await this.manager.removeServer(serverId).catch((err) => {
      console.warn(`mcp.${label} removeServer(${serverId}) failed:`, err);
    });
  }

  private async evictConnection(server: McpServerRecord): Promise<void> {
    const serverId = server.managerServerId ?? server.id;
    if (server.authMode === "oauth") {
      if (this.manager.mcpConnections[serverId]) {
        await this.manager.closeConnection?.(serverId)?.catch((err) => {
          console.warn(`mcp.evictConnection closeConnection(${server.name}) failed:`, err);
        });
      }
      return;
    }
    await this.removeConnection(serverId, `evictConnection(${server.name})`);
  }

  async dropOrphanServers(): Promise<void> {
    const knownIds = new Set(this.listServers().map((s) => s.managerServerId ?? s.id));
    for (const s of this.manager.listServers?.() ?? []) {
      if (!knownIds.has(s.id)) {
        await this.removeConnection(s.id, "dropOrphanServers");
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
      await this.evictConnection(server);
    }
    this.secretBoundServers.delete(secretName);
  }

  async upsertServer(
    name: string,
    url: string,
    headers?: Record<string, string>,
    authMode: "headers" | "oauth" | "sse" = "headers",
    policy?: McpToolPolicy,
    // Optional explicit ID for a brand-new server. When omitted (the norm for
    // custom MCP registrations) a canonical `conn_…` prefixed ULID is minted.
    // An existing server keeps its original ID so manager/OAuth registrations
    // keyed by it stay valid across updates.
    explicitId?: string,
  ): Promise<McpServerRecord> {
    const validatedUrl = validateMcpUrl(url);
    const previous = this.ensureCache().get(name);
    const headersJson = headers ? JSON.stringify(headers) : (previous?.headersJson ?? "{}");
    const allowTools =
      policy && "allowTools" in policy ? normalizePatternList(policy.allowTools) : (previous?.allowTools ?? null);
    const denyTools =
      policy && "denyTools" in policy ? normalizePatternList(policy.denyTools) : (previous?.denyTools ?? null);
    const shouldReconnect =
      previous !== undefined &&
      (authMode !== "oauth" ||
        previous.url !== validatedUrl ||
        previous.headersJson !== headersJson ||
        previous.authMode !== authMode);
    if (previous && shouldReconnect) {
      await this.removeConnection(previous.managerServerId ?? previous.id, `upsertServer(${name})`);
    }
    const requestedId = explicitId?.trim() || undefined;
    const id = previous?.id ?? requestedId ?? newConnectorId();
    const changed = shouldReconnect ? 1 : 0;
    this.sql.exec(
      `INSERT INTO tock_mcp_servers (id, name, url, headers_json, auth_mode, manager_server_id, enabled, updated_at, allow_tools_json, deny_tools_json)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         url = excluded.url, headers_json = excluded.headers_json, auth_mode = excluded.auth_mode,
         updated_at = excluded.updated_at, allow_tools_json = excluded.allow_tools_json, deny_tools_json = excluded.deny_tools_json,
         tool_count = CASE WHEN ? THEN NULL ELSE tool_count END, checked_at = CASE WHEN ? THEN NULL ELSE checked_at END,
         last_error = CASE WHEN ? THEN NULL ELSE last_error END, last_failure_kind = CASE WHEN ? THEN NULL ELSE last_failure_kind END`,
      id, name, validatedUrl, headersJson, authMode, id, Date.now(),
      allowTools ? JSON.stringify(allowTools) : null, denyTools ? JSON.stringify(denyTools) : null,
      changed, changed, changed, changed,
    );
    this.toolCache.delete(name);
    this.serverCache = null;
    if (shouldReconnect) {
      this.index.clear(name);
    } else if (policy && ("allowTools" in policy || "denyTools" in policy)) {
      const kept = this.index.pruneDisallowed(name, { allowTools, denyTools });
      if (kept !== null) this.recordCheck(name, kept, null, null);
    }
    return this.findServer(name);
  }

  private createOAuthProvider(
    serverId: string,
    callbackUrl: string,
    clientId?: string,
  ): DurableObjectOAuthClientProvider {
    const authProvider = new DurableObjectOAuthClientProvider(this.storage, "kiko", callbackUrl);
    authProvider.serverId = serverId;
    if (clientId) authProvider.clientId = clientId;
    return authProvider;
  }

  private isAuthConnectError(error: string | undefined): boolean {
    if (!error) return false;
    return /\b401\b|invalid_grant|token_revoked|invalid_token|unauthorized/i.test(error);
  }

  private async connectWithTokenRetry(serverId: string, opts?: { readonly freshSignIn?: boolean }) {
    let result = await this.manager.connectToServer(serverId);
    if (result.state === "failed") {
      const authFailure = this.isAuthConnectError(result.error);
      // Only invalidate stored tokens on auth-specific failures (or an explicit
      // fresh sign-in). Transient 5xx/DNS/timeout failures keep valid tokens.
      if (!authFailure && !opts?.freshSignIn) {
        return result;
      }
      await this.manager.mcpConnections[serverId]?.options.transport.authProvider?.invalidateCredentials?.("tokens");
      result = await this.manager.connectToServer(serverId);
    }
    return result;
  }

  async connectOAuth(
    name: string,
    url: string,
    callbackHost: string,
  ): Promise<{ id: string; authUrl?: string; clientId?: string; state: string }> {
    const server = await this.upsertServer(name, url, {}, "oauth");
    const serverId = server.managerServerId ?? server.id;
    const callbackUrl = `${callbackHost.replace(/\/$/, "")}/mcp/oauth/callback`;
    await this.manager.registerServer(serverId, {
      url: server.url,
      name: server.name,
      callbackUrl,
      transport: { authProvider: this.createOAuthProvider(serverId, callbackUrl), type: "auto" },
    });
    try {
      const res = await this.connectWithTokenRetry(serverId);
      if (res.state === "authenticating") {
        return { id: serverId, state: res.state, authUrl: res.authUrl, clientId: res.clientId };
      }
      if (res.state === "connected") {
        await this.manager.discoverIfConnected(serverId);
      }
      return { id: serverId, state: res.state };
    } catch (err) {
      if (this.manager.mcpConnections[serverId]?.connectionState !== "authenticating") {
        await this.removeConnection(serverId, "connectOAuth cleanup");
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
    const result = await this.connectWithTokenRetry(serverId, { freshSignIn: true });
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
        const res = await this.connectWithTokenRetry(serverId);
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
        return mcpServerView(this.findServer(server.id), { state: res.state, authUrl: res.authUrl });
      }
    }
    await this.evictConnection(server);
    const checked = await this.checkServer(server.id);
    return mcpServerView(checked, { state: this.manager.mcpConnections[serverId]?.connectionState });
  }

  isOAuthCallback(request: Request): boolean {
    return this.manager.isCallbackRequest(request);
  }

  async handleOAuthCallback(request: Request): Promise<Response> {
    const state = new URL(request.url).searchParams.get("state");
    const stateParts = state ? state.split(".") : [];
    const targetServerId = stateParts.length === 2 ? stateParts[1] : null;
    if (targetServerId && !this.manager.mcpConnections[targetServerId]) {
      const server = this.listServers().find(
        (s) => (s.managerServerId ?? s.id) === targetServerId || s.id === targetServerId,
      );
      if (server) {
        await this.restoreOAuthConnection(server, targetServerId);
      } else {
        const stored = this.manager.listServers?.().find((s) => s.id === targetServerId);
        if (stored?.callback_url) {
          await this.manager.registerServer(targetServerId, {
            url: stored.server_url,
            name: stored.name,
            callbackUrl: stored.callback_url,
            clientId: stored.client_id ?? undefined,
            authUrl: stored.auth_url ?? undefined,
            transport: {
              authProvider: this.createOAuthProvider(targetServerId, stored.callback_url, stored.client_id ?? undefined),
              type: "auto",
            },
          });
        }
      }
    }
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
    if ((request.headers.get("accept") ?? "").includes("application/json")) {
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
    // Accept the canonical `conn_…` ID, a legacy UUID/name, or the manager ID.
    const matches = this.listServers().filter(
      (s) => s.id === idOrName || s.name === idOrName || s.managerServerId === idOrName,
    );
    if (matches.length === 0) return false;
    for (const s of matches) {
      this.toolCache.delete(s.name);
      this.clearFailureCooldown(s.id);
      await this.removeConnection(s.managerServerId ?? s.id, `deleteServer(${s.name})`);
      this.index.clear(s.name);
      if (isComposioEndpoint(s.url)) {
        this.sql.exec(`DELETE FROM tock_meta WHERE key = ?`, COMPOSIO_CONNECTED_TOOLKITS_META_KEY);
      }
    }
    this.sql.exec(
      `DELETE FROM tock_mcp_servers WHERE id = ? OR name = ? OR manager_server_id = ?`,
      idOrName,
      idOrName,
      idOrName,
    );
    this.serverCache = null;
    return true;
  }

  async setEnabled(idOrName: string, enabled: boolean): Promise<McpServerRecord> {
    const server = this.findServer(idOrName);
    if (!enabled) {
      this.toolCache.delete(server.name);
      await this.evictConnection(server);
      this.index.clear(server.name);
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
      toolCount, now, error, failureKind, name,
    );
    const cached = this.serverCache?.get(name);
    if (cached) Object.assign(cached, { toolCount, checkedAt: now, lastError: error, lastFailureKind: failureKind });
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
        kind === "auth" || kind === "rate_limited" || kind === "unreachable" || kind === "tool" ? kind : null,
      allowTools: parseJsonStringList(r.allow_tools_json),
      denyTools: parseJsonStringList(r.deny_tools_json),
    };
  }

  private getServer(name: string): McpServerRecord | undefined {
    const server = this.ensureCache().get(name);
    return server?.enabled ? server : undefined;
  }

  private stripPersistedSecrets(serverId: string): void {
    try {
      this.sql.exec(`UPDATE cf_agents_mcp_servers SET server_options = NULL WHERE id = ?`, serverId);
    } catch {
      return;
    }
  }

  private isConnectionReady(serverId: string): boolean {
    const state = this.manager.mcpConnections[serverId]?.connectionState;
    return state === "ready" || state === "connected";
  }

  private clearFailureCooldown(serverId: string): void {
    const prefix = `${serverId}:`;
    for (const key of this.lastFailureNotifiedAt.keys()) {
      if (key.startsWith(prefix)) {
        this.lastFailureNotifiedAt.delete(key);
      }
    }
  }

  private clearLastError(name: string): void {
    const cached = this.serverCache?.get(name);
    if (cached) {
      this.clearFailureCooldown(cached.id);
    }
    if (cached && cached.lastError === null && cached.lastFailureKind === null) {
      return;
    }
    this.sql.exec(
      `UPDATE tock_mcp_servers SET last_error = NULL, last_failure_kind = NULL WHERE name = ?`,
      name,
    );
    if (cached) {
      cached.lastError = null;
      cached.lastFailureKind = null;
    }
  }

  private async ensureConnected(server: McpServerRecord): Promise<string> {
    const serverId = server.managerServerId ?? server.id;
    if (this.isConnectionReady(serverId)) {
      this.clearLastError(server.name);
      return serverId;
    }
    const inflight = this.connecting.get(serverId);
    if (inflight) return inflight;
    const promise = this.connectServer(server, serverId)
      .then((connectedId) => {
        this.clearLastError(server.name);
        return connectedId;
      })
      .finally(() => {
        if (this.connecting.get(serverId) === promise) {
          this.connecting.delete(serverId);
        }
      });
    this.connecting.set(serverId, promise);
    return promise;
  }

  private async restoreOAuthConnection(server: McpServerRecord, serverId: string): Promise<void> {
    if (this.manager.mcpConnections[serverId]) return;
    await this.manager.restoreConnectionsFromStorage?.("kiko").catch((err) => {
      console.warn(`mcp.ensureConnected restoreConnectionsFromStorage(${serverId}) failed:`, err);
    });
    if (this.manager.mcpConnections[serverId]) {
      await this.manager.waitForConnections({ timeout: 5_000 });
      return;
    }
    const stored = this.manager.listServers?.().find((s) => s.id === serverId);
    if (!stored?.callback_url) return;
    await this.manager.registerServer(serverId, {
      url: server.url,
      name: server.name,
      callbackUrl: stored.callback_url,
      clientId: stored.client_id ?? undefined,
      authUrl: stored.auth_url ?? undefined,
      transport: {
        authProvider: this.createOAuthProvider(serverId, stored.callback_url, stored.client_id ?? undefined),
        type: "auto",
      },
    });
  }

  private async connectServer(server: McpServerRecord, serverId: string): Promise<string> {
    await this.manager.waitForConnections({ timeout: 5_000 });
    if (this.isConnectionReady(serverId)) {
      return serverId;
    }
    if (server.authMode === "oauth") {
      await this.restoreOAuthConnection(server, serverId);
      if (this.isConnectionReady(serverId)) {
        return serverId;
      }
      if (this.manager.mcpConnections[serverId]?.connectionState !== "authenticating") {
        const retry = await this.manager.connectToServer(serverId).catch((err) => {
          // Propagate the real connect error instead of masking it as sign-in required.
          throw err instanceof Error ? err : new Error(String(err));
        });
        if (retry.state === "failed") {
          throw new Error(`mcp_${server.name}_connect_failed: ${retry.error}`);
        }
        if (retry.state !== "authenticating") {
          await this.discover(serverId, server.name);
          return serverId;
        }
      }
      throw new Error(`mcp_${server.name}_sign_in_required`);
    }
    const check = this.domain.runSync(this.guards.recordSubrequest(1));
    if (!check.allowed) {
      throw new Error(`subrequest_budget_exceeded_${check.limit}`);
    }
    const rawHeaders = JSON.parse(server.headersJson || "{}") as Record<string, string>;
    const secretRefs = referencedSecrets(server.headersJson);
    const resolvedHeaders = await this.domain.runPromise(this.vault.injectRecordForUrl(server.url, rawHeaders));
    // Detect unresolved {{secret:...}} templates before connecting: sending the
    // literal placeholder would fail with a misleading auth error (and the
    // placeholder must never reach the remote server).
    const unresolvedSecret = (value: string) => /\{\{\s*secret:[^}]+\}\}/i.exec(value)?.[0];
    const unresolvedInUrl = unresolvedSecret(server.url);
    if (unresolvedInUrl) {
      throw new Error(`mcp_${server.name}_unresolved_secret:${unresolvedInUrl}`);
    }
    for (const value of Object.values(resolvedHeaders)) {
      const unresolved = unresolvedSecret(value);
      if (unresolved) {
        throw new Error(`mcp_${server.name}_unresolved_secret:${unresolved}`);
      }
    }
    if (secretRefs.length > 0 && this.manager.mcpConnections[serverId] && !this.isConnectionReady(serverId)) {
      await this.evictConnection(server);
    }
    await this.manager.registerServer(serverId, {
      url: server.url,
      name: server.name,
      transport: {
        type: server.authMode === "sse" ? "sse" : "auto",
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

  indexTools(serverName: string, rawTools: readonly McpToolDef[]): McpToolDef[] {
    const server = this.getServer(serverName);
    if (!server) {
      throw new Error(`mcp_server_not_found:${serverName}`);
    }
    const filtered = this.index.replace(serverName, server, rawTools);
    this.toolCache.set(serverName, filtered);
    this.recordCheck(serverName, filtered.length, null, null);
    return filtered;
  }

  countIndexedTools(serverName?: string): number {
    return this.index.count(serverName);
  }

  listIndexedTools(serverName: string): McpToolDef[] {
    const server = this.getServer(serverName);
    return server ? this.index.list(serverName, server) : [];
  }

  searchTools(
    query: string,
    opts?: { serverName?: string; limit?: number },
  ): { matches: McpToolSummary[]; tools: McpToolDef[] } {
    return this.index.search(query, (name) => this.getServer(name), opts);
  }

  indexMcpTools(
    serverName: string,
    tools: ReadonlyArray<{ name: string; description: string; inputSchemaJson: string; readOnly: boolean }>,
  ): { indexed: string[] } {
    const defs: McpToolDef[] = tools.map((t) => ({
      serverName, name: t.name, description: t.description,
      inputSchema: JSON.parse(t.inputSchemaJson || "{}") as Record<string, unknown>, readOnly: t.readOnly,
    }));
    return { indexed: this.indexTools(serverName, defs).map((t) => t.name) };
  }

  searchMcpTools(query: string, opts?: { serverName?: string; limit?: number }) {
    const res = this.searchTools(query, opts);
    return {
      matches: res.matches,
      tools: res.tools.map((t) => ({
        serverName: t.serverName, name: t.name, description: t.description,
        inputSchemaJson: JSON.stringify(t.inputSchema), readOnly: t.readOnly,
      })),
    };
  }

  async discoverTools(serverName: string, force = false): Promise<McpToolDef[]> {
    if (!force) {
      const cached = this.toolCache.get(serverName);
      if (cached) return cached;
      const indexed = this.listIndexedTools(serverName);
      if (indexed.length > 0) {
        this.toolCache.set(serverName, indexed);
        return indexed;
      }
    }
    const server = this.getServer(serverName);
    if (!server) {
      throw new Error(`mcp_server_not_found:${serverName}`);
    }
    const serverId = await this.ensureConnected(server);
    if (force) {
      await this.discover(serverId, serverName);
    }
    const rawTools: McpToolDef[] = this.manager
      .listTools()
      .filter((t) => t.serverId === serverId)
      .map((t) => ({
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
    const cached = this.toolCache.get(serverName)?.find((t) => t.name === toolName);
    if (cached !== undefined) return cached.readOnly;
    const indexed = this.index.getReadOnly(serverName, toolName);
    if (indexed !== null) return indexed;
    const serverId = await this.ensureConnected(server);
    const tool = this.manager.listTools().find((t) => t.serverId === serverId && t.name === toolName);
    return tool?.annotations?.readOnlyHint === true;
  }

  async prewarmEnabled(): Promise<void> {
    const enabled = this.listServers().filter((s) => s.enabled);
    if (enabled.length === 0) return;
    await runSettledBounded(enabled, 4, async (server) => {
      await this.ensureConnected(server);
    });
  }

  private isIndexedToolReadOnly(serverName: string, toolName: string): boolean {
    const cached = this.toolCache.get(serverName)?.find((t) => t.name === toolName);
    return cached ? cached.readOnly : this.index.isReadOnly(serverName, toolName);
  }

  private formatFailureNotification(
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

  private emitFailureNotification(
    server: McpServerRecord,
    kind: McpFailureKind,
    rawMessage: string,
  ): void {
    if (!this.onFailure) return;
    const key = `${server.id}:${kind}`;
    const now = Date.now();
    const lastNotified = this.lastFailureNotifiedAt.get(key);
    if (lastNotified !== undefined && now - lastNotified < FAILURE_NOTIFY_COOLDOWN_MS) {
      return;
    }
    this.lastFailureNotifiedAt.set(key, now);
    this.onFailure({
      serverName: server.name,
      kind,
      message: this.formatFailureNotification(server.name, kind, rawMessage),
      authMode: server.authMode,
    });
  }

  private async handleToolFailure(
    server: McpServerRecord,
    message: string,
    rawErr: unknown,
    evict = false,
    silent = false,
  ): Promise<never> {
    const kind = classifyAppFailure(message);
    if (evict || kind === "auth") {
      await this.evictConnection(server);
      if (kind === "auth") {
        this.toolCache.delete(server.name);
        this.index.clear(server.name);
      }
    }
    const clipped = message.slice(0, 300);
    this.recordCheck(server.name, kind === "auth" ? null : server.toolCount, clipped, kind);
    if (!silent) {
      this.emitFailureNotification(server, kind, clipped);
    }
    if (kind !== "tool") {
      throw new McpCallError({
        serverName: server.name,
        kind,
        detail: formatMcpCallError(server.name, kind, message),
      });
    }
    throw rawErr;
  }

  async callTool(
    serverName: string,
    toolName: string,
    args: Record<string, unknown> = {},
    opts?: { silent?: boolean },
  ): Promise<unknown> {
    const server = this.getServer(serverName);
    if (!server) {
      throw new Error(`mcp_server_not_found:${serverName}`);
    }
    if (!isToolAllowed(toolName, server)) {
      throw new Error(`mcp_tool_blocked:${serverName}/${toolName}`);
    }
    const check = this.domain.runSync(this.guards.recordSubrequest(1));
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
      if (classifyAppFailure(message) === "unreachable" && this.isIndexedToolReadOnly(server.name, toolName)) {
        await this.evictConnection(server);
        try {
          result = await invoke();
        } catch (retryErr) {
          const retryMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
          await this.handleToolFailure(server, retryMsg, retryErr, false, opts?.silent);
        }
      } else {
        await this.handleToolFailure(server, message, err, false, opts?.silent);
      }
    }
    const toolErr = toolResultError(result);
    if (toolErr) {
      await this.handleToolFailure(server, toolErr, new Error(`${server.name}/${toolName} error: ${toolErr}`), false, opts?.silent);
    }
    this.clearLastError(server.name);
    const serialized = typeof result === "string" ? result : JSON.stringify(result);
    const safe = await this.domain.runPromise(this.vault.redact(serialized));
    try {
      return JSON.parse(safe);
    } catch {
      return safe;
    }
  }

  private findComposioServer(): McpServerRecord | undefined {
    return this.listServers().find((s) => s.enabled && isComposioEndpoint(s.url));
  }

  listConnectedComposioToolkits(): string[] {
    if (!this.findComposioServer()) return [];
    const row = this.sql
      .exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = ?`, COMPOSIO_CONNECTED_TOOLKITS_META_KEY)
      .toArray()[0];
    if (!row?.value) return [];
    try {
      const parsed = JSON.parse(row.value);
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.toLowerCase())
        : [];
    } catch {
      return [];
    }
  }

  private setComposioToolkitConnected(slug: string, connected: boolean): void {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) return;
    const current = new Set(this.listConnectedComposioToolkits());
    if (connected) current.add(normalized);
    else current.delete(normalized);
    this.sql.exec(
      `INSERT OR REPLACE INTO tock_meta (key, value) VALUES (?, ?)`,
      COMPOSIO_CONNECTED_TOOLKITS_META_KEY,
      JSON.stringify([...current].sort()),
    );
  }

  async manageComposioToolkit(
    slug: string,
    action: "status" | "connect" | "reconnect" | "disconnect" = "connect",
  ): Promise<{
    hubConnected: boolean;
    connected: boolean;
    status: string;
    redirectUrl?: string;
    accountId?: string;
    accounts?: Array<{ id: string; label?: string; status?: string }>;
    manageUrl?: string;
    message?: string;
  }> {
    const normalized = slug.trim().toLowerCase();
    const server = this.findComposioServer();
    if (action === "disconnect") {
      this.setComposioToolkitConnected(normalized, false);
      return {
        hubConnected: Boolean(server),
        connected: false,
        status: "DISCONNECTED",
        accounts: [],
        manageUrl: COMPOSIO_MANAGE_DASHBOARD_URL,
        message: "Disconnected in Kiko. To revoke upstream OAuth tokens, open Composio Connect.",
      };
    }
    if (!server) {
      return {
        hubConnected: false,
        connected: false,
        status: "hub_disconnected",
        manageUrl: COMPOSIO_MANAGE_DASHBOARD_URL,
        message: "Connect Composio first to authorize individual apps.",
      };
    }

    if (action === "status") {
      const checked = await this.checkComposioToolkitReadOnly(server.name, normalized);
      if (checked !== null) {
        this.setComposioToolkitConnected(normalized, checked);
        return {
          hubConnected: true,
          connected: checked,
          status: checked ? "ACTIVE" : "NOT_CONNECTED",
          manageUrl: COMPOSIO_MANAGE_DASHBOARD_URL,
        };
      }
      const alreadyKnown = this.listConnectedComposioToolkits().includes(normalized);
      return {
        hubConnected: true,
        connected: alreadyKnown,
        status: alreadyKnown ? "ACTIVE" : "NOT_CONNECTED",
        manageUrl: COMPOSIO_MANAGE_DASHBOARD_URL,
      };
    }

    const raw = await this.callTool(server.name, "COMPOSIO_MANAGE_CONNECTIONS", {
      toolkits: [normalized],
      reinitiate_all: action === "reconnect",
    });

    const parsed = parseComposioManageResult(raw, normalized);
    const connected = action !== "reconnect" && parsed.connected;
    if (parsed.recognized) {
      this.setComposioToolkitConnected(normalized, connected);
    }

    return {
      hubConnected: true,
      connected,
      status: parsed.status,
      manageUrl: COMPOSIO_MANAGE_DASHBOARD_URL,
      ...(parsed.redirectUrl ? { redirectUrl: parsed.redirectUrl } : {}),
      ...(parsed.accountId ? { accountId: parsed.accountId } : {}),
      ...(parsed.accounts.length > 0 ? { accounts: parsed.accounts } : {}),
      ...(parsed.message ? { message: parsed.message } : {}),
    };
  }

  private async checkComposioToolkitReadOnly(serverName: string, slug: string): Promise<boolean | null> {
    try {
      const raw = await this.callTool(
        serverName,
        "COMPOSIO_SEARCH_TOOLS",
        {
          queries: [{ use_case: `list actions in ${slug}` }],
        },
        { silent: true },
      );
      const statuses = parseComposioSearchConnectionStatuses(raw);
      for (const [k, active] of statuses.entries()) {
        this.setComposioToolkitConnected(k, active);
      }
      if (statuses.has(slug)) return statuses.get(slug)!;
      return null;
    } catch {
      return null;
    }
  }

  async syncComposioConnectedToolkits(candidateSlugs: readonly string[]): Promise<string[]> {
    const server = this.findComposioServer();
    if (!server) return [];
    const lastSyncRow = this.sql
      .exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = ?`, COMPOSIO_LAST_SYNC_META_KEY)
      .toArray()[0];
    const lastSync = lastSyncRow?.value ? Number(lastSyncRow.value) : 0;
    const now = Date.now();
    if (Number.isFinite(lastSync) && now - lastSync < COMPOSIO_SYNC_TTL_MS) {
      return this.listConnectedComposioToolkits();
    }
    const top = candidateSlugs
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s && s !== "composio")
      .slice(0, 12);
    if (top.length === 0) return this.listConnectedComposioToolkits();
    try {
      const raw = await this.callTool(
        server.name,
        "COMPOSIO_SEARCH_TOOLS",
        {
          queries: top.map((slug) => ({ use_case: `use ${slug}` })),
        },
        { silent: true },
      );
      const statuses = parseComposioSearchConnectionStatuses(raw);
      for (const [k, active] of statuses.entries()) {
        this.setComposioToolkitConnected(k, active);
      }
      this.sql.exec(
        `INSERT OR REPLACE INTO tock_meta (key, value) VALUES (?, ?)`,
        COMPOSIO_LAST_SYNC_META_KEY,
        String(Date.now()),
      );
    } catch {
      // non-fatal; keep existing tracked set. Stamp a short negative backoff so a
      // broken/unreachable hub is not retried on every call, but retries after 2 minutes.
      this.sql.exec(
        `INSERT OR REPLACE INTO tock_meta (key, value) VALUES (?, ?)`,
        COMPOSIO_LAST_SYNC_META_KEY,
        String(now - COMPOSIO_SYNC_TTL_MS + 120_000),
      );
    }
    return this.listConnectedComposioToolkits();
  }
}

const COMPOSIO_CONNECTED_TOOLKITS_META_KEY = "composio_connected_toolkits";
const COMPOSIO_LAST_SYNC_META_KEY = "composio_last_sync_at";
const COMPOSIO_SYNC_TTL_MS = 10 * 60_000;
const COMPOSIO_MANAGE_DASHBOARD_URL = "https://connect.composio.dev";

const INACTIVE_COMPOSIO_STATUSES = new Set([
  "INITIATED",
  "INITIALIZING",
  "PENDING",
  "EXPIRED",
  "FAILED",
  "INACTIVE",
  "DISCONNECTED",
  "NOT_CONNECTED",
  "REVOKED",
  "ERROR",
]);

const ACTIVE_COMPOSIO_STATUSES = new Set(["ACTIVE", "CONNECTED", "ALREADY_CONNECTED"]);

function isComposioEntryActive(entry: Record<string, unknown>): boolean {
  const entryStatus = typeof entry.status === "string" ? entry.status.trim().toUpperCase() : "";
  if (INACTIVE_COMPOSIO_STATUSES.has(entryStatus)) return false;

  const activeConn = asRecord(entry.active_connection);
  const nestedConn = asRecord(entry.connection);
  const activeConnStatus =
    typeof activeConn?.status === "string" ? activeConn.status.trim().toUpperCase() : "";
  if (INACTIVE_COMPOSIO_STATUSES.has(activeConnStatus)) return false;

  const nestedConnStatus =
    typeof nestedConn?.status === "string" ? nestedConn.status.trim().toUpperCase() : "";
  if (INACTIVE_COMPOSIO_STATUSES.has(nestedConnStatus)) return false;

  const hasConnectedAccountId =
    typeof entry.connected_account_id === "string" && entry.connected_account_id.trim().length > 0;

  return (
    ACTIVE_COMPOSIO_STATUSES.has(entryStatus) ||
    entry.has_active_connection === true ||
    entry.active_connection === true ||
    activeConn !== null ||
    entry.connected === true ||
    entry.is_active === true ||
    hasConnectedAccountId
  );
}

function textIndicatesActiveConnection(text: string): boolean {
  if (!text) return false;
  if (
    /\b(?:no|not|without|never|lacks?|missing|zero)\s+(?:an?\s+)?(?:active\s+connection|already\s+connected|connected\s+account)\b/i.test(
      text,
    ) ||
    /\b(?:does\s+not|doesn't|do\s+not|don't)\s+have\s+(?:an?\s+)?active\s+connection\b/i.test(text) ||
    /\bstatus["']?\s*[:=]\s*["']?(?:inactive|expired|failed|initiated|pending|not_connected|disconnected|revoked)\b/i.test(
      text,
    )
  ) {
    return false;
  }
  return /\b(?:already\s+connected|active\s+connection|status["']?\s*[:=]\s*["']?active)\b/i.test(text);
}

export function parseComposioSearchConnectionStatuses(raw: unknown): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const textChunks: string[] = [];
  const root = asRecord(raw);
  if (root && Array.isArray(root.content)) {
    for (const block of root.content) {
      const rec = asRecord(block);
      if (rec && typeof rec.text === "string") textChunks.push(rec.text);
    }
  } else if (typeof raw === "string") {
    textChunks.push(raw);
  }
  let payload: Record<string, unknown> | null = root;
  const combinedText = textChunks.join("\n").trim();
  if (combinedText) {
    try {
      const parsed = JSON.parse(combinedText);
      const parsedRec = asRecord(parsed);
      if (parsedRec) payload = parsedRec;
    } catch {
      // ignore non-JSON
    }
  }
  if (!payload) return out;
  if (payload.isError === true || payload.success === false || payload.ok === false) return out;

  const visit = (node: unknown) => {
    const rec = asRecord(node);
    if (!rec) return;
    const statusLists = [
      rec.toolkit_connection_statuses,
      rec.connection_statuses,
      asRecord(rec.data)?.toolkit_connection_statuses,
      asRecord(rec.data)?.connection_statuses,
    ];
    for (const list of statusLists) {
      if (Array.isArray(list)) {
        for (const item of list) {
          const entry = asRecord(item);
          if (!entry) continue;
          const slug = String(entry.toolkit ?? entry.slug ?? entry.app ?? "").trim().toLowerCase();
          if (!slug) continue;
          out.set(slug, isComposioEntryActive(entry));
        }
      } else {
        const map = asRecord(list);
        if (map) {
          for (const [k, v] of Object.entries(map)) {
            const slug = k.trim().toLowerCase();
            if (!slug) continue;
            if (typeof v === "boolean") {
              out.set(slug, v);
            } else {
              const entry = asRecord(v);
              if (!entry) continue;
              out.set(slug, isComposioEntryActive(entry));
            }
          }
        }
      }
    }
    const results = asRecord(rec.data)?.results ?? rec.results;
    if (Array.isArray(results)) {
      for (const r of results) visit(r);
    }
  };
  visit(payload);
  return out;
}

function isComposioEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase() === "connect.composio.dev";
  } catch {
    return url.trim().toLowerCase().startsWith("https://connect.composio.dev");
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function findToolkitEntry(obj: Record<string, unknown>, slug: string): Record<string, unknown> | null {
  const dataRec = asRecord(obj.data);
  const arrayCandidates = [dataRec?.results, obj.results, dataRec?.connections, obj.connections];
  for (const arr of arrayCandidates) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      const rec = asRecord(item);
      if (!rec) continue;
      const key = String(rec.toolkit ?? rec.slug ?? rec.app ?? rec.appName ?? "").toLowerCase();
      if (key === slug) return rec;
    }
  }

  const mapCandidates = [
    asRecord(dataRec?.results),
    asRecord(obj.results),
    asRecord(dataRec?.connections),
    asRecord(obj.connections),
    dataRec,
    obj,
  ];
  for (const map of mapCandidates) {
    if (!map) continue;
    for (const [k, v] of Object.entries(map)) {
      if (k.toLowerCase() === slug) {
        const rec = asRecord(v);
        if (rec) return rec;
      }
    }
  }
  return null;
}

function extractConnectLinkUrl(text: string): string | undefined {
  const match = text.match(/https:\/\/(?:connect|dashboard|backend)\.composio\.dev\/link\/[^\s"'<>)\]]+/i);
  return match?.[0];
}

function extractComposioAccounts(
  target: Record<string, unknown> | null,
  nestedConn: Record<string, unknown> | null,
): Array<{ id: string; label?: string; status?: string }> {
  if (!target) return [];
  const out: Array<{ id: string; label?: string; status?: string }> = [];
  const seen = new Set<string>();
  const pushRec = (rec: Record<string, unknown> | null) => {
    if (!rec) return;
    const id =
      (typeof rec.connected_account_id === "string" && rec.connected_account_id.trim()) ||
      (typeof rec.id === "string" && rec.id.trim()) ||
      (typeof rec.account_id === "string" && rec.account_id.trim()) ||
      "";
    if (!id || seen.has(id)) return;
    seen.add(id);
    const label =
      (typeof rec.alias === "string" && rec.alias.trim()) ||
      (typeof rec.email === "string" && rec.email.trim()) ||
      (typeof rec.label === "string" && rec.label.trim()) ||
      (typeof rec.account_label === "string" && rec.account_label.trim()) ||
      (typeof rec.username === "string" && rec.username.trim()) ||
      undefined;
    const status = typeof rec.status === "string" && rec.status.trim() ? rec.status.trim() : undefined;
    const upper = status?.toUpperCase() ?? "";
    if (upper && upper !== "ACTIVE" && upper !== "CONNECTED") return;
    out.push({ id, ...(label ? { label } : {}), ...(status ? { status } : {}) });
  };

  for (const field of ["accounts", "connected_accounts", "connections", "active_connections"]) {
    const val = target[field];
    if (Array.isArray(val)) {
      for (const item of val) pushRec(asRecord(item));
    }
  }
  pushRec(nestedConn);
  pushRec(target);
  return out;
}

export function parseComposioManageResult(
  raw: unknown,
  slug: string,
): {
  recognized: boolean;
  connected: boolean;
  status: string;
  redirectUrl?: string;
  accountId?: string;
  accounts: Array<{ id: string; label?: string; status?: string }>;
  message?: string;
} {
  const textChunks: string[] = [];
  const root = asRecord(raw);
  if (root && Array.isArray(root.content)) {
    for (const block of root.content) {
      const rec = asRecord(block);
      if (rec && typeof rec.text === "string") textChunks.push(rec.text);
    }
  } else if (typeof raw === "string") {
    textChunks.push(raw);
  }

  let payload: Record<string, unknown> | null = root;
  const combinedText = textChunks.join("\n").trim();
  if (combinedText) {
    try {
      const parsedJson = JSON.parse(combinedText);
      const parsedRec = asRecord(parsedJson);
      if (parsedRec) payload = parsedRec;
    } catch {
      // keep raw text fallback
    }
  }

  const entry = payload ? findToolkitEntry(payload, slug) : null;
  const target = entry ?? payload;
  const nestedConn = asRecord(target?.connection) ?? asRecord(target?.active_connection);
  const rawStatus =
    typeof target?.status === "string"
      ? target.status
      : typeof nestedConn?.status === "string"
        ? nestedConn.status
        : "";
  const explicitRedirect =
    (typeof target?.redirect_url === "string" && target.redirect_url) ||
    (typeof target?.redirectUrl === "string" && target.redirectUrl) ||
    (typeof target?.auth_url === "string" && target.auth_url) ||
    (typeof target?.authUrl === "string" && target.authUrl) ||
    (typeof target?.connect_url === "string" && target.connect_url) ||
    (typeof target?.connectUrl === "string" && target.connectUrl) ||
    undefined;
  const redirectUrl = explicitRedirect || (combinedText ? extractConnectLinkUrl(combinedText) : undefined);
  const message =
    (typeof target?.message === "string" && target.message) ||
    (typeof payload?.message === "string" && payload.message) ||
    (typeof target?.error === "string" && target.error) ||
    (typeof payload?.error === "string" && payload.error) ||
    undefined;

  const upperStatus = rawStatus.trim().toUpperCase();
  const isErrorEnvelope =
    Boolean(payload?.error) ||
    Boolean(target?.error) ||
    payload?.success === false ||
    target?.success === false ||
    payload?.ok === false ||
    payload?.isError === true ||
    upperStatus === "ERROR";

  const structuredActive = target ? isComposioEntryActive(target) : false;
  const isInactiveStatus = INACTIVE_COMPOSIO_STATUSES.has(upperStatus);
  const textSaysActive =
    !isErrorEnvelope &&
    !isInactiveStatus &&
    !explicitRedirect &&
    !redirectUrl &&
    textIndicatesActiveConnection(combinedText);

  const activeFlag = !isErrorEnvelope && !isInactiveStatus && (structuredActive || textSaysActive);
  const accounts = extractComposioAccounts(target, nestedConn);
  const accountId =
    accounts[0]?.id ||
    (typeof target?.connected_account_id === "string" && target.connected_account_id.trim()) ||
    (typeof nestedConn?.id === "string" && nestedConn.id.trim()) ||
    undefined;
  const connected = activeFlag && !explicitRedirect;

  const hasExplicitBool =
    typeof target?.connected === "boolean" ||
    typeof target?.is_active === "boolean" ||
    typeof target?.has_active_connection === "boolean" ||
    typeof target?.active_connection === "boolean";
  const hasExplicitStatus = Boolean(upperStatus) && upperStatus !== "ERROR" && upperStatus !== "UNKNOWN";
  const hasNegationText =
    !explicitRedirect &&
    !redirectUrl &&
    /\b(?:no|not|without|never|lacks?|missing|zero)\s+(?:an?\s+)?(?:active\s+connection|connected\s+account)\b|\b(?:does\s+not|doesn't|do\s+not|don't)\s+have\s+(?:an?\s+)?active\s+connection\b/i.test(
      combinedText,
    );
  const recognized =
    !isErrorEnvelope &&
    (Boolean(entry) ||
      Boolean(redirectUrl) ||
      hasExplicitStatus ||
      hasExplicitBool ||
      textSaysActive ||
      hasNegationText);

  const status =
    rawStatus || (isErrorEnvelope ? "ERROR" : connected ? "ACTIVE" : redirectUrl ? "INITIATED" : recognized ? "NOT_CONNECTED" : "UNKNOWN");

  return {
    recognized,
    connected,
    status,
    ...(redirectUrl ? { redirectUrl } : {}),
    ...(accountId ? { accountId } : {}),
    accounts,
    ...(message ? { message } : {}),
  };
}
