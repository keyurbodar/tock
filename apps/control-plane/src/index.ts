import {
  classifyDeployError,
  deployUserKikoWorker,
  ensureWorkersSubdomain,
  exchangeCloudflarePkceCode,
  probeCloudflareAccounts,
  refreshCloudflareOAuthToken,
  type DeployKikoBackendResult,
  type PackagedWorkerModule,
} from "./cf-deployer.js";
import { verifyClerkRequest } from "./clerk-auth.js";
import {
  deleteUserBackend,
  getUserBackend,
  persistCfRefreshToken,
  recordDeployEvent,
  upsertUserBackend,
} from "./db.js";

export interface ControlPlaneEnv {
  readonly ASSETS: Fetcher;
  readonly AUTH_DB: D1Database;
  readonly CLERK_JWKS_URL: string;
  readonly CLERK_ISSUER: string;
  readonly CF_OAUTH_CLIENT_ID: string;
  readonly CF_OAUTH_REDIRECT_URI: string;
  readonly KIKO_SERVER_VERSION: string;
  readonly CONTROL_PLANE_MASTER_KEY?: string;
}

type CachedExchangePayload = {
  readonly cfAccessToken: string;
  readonly cfRefreshToken: string | null;
  readonly expiresIn: number;
  readonly accounts: Awaited<ReturnType<typeof probeCloudflareAccounts>>;
};

const EXCHANGE_TTL_MS = 60_000;
const MAX_CACHED_EXCHANGES = 128;
const MAX_JSON_BODY_BYTES = 64 * 1024;
const inFlightExchanges = new Map<string, Promise<CachedExchangePayload>>();
const recentExchanges = new Map<string, { readonly expiresAt: number; readonly payload: CachedExchangePayload }>();

function sweepExpiredExchanges(): void {
  const now = Date.now();
  for (const [key, entry] of recentExchanges) {
    if (now > entry.expiresAt) recentExchanges.delete(key);
  }
}

function storeCachedExchange(cacheKey: string, payload: CachedExchangePayload): void {
  sweepExpiredExchanges();
  // Cap size: evict oldest-inserted entries first (Map preserves order).
  while (recentExchanges.size >= MAX_CACHED_EXCHANGES) {
    const oldest = recentExchanges.keys().next().value;
    if (oldest === undefined) break;
    recentExchanges.delete(oldest);
  }
  recentExchanges.set(cacheKey, { expiresAt: Date.now() + EXCHANGE_TTL_MS, payload });
}

function readCachedExchange(cacheKey: string): CachedExchangePayload | null {
  sweepExpiredExchanges();
  const hit = recentExchanges.get(cacheKey);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    recentExchanges.delete(cacheKey);
    return null;
  }
  return hit.payload;
}

/**
 * Cache key for a PKCE exchange: SHA-256 hash of
 * (userId, code, codeVerifier, redirectUri) so raw codes/verifiers are
 * never retained as map keys and distinct verifiers/redirects never collide.
 */
async function exchangeCacheKey(
  userId: string,
  code: string,
  codeVerifier: string,
  redirectUri: string,
): Promise<string> {
  const material = [userId, code, codeVerifier, redirectUri].join("\0");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** In-flight dedupe + short-TTL cache for OAuth exchange+probe, shared by /connect and /exchange. */
function getOrStartExchange(
  cacheKey: string,
  load: () => Promise<CachedExchangePayload>,
): Promise<CachedExchangePayload> {
  const cached = readCachedExchange(cacheKey);
  if (cached) return Promise.resolve(cached);
  const existing = inFlightExchanges.get(cacheKey);
  if (existing) return existing;
  const pending = (async () => {
    const payload = await load();
    storeCachedExchange(cacheKey, payload);
    return payload;
  })();
  inFlightExchanges.set(cacheKey, pending);
  const clearInFlight = () => {
    if (inFlightExchanges.get(cacheKey) === pending) inFlightExchanges.delete(cacheKey);
  };
  // then(onOk, onErr) instead of .finally(): the derived promise always
  // resolves, so cleanup can never surface as an unhandled rejection.
  void pending.then(clearInFlight, clearInFlight);
  return pending;
}

// @effect-diagnostics extendsNativeError:off
class JsonBodyTooLargeError extends Error {
  constructor() {
    super("json_body_too_large");
    this.name = "JsonBodyTooLargeError";
  }
}

/**
 * Read and JSON-parse a request body capped at 64 KiB. Enforces the cap via
 * Content-Length when present AND while streaming, so an oversized body is
 * rejected (413) before JSON.parse ever runs on it. Returns null for
 * empty/unparseable bodies (existing handlers treat that as missing fields).
 */
async function readJsonBodyCapped(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_JSON_BODY_BYTES) {
    throw new JsonBodyTooLargeError();
  }
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_JSON_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new JsonBodyTooLargeError();
      }
      chunks.push(value);
    }
  }
  if (total === 0) return null;
  let bytes: Uint8Array;
  if (chunks.length === 1) {
    bytes = chunks[0]!;
  } else {
    bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  }
  const text = new TextDecoder().decode(bytes);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function generateRandomHex(bytes = 32): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function withCacheControl(response: Response, cacheControl: string, onlyIfUnset = false): Response {
  if (onlyIfUnset && response.headers.has("cache-control")) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", cacheControl);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};

function jsonNoStore(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store", ...SECURITY_HEADERS },
  });
}

/**
 * Canonical backend shape shared by GET /backend and the connect/deploy
 * responses: cfAccountId/cfSubdomain/deployedVersion/... alongside the
 * deployer's accountId/subdomain/version aliases so no caller breaks.
 */
function backendResponse(
  deployed: DeployKikoBackendResult,
  accessKey: string,
  latestVersion: string,
  updatedAt: number,
): Record<string, unknown> {
  return {
    backendOrigin: deployed.backendOrigin,
    accessKey,
    cfAccountId: deployed.accountId,
    accountId: deployed.accountId,
    cfSubdomain: deployed.subdomain,
    subdomain: deployed.subdomain,
    workerName: deployed.workerName,
    r2Enabled: deployed.r2Enabled,
    maxFileBytes: deployed.maxFileBytes,
    deployedVersion: deployed.version,
    version: deployed.version,
    healthy: deployed.healthy,
    latestVersion,
    updateAvailable: deployed.version !== latestVersion,
    updatedAt,
  };
}

type HeadlessServerBundle = {
  readonly serverBundle: Uint8Array;
  readonly modules: readonly PackagedWorkerModule[];
  readonly compatibilityDate: string;
  readonly compatibilityFlags: readonly string[];
};

// Bundles are immutable per deploy: cache the loaded package per isolate
// (keyed by the ASSETS binding object so distinct bindings/environments in
// one process never share a stale entry) instead of re-fetching/re-reading
// ~12MB of assets on every deploy call.
const bundleCache = new WeakMap<object, { bundle: HeadlessServerBundle | null; promise: Promise<HeadlessServerBundle> | null }>();

async function loadHeadlessServerBundle(env: ControlPlaneEnv): Promise<HeadlessServerBundle> {
  const cacheKey: object = env.ASSETS;
  let entry = bundleCache.get(cacheKey);
  if (!entry) {
    entry = { bundle: null, promise: null };
    bundleCache.set(cacheKey, entry);
  }
  if (entry.bundle) return entry.bundle;
  if (entry.promise) return entry.promise;

  const loading = (async (): Promise<HeadlessServerBundle> => {
    const res = await env.ASSETS.fetch("https://assets.local/_bundles/kiko-server.mjs");
    if (!res.ok) {
      throw new Error("Headless Kiko server bundle (_bundles/kiko-server.mjs) is not packaged in this deploy");
    }
    const serverBundle = new Uint8Array(await res.arrayBuffer());

    // The manifest is REQUIRED: deploying without the WASM sidecar modules
    // it declares produces a worker that crashes at runtime, so a missing
    // or invalid manifest must fail loudly here instead of degrading silently.
    const manifestRes = await env.ASSETS.fetch("https://assets.local/_bundles/manifest.json");
    if (!manifestRes.ok) {
      throw new Error(
        "Headless Kiko bundle manifest (_bundles/manifest.json) is missing in this deploy; refusing to deploy without WASM modules",
      );
    }
    const parsed = (await manifestRes.json().catch(() => null)) as {
      compatibilityDate?: string;
      compatibilityFlags?: string[];
      modules?: Array<{ name?: string; contentType?: string }>;
      wasmModules?: string[];
    } | null;
    if (!parsed || typeof parsed !== "object") {
      throw new Error("Headless Kiko bundle manifest (_bundles/manifest.json) is invalid; refusing to deploy without WASM modules");
    }

    let compatibilityDate = "2026-09-01";
    let compatibilityFlags: readonly string[] = ["nodejs_compat", "durable_object_io_tasks_prevent_eviction"];
    let moduleSpecs: Array<{ readonly name: string; readonly contentType: string }>;

    if (typeof parsed.compatibilityDate === "string" && parsed.compatibilityDate) {
      compatibilityDate = parsed.compatibilityDate;
    }
    if (Array.isArray(parsed.compatibilityFlags) && parsed.compatibilityFlags.length > 0) {
      compatibilityFlags = parsed.compatibilityFlags;
    }
    if (Array.isArray(parsed.modules)) {
      if (parsed.modules.some((m) => typeof m?.name !== "string" || typeof m?.contentType !== "string")) {
        throw new Error("Headless Kiko bundle manifest (_bundles/manifest.json) has invalid module entries; refusing to deploy");
      }
      moduleSpecs = parsed.modules as Array<{ name: string; contentType: string }>;
    } else if (Array.isArray(parsed.wasmModules)) {
      if (parsed.wasmModules.some((n) => typeof n !== "string" || !n.endsWith(".wasm"))) {
        throw new Error("Headless Kiko bundle manifest (_bundles/manifest.json) has invalid wasmModules entries; refusing to deploy");
      }
      moduleSpecs = parsed.wasmModules.map((name) => ({ name, contentType: "application/wasm" }));
    } else {
      throw new Error(
        "Headless Kiko bundle manifest (_bundles/manifest.json) declares no modules/wasmModules; refusing to deploy without WASM modules",
      );
    }

    const modules = await Promise.all(
      moduleSpecs.map(async (spec): Promise<PackagedWorkerModule> => {
        const mRes = await env.ASSETS.fetch(`https://assets.local/_bundles/${encodeURIComponent(spec.name)}`);
        if (!mRes.ok) {
          throw new Error(`Missing packaged sidecar module: ${spec.name}`);
        }
        return {
          name: spec.name,
          contentType: spec.contentType,
          bytes: new Uint8Array(await mRes.arrayBuffer()),
        };
      }),
    );

    return { serverBundle, modules, compatibilityDate, compatibilityFlags };
  })();

  entry.promise = loading;
  try {
    entry.bundle = await loading;
    return entry.bundle;
  } finally {
    // Clear the in-flight promise either way: on success `entry.bundle`
    // serves later calls, on failure a later request can retry the load.
    if (entry.promise === loading) entry.promise = null;
  }
}

const webBuildIdCache = new WeakMap<object, string | null>();

async function loadWebBuildId(env: ControlPlaneEnv): Promise<string | null> {
  const cacheKey: object = env.ASSETS;
  if (webBuildIdCache.has(cacheKey)) {
    return webBuildIdCache.get(cacheKey) ?? null;
  }
  try {
    const res = await env.ASSETS.fetch("https://assets.local/build-meta.json");
    if (!res.ok) {
      webBuildIdCache.set(cacheKey, null);
      return null;
    }
    const parsed = (await res.json()) as { buildId?: unknown } | null;
    const id = typeof parsed?.buildId === "string" && parsed.buildId.trim().length > 0 ? parsed.buildId.trim() : null;
    webBuildIdCache.set(cacheKey, id);
    return id;
  } catch {
    return null;
  }
}

async function handleRequest(request: Request, env: ControlPlaneEnv): Promise<Response> {
    const url = new URL(request.url);

    // Force HTTPS on the production custom domain so mobile browsers never land
    // on an insecure HTTP context where WebCrypto/PKCE and Secure cookies fail.
    if (url.protocol === "http:" && url.hostname === "app.kiko.works") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }

    // 0. Packaged bundles are internal (fetched via the ASSETS binding by
    // loadHeadlessServerBundle) and must never be served publicly.
    if (url.pathname.startsWith("/_bundles/")) {
      return jsonNoStore({ ok: false, error: "not_found" }, 404);
    }

    // 1. Static assets & SPA shell (never hits D1 or compute)
    if (url.pathname.startsWith("/assets/")) {
      const asset = await env.ASSETS.fetch(request);
      if (asset.headers.get("content-type")?.startsWith("text/html")) {
        return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
      }
      return asset.status === 200 ? withCacheControl(asset, "public, max-age=31536000, immutable") : asset;
    }

    if (!url.pathname.startsWith("/api/control/")) {
      const asset = await env.ASSETS.fetch(request);
      const isHtml = asset.headers.get("content-type")?.startsWith("text/html");
      if (url.pathname === "/sw.js" || url.pathname === "/build-meta.json" || url.pathname.startsWith("/brand/") || isHtml) {
        return withCacheControl(asset, "no-cache");
      }
      return asset;
    }

    // 2. Public health & OAuth metadata
    if (url.pathname === "/api/control/health" && request.method === "GET") {
      const webBuildId = await loadWebBuildId(env);
      return jsonNoStore({
        ok: true,
        service: "kiko-control-plane",
        latestServerVersion: env.KIKO_SERVER_VERSION,
        webBuildId,
        cfOAuthClientId: env.CF_OAUTH_CLIENT_ID,
        cfOAuthRedirectUri: env.CF_OAUTH_REDIRECT_URI,
      });
    }

    // 3. Clerk JWT authentication for all control-plane mutations/reads
    const auth = await verifyClerkRequest(request, env.CLERK_JWKS_URL, env.CLERK_ISSUER);
    if (!auth.ok) {
      return jsonNoStore({ ok: false, error: auth.reason }, auth.status);
    }

    // 4. Current user's backend connection
    if (url.pathname === "/api/control/backend" && request.method === "GET") {
      const record = await getUserBackend(env.AUTH_DB, auth.userId, env.CONTROL_PLANE_MASTER_KEY);
      if (!record) {
        return jsonNoStore({ ok: true, connected: false, latestVersion: env.KIKO_SERVER_VERSION });
      }
      return jsonNoStore({
        ok: true,
        connected: true,
        backend: {
          backendOrigin: record.backendOrigin,
          accessKey: record.accessKey,
          cfAccountId: record.cfAccountId,
          cfSubdomain: record.cfSubdomain,
          workerName: record.workerName,
          r2Enabled: record.r2Enabled,
          maxFileBytes: record.maxFileBytes,
          deployedVersion: record.deployedVersion,
          latestVersion: env.KIKO_SERVER_VERSION,
          updateAvailable: record.deployedVersion !== env.KIKO_SERVER_VERSION,
          updatedAt: record.updatedAt,
        },
      });
    }

    if (url.pathname === "/api/control/backend" && request.method === "DELETE") {
      await deleteUserBackend(env.AUTH_DB, auth.userId);
      return jsonNoStore({ ok: true });
    }

    // 5a. Fast single-round-trip OAuth exchange + immediate parallel deploy (for 1-account users).
    if (url.pathname === "/api/control/cloudflare/connect" && request.method === "POST") {
      const body = (await readJsonBodyCapped(request)) as {
        code?: string;
        codeVerifier?: string;
        redirectUri?: string;
        timezone?: string;
      } | null;
      if (!body?.code || !body?.codeVerifier) {
        return jsonNoStore({ ok: false, error: "missing_code_or_verifier" }, 400);
      }
      const redirectUri = body.redirectUri || env.CF_OAUTH_REDIRECT_URI;
      const cacheKey = await exchangeCacheKey(auth.userId, body.code, body.codeVerifier, redirectUri);
      const connectStartedAt = Date.now();
      try {
        const payload = await getOrStartExchange(cacheKey, async () => {
          const tokens = await exchangeCloudflarePkceCode({
            clientId: env.CF_OAUTH_CLIENT_ID,
            redirectUri,
            code: body.code!,
            codeVerifier: body.codeVerifier!,
          });
          const accounts = await probeCloudflareAccounts(tokens.accessToken);
          return {
            cfAccessToken: tokens.accessToken,
            cfRefreshToken: tokens.refreshToken ?? null,
            expiresIn: tokens.expiresIn ?? 3600,
            accounts,
          };
        });

        if (payload.accounts.length === 0) {
          return jsonNoStore({ ok: false, fault: "user", error: "No Cloudflare account found for this login." }, 400);
        }
        if (payload.accounts.length > 1) {
          return jsonNoStore({
            ok: true,
            status: "choose_account",
            cfAccessToken: payload.cfAccessToken,
            cfRefreshToken: payload.cfRefreshToken,
            accounts: payload.accounts,
          });
        }

        const account = payload.accounts[0]!;
        const [existing, bundlePack] = await Promise.all([
          getUserBackend(env.AUTH_DB, auth.userId, env.CONTROL_PLANE_MASTER_KEY),
          loadHeadlessServerBundle(env),
        ]);
        const accessKey = existing?.accessKey || generateRandomHex(32);
        const vaultMasterKey = generateRandomHex(32);

        const deployed = await deployUserKikoWorker({
          cfAccessToken: payload.cfAccessToken,
          accountId: account.id,
          workerName: existing?.workerName || "kiko",
          // Never reuse a subdomain stored for a different Cloudflare account.
          subdomain:
            account.subdomain ||
            (existing?.cfAccountId === account.id ? existing?.cfSubdomain : undefined) ||
            undefined,
          accessKey,
          vaultMasterKey,
          seedAccessKey: !existing,
          ownerEmail: auth.email,
          serverBundle: bundlePack.serverBundle,
          modules: bundlePack.modules,
          compatibilityDate: bundlePack.compatibilityDate,
          compatibilityFlags: bundlePack.compatibilityFlags,
          serverVersion: env.KIKO_SERVER_VERSION,
          allowedOrigins: "https://app.kiko.works,http://localhost:8851",
          timezone: body.timezone,
          preferR2: account.r2Enabled,
          skipHealthPoll: true,
        });

        const updatedAt = Date.now();
        await upsertUserBackend(
          env.AUTH_DB,
          {
            clerkUserId: auth.userId,
            backendOrigin: deployed.backendOrigin,
            accessKey,
            cfAccountId: deployed.accountId,
            cfSubdomain: deployed.subdomain,
            workerName: deployed.workerName,
            // On account switch with no new token, db clears the stored token.
            cfRefreshToken:
              payload.cfRefreshToken ??
              (existing?.cfAccountId === deployed.accountId ? existing?.cfRefreshToken ?? null : null),
            r2Enabled: deployed.r2Enabled,
            maxFileBytes: deployed.maxFileBytes,
            deployedVersion: deployed.version,
            updatedAt,
          },
          env.CONTROL_PLANE_MASTER_KEY,
        );

        await recordDeployEvent(env.AUTH_DB, {
          clerkUserId: auth.userId,
          action: "connect",
          ok: true,
          detail: `${deployed.backendOrigin} v${deployed.version} r2=${deployed.r2Enabled}`,
          durationMs: Date.now() - connectStartedAt,
        });

        return jsonNoStore({
          ok: true,
          status: "deployed",
          backend: backendResponse(deployed, accessKey, env.KIKO_SERVER_VERSION, updatedAt),
        });
      } catch (err) {
        const classified = classifyDeployError(err);
        if (classified.fault === "platform") {
          console.error("[kiko-connect-fault]", classified.rawDetail);
        }
        await recordDeployEvent(env.AUTH_DB, {
          clerkUserId: auth.userId,
          action: "connect",
          ok: false,
          fault: classified.fault,
          detail: classified.rawDetail,
          durationMs: Date.now() - connectStartedAt,
        });
        return jsonNoStore(
          { ok: false, fault: classified.fault, error: classified.userMessage },
          classified.fault === "user" ? 400 : 500,
        );
      }
    }

    // 5. Cloudflare PKCE OAuth exchange + account/subdomain/R2 probe
    if (url.pathname === "/api/control/cloudflare/exchange" && request.method === "POST") {
      const body = (await readJsonBodyCapped(request)) as {
        code?: string;
        codeVerifier?: string;
        redirectUri?: string;
      } | null;
      if (!body?.code || !body?.codeVerifier) {
        return jsonNoStore({ ok: false, error: "missing_code_or_verifier" }, 400);
      }
      const redirectUri = body.redirectUri || env.CF_OAUTH_REDIRECT_URI;
      const cacheKey = await exchangeCacheKey(auth.userId, body.code, body.codeVerifier, redirectUri);
      try {
        const payload = await getOrStartExchange(cacheKey, async () => {
          const tokens = await exchangeCloudflarePkceCode({
            clientId: env.CF_OAUTH_CLIENT_ID,
            redirectUri,
            code: body.code!,
            codeVerifier: body.codeVerifier!,
          });
          const accounts = await probeCloudflareAccounts(tokens.accessToken);
          return {
            cfAccessToken: tokens.accessToken,
            cfRefreshToken: tokens.refreshToken ?? null,
            expiresIn: tokens.expiresIn ?? 3600,
            accounts,
          };
        });
        return jsonNoStore({ ok: true, ...payload });
      } catch (err) {
        return jsonNoStore({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    // 5b. Probe a user-pasted Cloudflare API token (fallback when user prefers manual token)
    if (url.pathname === "/api/control/cloudflare/probe-token" && request.method === "POST") {
      const body = (await readJsonBodyCapped(request)) as { cfApiToken?: string } | null;
      const cfApiToken = body?.cfApiToken?.trim();
      if (!cfApiToken) {
        return jsonNoStore({ ok: false, error: "missing_cf_token" }, 400);
      }
      try {
        const accounts = await probeCloudflareAccounts(cfApiToken);
        return jsonNoStore({ ok: true, accounts });
      } catch (err) {
        return jsonNoStore({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    // 6. Register missing workers.dev subdomain on user's Cloudflare account
    if (url.pathname === "/api/control/cloudflare/subdomain" && request.method === "POST") {
      const body = (await readJsonBodyCapped(request)) as {
        cfAccessToken?: string;
        accountId?: string;
        subdomain?: string;
      } | null;
      if (!body?.cfAccessToken || !body?.accountId) {
        return jsonNoStore({ ok: false, error: "missing_cf_token_or_account" }, 400);
      }
      try {
        const subdomain = await ensureWorkersSubdomain(body.cfAccessToken, body.accountId, body.subdomain);
        return jsonNoStore({ ok: true, subdomain });
      } catch (err) {
        return jsonNoStore({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    // 7. Deploy or upgrade headless Kiko backend directly into user's Cloudflare account
    if (url.pathname === "/api/control/cloudflare/deploy" && request.method === "POST") {
      const body = (await readJsonBodyCapped(request)) as {
        cfAccessToken?: string;
        cfRefreshToken?: string;
        accountId?: string;
        workerName?: string;
        subdomain?: string;
        timezone?: string;
        preferR2?: boolean;
      } | null;
      const existing = await getUserBackend(env.AUTH_DB, auth.userId, env.CONTROL_PLANE_MASTER_KEY);
      let cfAccessToken = body?.cfAccessToken;
      const accountId = body?.accountId || existing?.cfAccountId;
      const isAccountSwitch =
        existing != null && accountId != null && existing.cfAccountId !== accountId;
      // Never reuse the stored refresh token/subdomain across accounts: a
      // token minted for account A cannot refresh/deploy into account B.
      let cfRefreshToken =
        body?.cfRefreshToken ?? (isAccountSwitch ? null : existing?.cfRefreshToken ?? null);

      if (!accountId) {
        return jsonNoStore({ ok: false, error: "missing_cf_account" }, 400);
      }

      // Silent 1-click upgrade path: refresh saved OAuth grant without forcing re-login.
      if (!cfAccessToken) {
        if (!cfRefreshToken) {
          return jsonNoStore({ ok: false, error: "cf_reconnect_required" }, 401);
        }
        try {
          const refreshed = await refreshCloudflareOAuthToken({
            clientId: env.CF_OAUTH_CLIENT_ID,
            refreshToken: cfRefreshToken,
          });
          cfAccessToken = refreshed.accessToken;
          const rotatedRefreshToken = refreshed.refreshToken ?? cfRefreshToken;
          // Persist the rotated token IMMEDIATELY (before deploying): refresh
          // tokens rotate on use, so if the deploy below fails the old token
          // is already dead — only the newly stored one can recover the grant.
          if (rotatedRefreshToken !== cfRefreshToken && existing) {
            try {
              await persistCfRefreshToken(
                env.AUTH_DB,
                auth.userId,
                rotatedRefreshToken,
                env.CONTROL_PLANE_MASTER_KEY,
                accountId,
              );
            } catch (persistErr) {
              // Best-effort: the post-deploy upsert below also stores the
              // rotated token; don't abort a deploy we already hold a valid
              // access token for because this intermediate write hiccuped.
              console.error("[kiko-deploy] failed to persist rotated CF refresh token pre-deploy", persistErr);
            }
          }
          cfRefreshToken = rotatedRefreshToken;
        } catch (err) {
          if (err instanceof Error && err.message.includes("cf_reconnect_required")) {
            return jsonNoStore({ ok: false, error: "cf_reconnect_required" }, 401);
          }
          // 429/5xx/timeout during refresh is transient: do not force re-login.
          console.error("[kiko-deploy] Cloudflare token refresh failed transiently", err);
          return jsonNoStore({ ok: false, error: "cf_refresh_failed" }, 500);
        }
      }

      const deployStartedAt = Date.now();
      const deployAction = body?.cfAccessToken ? "deploy" : "upgrade";
      try {
        const accessKey = existing?.accessKey || generateRandomHex(32);
        const vaultMasterKey = generateRandomHex(32);
        const { serverBundle, modules, compatibilityDate, compatibilityFlags } = await loadHeadlessServerBundle(env);

        const deployed = await deployUserKikoWorker({
          cfAccessToken,
          accountId,
          workerName: body?.workerName || existing?.workerName || "kiko",
          // Never reuse a subdomain stored for a different Cloudflare account.
          subdomain:
            body?.subdomain ||
            (existing?.cfAccountId === accountId ? existing?.cfSubdomain : undefined) ||
            undefined,
          accessKey,
          vaultMasterKey,
          seedAccessKey: !existing,
          ownerEmail: auth.email,
          serverBundle,
          modules,
          compatibilityDate,
          compatibilityFlags,
          serverVersion: env.KIKO_SERVER_VERSION,
          allowedOrigins: "https://app.kiko.works,http://localhost:8851",
          timezone: body?.timezone,
          preferR2: body?.preferR2,
        });

        const updatedAt = Date.now();
        await upsertUserBackend(
          env.AUTH_DB,
          {
            clerkUserId: auth.userId,
            backendOrigin: deployed.backendOrigin,
            accessKey,
            cfAccountId: deployed.accountId,
            cfSubdomain: deployed.subdomain,
            workerName: deployed.workerName,
            // Null on account switch (no replacement token): db clears the
            // previously stored token instead of keeping account A's token.
            cfRefreshToken,
            r2Enabled: deployed.r2Enabled,
            maxFileBytes: deployed.maxFileBytes,
            deployedVersion: deployed.version,
            updatedAt,
          },
          env.CONTROL_PLANE_MASTER_KEY,
        );

        await recordDeployEvent(env.AUTH_DB, {
          clerkUserId: auth.userId,
          action: deployAction,
          ok: true,
          detail: `${deployed.backendOrigin} v${deployed.version} r2=${deployed.r2Enabled}`,
          durationMs: Date.now() - deployStartedAt,
        });

        return jsonNoStore({
          ok: true,
          backend: backendResponse(deployed, accessKey, env.KIKO_SERVER_VERSION, updatedAt),
        });
      } catch (err) {
        const classified = classifyDeployError(err);
        if (classified.fault === "platform") {
          console.error("[kiko-deploy-fault]", classified.rawDetail);
        }
        await recordDeployEvent(env.AUTH_DB, {
          clerkUserId: auth.userId,
          action: deployAction,
          ok: false,
          fault: classified.fault,
          detail: classified.rawDetail,
          durationMs: Date.now() - deployStartedAt,
        });
        return jsonNoStore(
          { ok: false, fault: classified.fault, error: classified.userMessage },
          classified.fault === "user" ? 400 : 500,
        );
      }
    }

    return jsonNoStore({ ok: false, error: "not_found" }, 404);
}

export default {
  async fetch(request: Request, env: ControlPlaneEnv): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (err) {
      if (err instanceof JsonBodyTooLargeError) {
        return jsonNoStore({ ok: false, error: "request_body_too_large" }, 413);
      }
      console.error("[kiko-control-plane] unhandled error", err);
      return jsonNoStore({ ok: false, error: "internal_error" }, 500);
    }
  },
};
