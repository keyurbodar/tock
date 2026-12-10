import {
  classifyDeployError,
  deployUserKikoWorker,
  ensureWorkersSubdomain,
  exchangeCloudflarePkceCode,
  probeCloudflareAccounts,
  refreshCloudflareOAuthToken,
  type PackagedWorkerModule,
} from "./cf-deployer.js";
import { verifyClerkRequest } from "./clerk-auth.js";
import { deleteUserBackend, getUserBackend, recordDeployEvent, upsertUserBackend } from "./db.js";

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
const inFlightExchanges = new Map<string, Promise<CachedExchangePayload>>();
const recentExchanges = new Map<string, { readonly expiresAt: number; readonly payload: CachedExchangePayload }>();

function readCachedExchange(cacheKey: string): CachedExchangePayload | null {
  const hit = recentExchanges.get(cacheKey);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    recentExchanges.delete(cacheKey);
    return null;
  }
  return hit.payload;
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

function jsonNoStore(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

async function loadHeadlessServerBundle(env: ControlPlaneEnv): Promise<{
  readonly serverBundle: Uint8Array;
  readonly modules: readonly PackagedWorkerModule[];
  readonly compatibilityDate: string;
  readonly compatibilityFlags: readonly string[];
}> {
  const res = await env.ASSETS.fetch("https://assets.local/_bundles/kiko-server.mjs");
  if (!res.ok) {
    throw new Error("Headless Kiko server bundle (_bundles/kiko-server.mjs) is not packaged in this deploy");
  }
  const serverBundle = new Uint8Array(await res.arrayBuffer());

  const manifestRes = await env.ASSETS.fetch("https://assets.local/_bundles/manifest.json");
  let compatibilityDate = "2026-09-01";
  let compatibilityFlags: readonly string[] = ["nodejs_compat", "durable_object_io_tasks_prevent_eviction"];
  let moduleSpecs: Array<{ readonly name: string; readonly contentType: string }> = [];

  if (manifestRes.ok) {
    const parsed = (await manifestRes.json().catch(() => null)) as {
      compatibilityDate?: string;
      compatibilityFlags?: string[];
      modules?: Array<{ name?: string; contentType?: string }>;
      wasmModules?: string[];
    } | null;
    if (typeof parsed?.compatibilityDate === "string" && parsed.compatibilityDate) {
      compatibilityDate = parsed.compatibilityDate;
    }
    if (Array.isArray(parsed?.compatibilityFlags) && parsed.compatibilityFlags.length > 0) {
      compatibilityFlags = parsed.compatibilityFlags;
    }
    if (Array.isArray(parsed?.modules)) {
      moduleSpecs = parsed.modules
        .filter((m): m is { name: string; contentType: string } => typeof m?.name === "string" && typeof m?.contentType === "string");
    } else if (Array.isArray(parsed?.wasmModules)) {
      moduleSpecs = parsed.wasmModules
        .filter((n): n is string => typeof n === "string" && n.endsWith(".wasm"))
        .map((name) => ({ name, contentType: "application/wasm" }));
    }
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
}

export default {
  async fetch(request: Request, env: ControlPlaneEnv): Promise<Response> {
    const url = new URL(request.url);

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
      if (url.pathname === "/sw.js" || url.pathname.startsWith("/brand/") || isHtml) {
        return withCacheControl(asset, "no-cache");
      }
      return asset;
    }

    // 2. Public health & OAuth metadata
    if (url.pathname === "/api/control/health" && request.method === "GET") {
      return jsonNoStore({
        ok: true,
        service: "kiko-control-plane",
        latestServerVersion: env.KIKO_SERVER_VERSION,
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
      const body = (await request.json().catch(() => null)) as {
        code?: string;
        codeVerifier?: string;
        redirectUri?: string;
        timezone?: string;
      } | null;
      if (!body?.code || !body?.codeVerifier) {
        return jsonNoStore({ ok: false, error: "missing_code_or_verifier" }, 400);
      }
      const cacheKey = `${auth.userId}:${body.code}`;
      const connectStartedAt = Date.now();
      try {
        let payload = readCachedExchange(cacheKey);
        if (!payload) {
          let pending = inFlightExchanges.get(cacheKey);
          if (!pending) {
            pending = (async () => {
              const tokens = await exchangeCloudflarePkceCode({
                clientId: env.CF_OAUTH_CLIENT_ID,
                redirectUri: body.redirectUri || env.CF_OAUTH_REDIRECT_URI,
                code: body.code!,
                codeVerifier: body.codeVerifier!,
              });
              const accounts = await probeCloudflareAccounts(tokens.accessToken);
              const res: CachedExchangePayload = {
                cfAccessToken: tokens.accessToken,
                cfRefreshToken: tokens.refreshToken ?? null,
                expiresIn: tokens.expiresIn ?? 3600,
                accounts,
              };
              recentExchanges.set(cacheKey, { expiresAt: Date.now() + EXCHANGE_TTL_MS, payload: res });
              return res;
            })();
            inFlightExchanges.set(cacheKey, pending);
            void pending.finally(() => inFlightExchanges.delete(cacheKey));
          }
          payload = await pending;
        }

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
          subdomain: account.subdomain || existing?.cfSubdomain || undefined,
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

        await upsertUserBackend(
          env.AUTH_DB,
          {
            clerkUserId: auth.userId,
            backendOrigin: deployed.backendOrigin,
            accessKey,
            cfAccountId: deployed.accountId,
            cfSubdomain: deployed.subdomain,
            workerName: deployed.workerName,
            cfRefreshToken: payload.cfRefreshToken,
            r2Enabled: deployed.r2Enabled,
            maxFileBytes: deployed.maxFileBytes,
            deployedVersion: deployed.version,
            updatedAt: Date.now(),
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
          backend: {
            ...deployed,
            accessKey,
            latestVersion: env.KIKO_SERVER_VERSION,
            updateAvailable: false,
          },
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
      const body = (await request.json().catch(() => null)) as {
        code?: string;
        codeVerifier?: string;
        redirectUri?: string;
      } | null;
      if (!body?.code || !body?.codeVerifier) {
        return jsonNoStore({ ok: false, error: "missing_code_or_verifier" }, 400);
      }
      const cacheKey = `${auth.userId}:${body.code}`;
      const connectStartedAt = Date.now();
      try {
        const cached = readCachedExchange(cacheKey);
        if (cached) {
          return jsonNoStore({ ok: true, ...cached });
        }
        let pending = inFlightExchanges.get(cacheKey);
        if (!pending) {
          pending = (async () => {
            const tokens = await exchangeCloudflarePkceCode({
              clientId: env.CF_OAUTH_CLIENT_ID,
              redirectUri: body.redirectUri || env.CF_OAUTH_REDIRECT_URI,
              code: body.code!,
              codeVerifier: body.codeVerifier!,
            });
            const accounts = await probeCloudflareAccounts(tokens.accessToken);
            const payload: CachedExchangePayload = {
              cfAccessToken: tokens.accessToken,
              cfRefreshToken: tokens.refreshToken ?? null,
              expiresIn: tokens.expiresIn ?? 3600,
              accounts,
            };
            recentExchanges.set(cacheKey, { expiresAt: Date.now() + EXCHANGE_TTL_MS, payload });
            return payload;
          })();
          inFlightExchanges.set(cacheKey, pending);
          void pending.finally(() => inFlightExchanges.delete(cacheKey));
        }
        const payload = await pending;
        return jsonNoStore({ ok: true, ...payload });
      } catch (err) {
        return jsonNoStore({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    // 5b. Probe a user-pasted Cloudflare API token (fallback when user prefers manual token)
    if (url.pathname === "/api/control/cloudflare/probe-token" && request.method === "POST") {
      const body = (await request.json().catch(() => null)) as { cfApiToken?: string } | null;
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
      const body = (await request.json().catch(() => null)) as {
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
      const body = (await request.json().catch(() => null)) as {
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
      let cfRefreshToken = body?.cfRefreshToken ?? existing?.cfRefreshToken ?? null;
      const accountId = body?.accountId || existing?.cfAccountId;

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
          cfRefreshToken = refreshed.refreshToken ?? cfRefreshToken;
        } catch {
          return jsonNoStore({ ok: false, error: "cf_reconnect_required" }, 401);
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
          subdomain: body?.subdomain || existing?.cfSubdomain || undefined,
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

        await upsertUserBackend(
          env.AUTH_DB,
          {
            clerkUserId: auth.userId,
            backendOrigin: deployed.backendOrigin,
            accessKey,
            cfAccountId: deployed.accountId,
            cfSubdomain: deployed.subdomain,
            workerName: deployed.workerName,
            cfRefreshToken,
            r2Enabled: deployed.r2Enabled,
            maxFileBytes: deployed.maxFileBytes,
            deployedVersion: deployed.version,
            updatedAt: Date.now(),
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
          backend: {
            ...deployed,
            accessKey,
            latestVersion: env.KIKO_SERVER_VERSION,
            updateAvailable: false,
          },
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
  },
};
