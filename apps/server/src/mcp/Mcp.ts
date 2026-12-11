import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import { decodeJsonOr, encodeJson } from "../platform/Json.js";
import { DoMcpClient } from "../platform/DoMcpClient.js";
import { DoStorage } from "../platform/DoStorage.js";
import { DomainEvents } from "../platform/DomainEvents.js";
import * as Clock from "effect/Clock";
import type { MCPClientManager } from "agents/mcp/client";
import type { DurableObjectOAuthClientProvider } from "agents/mcp/do-oauth-client-provider";
import { newConnectorId } from "@kiko/protocol";
import { parseJsonStringList } from "../lib/sql.js";
import { Guards, SubrequestBudgetError } from "../runtime/Guards.js";
import { Vault, type SecretRefused, type VaultKeyMissing } from "../storage/Vault.js";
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
  type McpToolDef,
  type McpToolPolicy,
  type McpToolSummary,
} from "./policy.js";
import { McpToolIndex } from "./tool-index.js";

const COLUMNS =
  "id, name, url, headers_json, auth_mode, manager_server_id, enabled, updated_at, tool_count, checked_at, last_error, last_failure_kind, allow_tools_json, deny_tools_json";
const FAILURE_NOTIFY_COOLDOWN_MS = 60_000;

/** A server could not be found, reached, signed into or used. The message is the code the client shows. */
export class McpServerError extends Schema.TaggedError<McpServerError>()("McpServerError", {
  code: Schema.Literals([
    "not_found",
    "disabled",
    "connect_failed",
    "auth_required",
    "sign_in_required",
    "unresolved_secret",
    "discovery_failed",
    "tool_blocked",
  ]),
  server: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    switch (this.code) {
      case "not_found":
        return `mcp_server_not_found:${this.server}`;
      case "disabled":
        return `mcp_server_disabled:${this.server}`;
      case "connect_failed":
        return `mcp_${this.server}_connect_failed: ${this.detail}`;
      case "auth_required":
        return `mcp_${this.server}_auth_required: ${this.detail}`;
      case "sign_in_required":
        return `mcp_${this.server}_sign_in_required`;
      case "unresolved_secret":
        return `mcp_${this.server}_unresolved_secret:${this.detail}`;
      case "discovery_failed":
        return `mcp_${this.server}_discovery_failed: ${this.detail}`;
      case "tool_blocked":
        return `mcp_tool_blocked:${this.server}/${this.detail}`;
    }
  }
}

/** A tool call failed in a way the owner can act on (auth, rate limit, reachability). */
class McpCallError extends Schema.TaggedError<McpCallError>()("McpCallError", {
  serverName: Schema.String,
  kind: Schema.Literals(["auth", "rate_limited", "unreachable", "tool"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export type McpFailure =
  | McpServerError
  | McpCallError
  | SubrequestBudgetError
  | VaultKeyMissing
  | SecretRefused;

const failureMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
const decodeStoredHeaders = decodeJsonOr(Schema.Record(Schema.String, Schema.String), {});
const decodeToolkitList = decodeJsonOr(Schema.Array(Schema.String), []);
const decodeJsonValue = decodeJsonOr(Schema.Unknown, undefined);

const readStoredClientServerIds = (sql: SqlStorage): string[] => {
  try {
    return sql
      .exec<{ id: string }>("SELECT id FROM cf_agents_mcp_servers WHERE callback_url IS NOT NULL")
      .toArray()
      .map((row) => row.id);
  } catch {
    return [];
  }
};

const readStoredAuthUrls = (sql: SqlStorage): { id: string; auth_url: string }[] => {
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

export class Mcp extends Context.Service<
  Mcp,
  {
    readonly listServers: () => Effect.Effect<McpServerRecord[]>;
    readonly listServerViews: () => Effect.Effect<McpServerView[]>;
    readonly dropOrphanServers: () => Effect.Effect<void, McpFailure>;
    readonly invalidateSecret: (secretName: string) => Effect.Effect<void, McpFailure>;
    readonly upsertServer: (
      name: string,
      url: string,
      headers?: Record<string, string>,
      authMode?: "headers" | "oauth" | "sse",
      policy?: McpToolPolicy,
      /** Only for a brand-new server; an existing server keeps its ID so client and OAuth registrations stay valid. */
      explicitId?: string,
    ) => Effect.Effect<McpServerRecord, McpServerError>;
    readonly connectOAuth: (
      name: string,
      url: string,
      callbackHost: string,
    ) => Effect.Effect<
      { id: string; authUrl?: string; clientId?: string; state: string },
      McpFailure
    >;
    readonly freshSignIn: (
      idOrName: string,
      callbackHost: string,
    ) => Effect.Effect<{ id: string; state: string; authUrl: string | null }, McpFailure>;
    readonly reconnect: (
      idOrName: string,
      callbackHost?: string,
    ) => Effect.Effect<McpServerView, McpFailure>;
    readonly isOAuthCallback: (request: Request) => Effect.Effect<boolean>;
    readonly handleOAuthCallback: (request: Request) => Effect.Effect<Response, McpFailure>;
    readonly deleteServer: (idOrName: string) => Effect.Effect<boolean, McpFailure>;
    readonly setEnabled: (
      idOrName: string,
      enabled: boolean,
    ) => Effect.Effect<McpServerRecord, McpFailure>;
    readonly checkServer: (idOrName: string) => Effect.Effect<McpServerRecord, McpFailure>;
    readonly indexTools: (
      serverName: string,
      rawTools: readonly McpToolDef[],
    ) => Effect.Effect<McpToolDef[], McpFailure>;
    readonly countIndexedTools: (serverName?: string) => Effect.Effect<number>;
    readonly listIndexedTools: (serverName: string) => Effect.Effect<McpToolDef[]>;
    readonly searchTools: (
      query: string,
      opts?: { serverName?: string; limit?: number },
    ) => Effect.Effect<{ matches: McpToolSummary[]; tools: McpToolDef[] }>;
    readonly indexMcpTools: (
      serverName: string,
      tools: ReadonlyArray<{
        name: string;
        description: string;
        inputSchemaJson: string;
        readOnly: boolean;
      }>,
    ) => Effect.Effect<{ indexed: string[] }, McpFailure>;
    readonly searchMcpTools: (
      query: string,
      opts?: { serverName?: string; limit?: number },
    ) => Effect.Effect<{
      matches: McpToolSummary[];
      tools: Array<{
        serverName: string;
        name: string;
        description: string;
        inputSchemaJson: string;
        readOnly: boolean;
      }>;
    }>;
    readonly discoverTools: (
      serverName: string,
      force?: boolean,
    ) => Effect.Effect<McpToolDef[], McpFailure>;
    readonly isToolReadOnly: (
      serverName: string,
      toolName: string,
    ) => Effect.Effect<boolean, McpFailure>;
    readonly callTool: (
      serverName: string,
      toolName: string,
      args?: Record<string, unknown>,
      opts?: { silent?: boolean },
    ) => Effect.Effect<unknown, McpFailure>;
    readonly listConnectedComposioToolkits: () => Effect.Effect<string[]>;
    readonly manageComposioToolkit: (
      slug: string,
      action?: "status" | "connect" | "reconnect" | "disconnect",
    ) => Effect.Effect<
      {
        hubConnected: boolean;
        connected: boolean;
        status: string;
        redirectUrl?: string;
        accountId?: string;
        accounts?: Array<{ id: string; label?: string; status?: string }>;
        manageUrl?: string;
        message?: string;
      },
      McpFailure
    >;
    readonly syncComposioConnectedToolkits: (
      candidateSlugs: readonly string[],
    ) => Effect.Effect<string[], McpFailure>;
  }
>()("@kiko/server/mcp/Mcp") {}

const make = Effect.gen(function* () {
  const { storage, sql } = yield* DoStorage;
  const vault = yield* Vault;
  const guards = yield* Guards;
  const events = yield* DomainEvents;
  const client = yield* DoMcpClient;
  const index = new McpToolIndex(sql);
  const lastFailureNotifiedAt = new Map<string, number>();

  const toolCache = new Map<string, McpToolDef[]>();

  const connecting = new Map<
    string,
    Effect.Effect<string, McpServerError | SubrequestBudgetError | VaultKeyMissing | SecretRefused>
  >();

  let serverCache: Map<string, McpServerRecord> | null = null;

  const secretBoundServers = new Map<string, Set<string>>();

  function connections(): MCPClientManager["mcpConnections"] {
    return client.loaded()?.mcpConnections ?? {};
  }

  /** OAuth URLs the MCP client stored per server, read without loading the client. */

  function storedClientServer(serverId: string): boolean {
    return readStoredClientServerIds(sql).includes(serverId);
  }

  function storedAuthUrls(): Map<string, string> {
    const out = new Map<string, string>();
    for (const row of readStoredAuthUrls(sql)) out.set(row.id, row.auth_url);
    return out;
  }

  function ensureCache(): Map<string, McpServerRecord> {
    if (serverCache) return serverCache;
    const rows = sql.exec(`SELECT ${COLUMNS} FROM tock_mcp_servers ORDER BY name ASC`).toArray();
    serverCache = new Map(
      rows.map((r) => {
        const rec = mapRow(r);
        return [rec.name, rec];
      }),
    );
    return serverCache;
  }

  const listServers = Effect.fn("Mcp.listServers")(() =>
    Effect.sync((): McpServerRecord[] => {
      return [...ensureCache().values()];
    }),
  );

  const listServerViews = Effect.fn("Mcp.listServerViews")(function* () {
    const authUrls = storedAuthUrls();
    return (yield* listServers()).map((server) => {
      const sid = server.managerServerId ?? server.id;
      return mcpServerView(server, {
        state: connections()[sid]?.connectionState,
        authUrl: authUrls.get(sid),
      });
    });
  });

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

  const upsertServer = Effect.fn("Mcp.upsertServer")(function* (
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
  ) {
    const validatedUrl = validateMcpUrl(url);
    const previous = ensureCache().get(name);
    const headersJson = headers ? yield* encodeJson(headers) : (previous?.headersJson ?? "{}");
    const allowTools =
      policy && "allowTools" in policy
        ? normalizePatternList(policy.allowTools)
        : (previous?.allowTools ?? null);
    const denyTools =
      policy && "denyTools" in policy
        ? normalizePatternList(policy.denyTools)
        : (previous?.denyTools ?? null);
    const shouldReconnect =
      previous !== undefined &&
      (authMode !== "oauth" ||
        previous.url !== validatedUrl ||
        previous.headersJson !== headersJson ||
        previous.authMode !== authMode);
    if (previous && shouldReconnect) {
      yield* removeConnection(previous.managerServerId ?? previous.id, `upsertServer(${name})`);
    }
    const requestedId = explicitId?.trim() || undefined;
    const id = previous?.id ?? requestedId ?? newConnectorId();
    const changed = shouldReconnect ? 1 : 0;
    sql.exec(
      `INSERT INTO tock_mcp_servers (id, name, url, headers_json, auth_mode, manager_server_id, enabled, updated_at, allow_tools_json, deny_tools_json)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         url = excluded.url, headers_json = excluded.headers_json, auth_mode = excluded.auth_mode,
         updated_at = excluded.updated_at, allow_tools_json = excluded.allow_tools_json, deny_tools_json = excluded.deny_tools_json,
         tool_count = CASE WHEN ? THEN NULL ELSE tool_count END, checked_at = CASE WHEN ? THEN NULL ELSE checked_at END,
         last_error = CASE WHEN ? THEN NULL ELSE last_error END, last_failure_kind = CASE WHEN ? THEN NULL ELSE last_failure_kind END`,
      id,
      name,
      validatedUrl,
      headersJson,
      authMode,
      id,
      yield* Clock.currentTimeMillis,
      allowTools ? yield* encodeJson(allowTools) : null,
      denyTools ? yield* encodeJson(denyTools) : null,
      changed,
      changed,
      changed,
      changed,
    );
    toolCache.delete(name);
    serverCache = null;
    if (shouldReconnect) {
      index.clear(name);
    } else if (policy && ("allowTools" in policy || "denyTools" in policy)) {
      const kept = index.pruneDisallowed(name, { allowTools, denyTools });
      if (kept !== null) recordCheck(name, kept, null, null);
    }
    return yield* findServer(name);
  });

  /** Loaded with the MCP client: the OAuth provider pulls in the MCP SDK. */
  async function createOAuthProvider(
    serverId: string,
    callbackUrl: string,
    clientId?: string,
  ): Promise<DurableObjectOAuthClientProvider> {
    const { DurableObjectOAuthClientProvider } =
      await import("agents/mcp/do-oauth-client-provider");
    const authProvider = new DurableObjectOAuthClientProvider(storage, "kiko", callbackUrl);
    authProvider.serverId = serverId;
    if (clientId) authProvider.clientId = clientId;
    return authProvider;
  }

  function isAuthConnectError(error: string | undefined): boolean {
    if (!error) return false;
    return /\b401\b|invalid_grant|token_revoked|invalid_token|unauthorized/i.test(error);
  }

  const connectWithTokenRetry = Effect.fnUntraced(function* (
    serverId: string,
    opts?: { readonly freshSignIn?: boolean },
  ) {
    let result = yield* Effect.promise(async () => (await client.load()).connectToServer(serverId));
    if (result.state === "failed") {
      const authFailure = isAuthConnectError(result.error);
      // Only invalidate stored tokens on auth-specific failures (or an explicit
      // fresh sign-in). Transient 5xx/DNS/timeout failures keep valid tokens.
      if (!authFailure && !opts?.freshSignIn) {
        return result;
      }
      yield* Effect.promise(async () =>
        connections()[serverId]?.options.transport.authProvider?.invalidateCredentials?.("tokens"),
      );
      result = yield* Effect.promise(async () => (await client.load()).connectToServer(serverId));
    }
    return result;
  });

  const connectOAuth = Effect.fn("Mcp.connectOAuth")(function* (
    name: string,
    url: string,
    callbackHost: string,
  ) {
    const server = yield* upsertServer(name, url, {}, "oauth");
    const serverId = server.managerServerId ?? server.id;
    const callbackUrl = `${callbackHost.replace(/\/$/, "")}/mcp/oauth/callback`;
    yield* Effect.promise(async () =>
      (await client.load()).registerServer(serverId, {
        url: server.url,
        name: server.name,
        callbackUrl,
        transport: { authProvider: await createOAuthProvider(serverId, callbackUrl), type: "auto" },
      }),
    );
    return yield* Effect.gen(function* () {
      const res = yield* connectWithTokenRetry(serverId);
      if (res.state === "authenticating") {
        return { id: serverId, state: res.state, authUrl: res.authUrl, clientId: res.clientId };
      }
      if (res.state === "connected") {
        yield* Effect.promise(async () => (await client.load()).discoverIfConnected(serverId));
      }
      return { id: serverId, state: res.state };
    }).pipe(
      Effect.onError(() =>
        connections()[serverId]?.connectionState !== "authenticating"
          ? removeConnection(serverId, "connectOAuth cleanup")
          : Effect.void,
      ),
    );
  });

  const freshSignIn = Effect.fn("Mcp.freshSignIn")(function* (
    idOrName: string,
    callbackHost: string,
  ) {
    const server = yield* findServer(idOrName);
    const serverId = server.managerServerId ?? server.id;
    if (!connections()[serverId]) {
      const res = yield* connectOAuth(server.name, server.url, callbackHost);
      return { id: serverId, state: res.state, authUrl: res.authUrl ?? null };
    }
    const result = yield* connectWithTokenRetry(serverId, { freshSignIn: true });
    if (result.state === "connected") {
      yield* Effect.promise(async () => (await client.load()).discoverIfConnected(serverId));
      toolCache.delete(server.name);
    }
    return {
      id: serverId,
      state: result.state,
      authUrl: result.state === "authenticating" ? (result.authUrl ?? null) : null,
    };
  });

  const reconnect = Effect.fn("Mcp.reconnect")(function* (idOrName: string, callbackHost?: string) {
    const server = yield* findServer(idOrName);
    const serverId = server.managerServerId ?? server.id;
    toolCache.delete(server.name);
    if (server.authMode === "oauth") {
      if (connections()[serverId]) {
        const res = yield* connectWithTokenRetry(serverId);
        if (res.state === "connected") {
          yield* Effect.promise(async () => (await client.load()).discoverIfConnected(serverId));
        }
        return mcpServerView(yield* findServer(server.id), {
          state: res.state,
          authUrl: res.state === "authenticating" ? res.authUrl : undefined,
        });
      }
      if (callbackHost) {
        const res = yield* connectOAuth(server.name, server.url, callbackHost);
        return mcpServerView(yield* findServer(server.id), {
          state: res.state,
          authUrl: res.authUrl,
        });
      }
    }
    yield* evictConnection(server);
    const checked = yield* checkServer(server.id);
    return mcpServerView(checked, { state: connections()[serverId]?.connectionState });
  });

  /**
   * Every OAuth server registers `<host>/mcp/oauth/callback` and a `<nonce>.<serverId>` state, so a callback is
   * ours when the path matches and the state names a stored server. Decided from SQLite without loading the client.
   */
  const isOAuthCallback = Effect.fn("Mcp.isOAuthCallback")((request: Request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      if (url.pathname !== "/mcp/oauth/callback") return false;
      const parts = (url.searchParams.get("state") ?? "").split(".");
      const serverId = parts.length === 2 ? parts[1]! : "";
      if (!serverId) return false;
      return (
        Boolean(lookupServer(serverId)) ||
        storedAuthUrls().has(serverId) ||
        storedClientServer(serverId)
      );
    }),
  );

  const handleOAuthCallback = Effect.fn("Mcp.handleOAuthCallback")(function* (request: Request) {
    const state = new URL(request.url).searchParams.get("state");
    const stateParts = state ? state.split(".") : [];
    const targetServerId = stateParts.length === 2 ? stateParts[1] : null;
    if (targetServerId && !connections()[targetServerId]) {
      const server = (yield* listServers()).find(
        (s) => (s.managerServerId ?? s.id) === targetServerId || s.id === targetServerId,
      );
      if (server) {
        yield* restoreOAuthConnection(server, targetServerId);
      } else {
        const stored = (yield* Effect.promise(() => client.load()))
          .listServers()
          .find((s) => s.id === targetServerId);
        if (stored?.callback_url) {
          yield* Effect.promise(async () =>
            (await client.load()).registerServer(targetServerId, {
              url: stored.server_url,
              name: stored.name,
              callbackUrl: stored.callback_url,
              clientId: stored.client_id ?? undefined,
              authUrl: stored.auth_url ?? undefined,
              transport: {
                authProvider: await createOAuthProvider(
                  targetServerId,
                  stored.callback_url,
                  stored.client_id ?? undefined,
                ),
                type: "auto",
              },
            }),
          );
        }
      }
    }
    const result = yield* Effect.promise(async () =>
      (await client.load()).handleCallbackRequest(request),
    );
    if (result.authSuccess && result.serverId) {
      yield* Effect.promise(async () =>
        (await client.load()).establishConnection(result.serverId).catch((err) => {
          console.warn(
            `mcp.handleOAuthCallback establishConnection(${result.serverId}) failed:`,
            err,
          );
        }),
      );
      toolCache.clear();
      yield* checkServer(result.serverId).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(
            `mcp.handleOAuthCallback checkServer(${result.serverId}) failed`,
            cause,
          ),
        ),
      );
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
  });

  const deleteServer = Effect.fn("Mcp.deleteServer")(function* (idOrName: string) {
    // Accept the canonical `conn_…` ID, a legacy UUID/name, or the manager ID.
    const matches = (yield* listServers()).filter(
      (s) => s.id === idOrName || s.name === idOrName || s.managerServerId === idOrName,
    );
    if (matches.length === 0) return false;
    for (const s of matches) {
      toolCache.delete(s.name);
      clearFailureCooldown(s.id);
      yield* removeConnection(s.managerServerId ?? s.id, `deleteServer(${s.name})`);
      index.clear(s.name);
      if (isComposioEndpoint(s.url)) {
        sql.exec(`DELETE FROM tock_meta WHERE key = ?`, COMPOSIO_CONNECTED_TOOLKITS_META_KEY);
      }
    }
    sql.exec(
      `DELETE FROM tock_mcp_servers WHERE id = ? OR name = ? OR manager_server_id = ?`,
      idOrName,
      idOrName,
      idOrName,
    );
    serverCache = null;
    return true;
  });

  const setEnabled = Effect.fn("Mcp.setEnabled")(function* (idOrName: string, enabled: boolean) {
    const server = yield* findServer(idOrName);
    if (!enabled) {
      toolCache.delete(server.name);
      yield* evictConnection(server);
      index.clear(server.name);
    }
    sql.exec(
      `UPDATE tock_mcp_servers SET enabled = ?, updated_at = ? WHERE id = ?`,
      enabled ? 1 : 0,
      yield* Clock.currentTimeMillis,
      server.id,
    );
    serverCache = null;
    return yield* findServer(server.id);
  });

  const checkServer = Effect.fn("Mcp.checkServer")(function* (idOrName: string) {
    const server = yield* findServer(idOrName);
    if (!server.enabled)
      return yield* new McpServerError({ code: "disabled", server: server.name, detail: "" });
    yield* discoverTools(server.name, true).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const message = failureMessage(Cause.squash(cause));
          recordCheck(server.name, null, message, classifyAppFailure(message));
        }),
      ),
    );
    return yield* findServer(server.id);
  });

  function lookupServer(idOrName: string): McpServerRecord | undefined {
    const cached = ensureCache();
    const byName = cached.get(idOrName);
    if (byName) return byName;
    for (const server of cached.values()) {
      if (server.id === idOrName || server.managerServerId === idOrName) return server;
    }
    return undefined;
  }

  const findServer = Effect.fnUntraced(function* (idOrName: string) {
    const server = lookupServer(idOrName);
    if (!server)
      return yield* new McpServerError({ code: "not_found", server: idOrName, detail: "" });
    return server;
  });

  function recordCheck(
    name: string,
    toolCount: number | null,
    error: string | null,
    failureKind: McpFailureKind | null = null,
  ): void {
    const now = Date.now();
    sql.exec(
      `UPDATE tock_mcp_servers SET tool_count = ?, checked_at = ?, last_error = ?, last_failure_kind = ? WHERE name = ?`,
      toolCount,
      now,
      error,
      failureKind,
      name,
    );
    const cached = serverCache?.get(name);
    if (cached)
      Object.assign(cached, {
        toolCount,
        checkedAt: now,
        lastError: error,
        lastFailureKind: failureKind,
      });
  }

  function mapRow(r: Record<string, SqlStorageValue>): McpServerRecord {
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

  function getServer(name: string): McpServerRecord | undefined {
    const server = ensureCache().get(name);
    return server?.enabled ? server : undefined;
  }

  function stripPersistedSecrets(serverId: string): void {
    try {
      sql.exec(`UPDATE cf_agents_mcp_servers SET server_options = NULL WHERE id = ?`, serverId);
    } catch {
      return;
    }
  }

  function isConnectionReady(serverId: string): boolean {
    const state = connections()[serverId]?.connectionState;
    return state === "ready" || state === "connected";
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
    const cached = serverCache?.get(name);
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

  const ensureConnected = Effect.fnUntraced(function* (server: McpServerRecord) {
    const serverId = server.managerServerId ?? server.id;
    if (isConnectionReady(serverId)) {
      clearLastError(server.name);
      return serverId;
    }
    const inflight = connecting.get(serverId);
    if (inflight) return yield* inflight;
    // One connect per server at a time: concurrent callers share the same attempt.
    const shared = yield* Effect.cached(
      connectServer(server, serverId).pipe(
        Effect.tap(() => Effect.sync(() => clearLastError(server.name))),
        Effect.ensuring(Effect.sync(() => connecting.delete(serverId))),
      ),
    );
    connecting.set(serverId, shared);
    return yield* shared;
  });

  const restoreOAuthConnection = Effect.fnUntraced(function* (
    server: McpServerRecord,
    serverId: string,
  ) {
    if (connections()[serverId]) return;
    // The client's restore reconnects every stored server, so drop the ones this table no longer knows first.
    yield* dropOrphanServers();
    yield* Effect.promise(async () =>
      (await client.load()).restoreConnectionsFromStorage?.("kiko").catch((err) => {
        console.warn(`mcp.ensureConnected restoreConnectionsFromStorage(${serverId}) failed:`, err);
      }),
    );
    if (connections()[serverId]) {
      yield* Effect.promise(async () =>
        (await client.load()).waitForConnections({ timeout: 5_000 }),
      );
      return;
    }
    const stored = (yield* Effect.promise(() => client.load()))
      .listServers()
      .find((s) => s.id === serverId);
    if (!stored?.callback_url) return;
    yield* Effect.promise(async () =>
      (await client.load()).registerServer(serverId, {
        url: server.url,
        name: server.name,
        callbackUrl: stored.callback_url,
        clientId: stored.client_id ?? undefined,
        authUrl: stored.auth_url ?? undefined,
        transport: {
          authProvider: await createOAuthProvider(
            serverId,
            stored.callback_url,
            stored.client_id ?? undefined,
          ),
          type: "auto",
        },
      }),
    );
  });

  const connectServer = Effect.fnUntraced(function* (server: McpServerRecord, serverId: string) {
    yield* Effect.promise(async () => (await client.load()).waitForConnections({ timeout: 5_000 }));
    if (isConnectionReady(serverId)) {
      return serverId;
    }
    if (server.authMode === "oauth") {
      yield* restoreOAuthConnection(server, serverId);
      if (isConnectionReady(serverId)) {
        return serverId;
      }
      if (connections()[serverId]?.connectionState !== "authenticating") {
        // A rejected connect surfaces as its real error, not as sign-in required.
        const retry = yield* Effect.promise(async () =>
          (await client.load()).connectToServer(serverId),
        );
        if (retry.state === "failed") {
          return yield* new McpServerError({
            code: "connect_failed",
            server: server.name,
            detail: String(retry.error),
          });
        }
        if (retry.state !== "authenticating") {
          yield* discover(serverId, server.name);
          return serverId;
        }
      }
      return yield* new McpServerError({
        code: "sign_in_required",
        server: server.name,
        detail: "",
      });
    }
    const check = yield* guards.recordSubrequest(1);
    if (!check.allowed) {
      return yield* new SubrequestBudgetError({ limit: check.limit });
    }
    const rawHeaders = decodeStoredHeaders(server.headersJson || "{}");
    const secretRefs = referencedSecrets(server.headersJson);
    const resolvedHeaders = yield* vault.injectRecordForUrl(server.url, rawHeaders);
    // Detect unresolved {{secret:...}} templates before connecting: sending the
    // literal placeholder would fail with a misleading auth error (and the
    // placeholder must never reach the remote server).
    const unresolvedSecret = (value: string) => /\{\{\s*secret:[^}]+\}\}/i.exec(value)?.[0];
    const unresolvedInUrl = unresolvedSecret(server.url);
    if (unresolvedInUrl) {
      return yield* new McpServerError({
        code: "unresolved_secret",
        server: server.name,
        detail: unresolvedInUrl,
      });
    }
    for (const value of Object.values(resolvedHeaders)) {
      const unresolved = unresolvedSecret(value);
      if (unresolved) {
        return yield* new McpServerError({
          code: "unresolved_secret",
          server: server.name,
          detail: unresolved,
        });
      }
    }
    if (secretRefs.length > 0 && connections()[serverId] && !isConnectionReady(serverId)) {
      yield* evictConnection(server);
    }
    yield* Effect.promise(async () =>
      (await client.load()).registerServer(serverId, {
        url: server.url,
        name: server.name,
        transport: {
          type: server.authMode === "sse" ? "sse" : "auto",
          headers: Object.keys(resolvedHeaders).length > 0 ? resolvedHeaders : undefined,
        },
      }),
    );
    if (secretRefs.length > 0) {
      stripPersistedSecrets(serverId);
      for (const secretName of secretRefs) {
        let bound = secretBoundServers.get(secretName);
        if (!bound) {
          bound = new Set();
          secretBoundServers.set(secretName, bound);
        }
        bound.add(server.name);
      }
    }
    const conn = yield* Effect.promise(async () => (await client.load()).connectToServer(serverId));
    if (conn.state === "failed") {
      return yield* new McpServerError({
        code: "connect_failed",
        server: server.name,
        detail: String(conn.error),
      });
    }
    if (conn.state === "authenticating") {
      return yield* new McpServerError({
        code: "auth_required",
        server: server.name,
        detail: String(conn.authUrl),
      });
    }
    yield* discover(serverId, server.name);
    return serverId;
  });

  const discover = Effect.fnUntraced(function* (serverId: string, name: string) {
    const result = yield* Effect.promise(async () =>
      (await client.load()).discoverIfConnected(serverId),
    );
    if (result && !result.success) {
      return yield* new McpServerError({
        code: "discovery_failed",
        server: name,
        detail: String(result.error ?? result.state),
      });
    }
  });

  const indexTools = Effect.fn("Mcp.indexTools")(function* (
    serverName: string,
    rawTools: readonly McpToolDef[],
  ) {
    const server = getServer(serverName);
    if (!server) {
      return yield* new McpServerError({ code: "not_found", server: serverName, detail: "" });
    }
    const filtered = index.replace(serverName, server, rawTools);
    toolCache.set(serverName, filtered);
    recordCheck(serverName, filtered.length, null, null);
    return filtered;
  });

  const countIndexedTools = Effect.fn("Mcp.countIndexedTools")((serverName?: string) =>
    Effect.sync((): number => {
      return index.count(serverName);
    }),
  );

  const listIndexedTools = Effect.fn("Mcp.listIndexedTools")((serverName: string) =>
    Effect.sync((): McpToolDef[] => {
      const server = getServer(serverName);
      return server ? index.list(serverName, server) : [];
    }),
  );

  const searchTools = Effect.fn("Mcp.searchTools")(
    (query: string, opts?: { serverName?: string; limit?: number }) =>
      Effect.sync((): { matches: McpToolSummary[]; tools: McpToolDef[] } => {
        return index.search(query, (name) => getServer(name), opts);
      }),
  );

  const indexMcpTools = Effect.fn("Mcp.indexMcpTools")(function* (
    serverName: string,
    tools: ReadonlyArray<{
      name: string;
      description: string;
      inputSchemaJson: string;
      readOnly: boolean;
    }>,
  ) {
    const defs: McpToolDef[] = tools.map((t) => ({
      serverName,
      name: t.name,
      description: t.description,
      inputSchema: decodeJsonOr(
        Schema.Record(Schema.String, Schema.Unknown),
        {},
      )(t.inputSchemaJson || "{}"),
      readOnly: t.readOnly,
    }));
    return { indexed: (yield* indexTools(serverName, defs)).map((t) => t.name) };
  });

  const searchMcpTools = Effect.fn("Mcp.searchMcpTools")(function* (
    query: string,
    opts?: { serverName?: string; limit?: number },
  ) {
    const res = yield* searchTools(query, opts);
    return {
      matches: res.matches,
      tools: yield* Effect.forEach(res.tools, (t) =>
        Effect.map(encodeJson(t.inputSchema), (inputSchemaJson) => ({
          serverName: t.serverName,
          name: t.name,
          description: t.description,
          inputSchemaJson,
          readOnly: t.readOnly,
        })),
      ),
    };
  });

  const discoverTools = Effect.fn("Mcp.discoverTools")(function* (
    serverName: string,
    force = false,
  ) {
    if (!force) {
      const cached = toolCache.get(serverName);
      if (cached) return cached;
      const indexed = yield* listIndexedTools(serverName);
      if (indexed.length > 0) {
        toolCache.set(serverName, indexed);
        return indexed;
      }
    }
    const server = getServer(serverName);
    if (!server) {
      return yield* new McpServerError({ code: "not_found", server: serverName, detail: "" });
    }
    const serverId = yield* ensureConnected(server);
    if (force) {
      yield* discover(serverId, serverName);
    }
    const rawTools: McpToolDef[] = (yield* Effect.promise(() => client.load()))
      .listTools()
      .filter((t) => t.serverId === serverId)
      .map((t) => ({
        serverName,
        name: t.name,
        description: t.description ?? "",
        inputSchema: (t.inputSchema ?? { type: "object", properties: {} }) as Record<
          string,
          unknown
        >,
        readOnly: t.annotations?.readOnlyHint === true,
      }));
    return yield* indexTools(serverName, rawTools);
  });

  const isToolReadOnly = Effect.fn("Mcp.isToolReadOnly")(function* (
    serverName: string,
    toolName: string,
  ) {
    const server = getServer(serverName);
    if (!server || !isToolAllowed(toolName, server)) return false;
    const cached = toolCache.get(serverName)?.find((t) => t.name === toolName);
    if (cached !== undefined) return cached.readOnly;
    const indexed = index.getReadOnly(serverName, toolName);
    if (indexed !== null) return indexed;
    const serverId = yield* ensureConnected(server);
    const tool = (yield* Effect.promise(() => client.load()))
      .listTools()
      .find((t) => t.serverId === serverId && t.name === toolName);
    return tool?.annotations?.readOnlyHint === true;
  });

  function isIndexedToolReadOnly(serverName: string, toolName: string): boolean {
    const cached = toolCache.get(serverName)?.find((t) => t.name === toolName);
    return cached ? cached.readOnly : index.isReadOnly(serverName, toolName);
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
    return yield* Effect.die(rawErr);
  });

  const callTool = Effect.fn("Mcp.callTool")(function* (
    serverName: string,
    toolName: string,
    args: Record<string, unknown> = {},
    opts?: { silent?: boolean },
  ) {
    const server = getServer(serverName);
    if (!server) {
      return yield* new McpServerError({ code: "not_found", server: serverName, detail: "" });
    }
    if (!isToolAllowed(toolName, server)) {
      return yield* new McpServerError({
        code: "tool_blocked",
        server: serverName,
        detail: toolName,
      });
    }
    const check = yield* guards.recordSubrequest(1);
    if (!check.allowed) {
      return yield* new SubrequestBudgetError({ limit: check.limit });
    }
    const invoke = Effect.gen(function* () {
      const serverId = yield* ensureConnected(server);
      const manager = yield* client.manager;
      return yield* Effect.promise(() =>
        manager.callTool({ serverId, name: toolName, arguments: args }),
      );
    });
    // Any failure, typed or a rejected client call, is classified like the old promise path did.
    const result: unknown = yield* invoke.pipe(
      Effect.catchCause((cause) => {
        const err = Cause.squash(cause);
        const message = failureMessage(err);
        if (
          classifyAppFailure(message) === "unreachable" &&
          isIndexedToolReadOnly(server.name, toolName)
        ) {
          return evictConnection(server).pipe(
            Effect.andThen(invoke),
            Effect.catchCause((retryCause) => {
              const retryErr = Cause.squash(retryCause);
              return handleToolFailure(
                server,
                failureMessage(retryErr),
                retryErr,
                false,
                opts?.silent,
              );
            }),
          );
        }
        return handleToolFailure(server, message, err, false, opts?.silent);
      }),
    );
    const toolErr = toolResultError(result);
    if (toolErr) {
      return yield* handleToolFailure(
        server,
        toolErr,
        new Error(`${server.name}/${toolName} error: ${toolErr}`),
        false,
        opts?.silent,
      );
    }
    clearLastError(server.name);
    const serialized = typeof result === "string" ? result : yield* encodeJson(result);
    const safe = yield* vault.redact(serialized);
    return decodeJsonValue(safe) ?? safe;
  });

  function findComposioServer(): McpServerRecord | undefined {
    return [...ensureCache().values()].find((s) => s.enabled && isComposioEndpoint(s.url));
  }

  function connectedComposioToolkits(): string[] {
    if (!findComposioServer()) return [];
    const row = sql
      .exec<{ value: string }>(
        `SELECT value FROM tock_meta WHERE key = ?`,
        COMPOSIO_CONNECTED_TOOLKITS_META_KEY,
      )
      .toArray()[0];
    return decodeToolkitList(row?.value)
      .filter((v) => v.trim().length > 0)
      .map((v) => v.toLowerCase());
  }

  const listConnectedComposioToolkits = Effect.fn("Mcp.listConnectedComposioToolkits")(() =>
    Effect.sync(connectedComposioToolkits),
  );

  function setComposioToolkitConnected(slug: string, connected: boolean): void {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) return;
    const current = new Set(connectedComposioToolkits());
    if (connected) current.add(normalized);
    else current.delete(normalized);
    sql.exec(
      `INSERT OR REPLACE INTO tock_meta (key, value) VALUES (?, ?)`,
      COMPOSIO_CONNECTED_TOOLKITS_META_KEY,
      JSON.stringify([...current].sort()),
    );
  }

  const manageComposioToolkit = Effect.fn("Mcp.manageComposioToolkit")(function* (
    slug: string,
    action: "status" | "connect" | "reconnect" | "disconnect" = "connect",
  ) {
    const normalized = slug.trim().toLowerCase();
    const server = findComposioServer();
    if (action === "disconnect") {
      setComposioToolkitConnected(normalized, false);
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
      const checked = yield* checkComposioToolkitReadOnly(server.name, normalized);
      if (checked !== null) {
        setComposioToolkitConnected(normalized, checked);
        return {
          hubConnected: true,
          connected: checked,
          status: checked ? "ACTIVE" : "NOT_CONNECTED",
          manageUrl: COMPOSIO_MANAGE_DASHBOARD_URL,
        };
      }
      const alreadyKnown = (yield* listConnectedComposioToolkits()).includes(normalized);
      return {
        hubConnected: true,
        connected: alreadyKnown,
        status: alreadyKnown ? "ACTIVE" : "NOT_CONNECTED",
        manageUrl: COMPOSIO_MANAGE_DASHBOARD_URL,
      };
    }

    const raw = yield* callTool(server.name, "COMPOSIO_MANAGE_CONNECTIONS", {
      toolkits: [normalized],
      reinitiate_all: action === "reconnect",
    });

    const parsed = parseComposioManageResult(raw, normalized);
    const connected = action !== "reconnect" && parsed.connected;
    if (parsed.recognized) {
      setComposioToolkitConnected(normalized, connected);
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
  });

  const checkComposioToolkitReadOnly = Effect.fnUntraced(function* (
    serverName: string,
    slug: string,
  ) {
    return yield* Effect.gen(function* () {
      const raw = yield* callTool(
        serverName,
        "COMPOSIO_SEARCH_TOOLS",
        { queries: [{ use_case: `list actions in ${slug}` }] },
        { silent: true },
      );
      const statuses = parseComposioSearchConnectionStatuses(raw);
      for (const [k, active] of statuses.entries()) setComposioToolkitConnected(k, active);
      return statuses.get(slug) ?? null;
    }).pipe(Effect.catchCause(() => Effect.succeed(null)));
  });

  const syncComposioConnectedToolkits = Effect.fn("Mcp.syncComposioConnectedToolkits")(function* (
    candidateSlugs: readonly string[],
  ) {
    const server = findComposioServer();
    if (!server) return [];
    const lastSyncRow = sql
      .exec<{ value: string }>(
        `SELECT value FROM tock_meta WHERE key = ?`,
        COMPOSIO_LAST_SYNC_META_KEY,
      )
      .toArray()[0];
    const lastSync = lastSyncRow?.value ? Number(lastSyncRow.value) : 0;
    const now = yield* Clock.currentTimeMillis;
    if (Number.isFinite(lastSync) && now - lastSync < COMPOSIO_SYNC_TTL_MS) {
      return yield* listConnectedComposioToolkits();
    }
    const top = candidateSlugs
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s && s !== "composio")
      .slice(0, 12);
    if (top.length === 0) return yield* listConnectedComposioToolkits();
    yield* Effect.gen(function* () {
      const raw = yield* callTool(
        server.name,
        "COMPOSIO_SEARCH_TOOLS",
        { queries: top.map((slug) => ({ use_case: `use ${slug}` })) },
        { silent: true },
      );
      const statuses = parseComposioSearchConnectionStatuses(raw);
      for (const [k, active] of statuses.entries()) setComposioToolkitConnected(k, active);
      sql.exec(
        `INSERT OR REPLACE INTO tock_meta (key, value) VALUES (?, ?)`,
        COMPOSIO_LAST_SYNC_META_KEY,
        String(yield* Clock.currentTimeMillis),
      );
    }).pipe(
      // Non-fatal: keep the tracked set, and back off two minutes so a broken hub is not retried on every call.
      Effect.catchCause(() =>
        Effect.sync(() =>
          sql.exec(
            `INSERT OR REPLACE INTO tock_meta (key, value) VALUES (?, ?)`,
            COMPOSIO_LAST_SYNC_META_KEY,
            String(now - COMPOSIO_SYNC_TTL_MS + 120_000),
          ),
        ),
      ),
    );
    return yield* listConnectedComposioToolkits();
  });

  return Mcp.of({
    listServers,
    listServerViews,
    dropOrphanServers,
    invalidateSecret,
    upsertServer,
    connectOAuth,
    freshSignIn,
    reconnect,
    isOAuthCallback,
    handleOAuthCallback,
    deleteServer,
    setEnabled,
    checkServer,
    indexTools,
    countIndexedTools,
    listIndexedTools,
    searchTools,
    indexMcpTools,
    searchMcpTools,
    discoverTools,
    isToolReadOnly,
    callTool,
    listConnectedComposioToolkits,
    manageComposioToolkit,
    syncComposioConnectedToolkits,
  });
});

export const layer = Layer.effect(Mcp, make);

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
    /\b(?:does\s+not|doesn't|do\s+not|don't)\s+have\s+(?:an?\s+)?active\s+connection\b/i.test(
      text,
    ) ||
    /\bstatus["']?\s*[:=]\s*["']?(?:inactive|expired|failed|initiated|pending|not_connected|disconnected|revoked)\b/i.test(
      text,
    )
  ) {
    return false;
  }
  return /\b(?:already\s+connected|active\s+connection|status["']?\s*[:=]\s*["']?active)\b/i.test(
    text,
  );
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
          const slug = String(entry.toolkit ?? entry.slug ?? entry.app ?? "")
            .trim()
            .toLowerCase();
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

function findToolkitEntry(
  obj: Record<string, unknown>,
  slug: string,
): Record<string, unknown> | null {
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
  const match = text.match(
    /https:\/\/(?:connect|dashboard|backend)\.composio\.dev\/link\/[^\s"'<>)\]]+/i,
  );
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
    const status =
      typeof rec.status === "string" && rec.status.trim() ? rec.status.trim() : undefined;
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
  const redirectUrl =
    explicitRedirect || (combinedText ? extractConnectLinkUrl(combinedText) : undefined);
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
  const hasExplicitStatus =
    Boolean(upperStatus) && upperStatus !== "ERROR" && upperStatus !== "UNKNOWN";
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
    rawStatus ||
    (isErrorEnvelope
      ? "ERROR"
      : connected
        ? "ACTIVE"
        : redirectUrl
          ? "INITIATED"
          : recognized
            ? "NOT_CONNECTED"
            : "UNKNOWN");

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
