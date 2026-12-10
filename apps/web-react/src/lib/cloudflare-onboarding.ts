import { setBackendConfig, type BackendConnectionConfig } from "./backend-config"

const CF_OAUTH_AUTH_URL = "https://dash.cloudflare.com/oauth2/auth"
const PKCE_VERIFIER_KEY = "kiko.cf.pkce.verifier"
const PKCE_STATE_KEY = "kiko.cf.pkce.state"
const PKCE_FALLBACK_KEY = "kiko.cf.pkce.v1"
const PKCE_TTL_MS = 10 * 60 * 1000

function savePkceGrant(verifier: string, state: string): void {
  try {
    sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier)
    sessionStorage.setItem(PKCE_STATE_KEY, state)
  } catch {
    // ignore storage errors
  }
  try {
    localStorage.setItem(
      PKCE_FALLBACK_KEY,
      JSON.stringify({ verifier, state, expiresAt: Date.now() + PKCE_TTL_MS }),
    )
  } catch {
    // ignore storage errors
  }
}

/** Remove every PKCE artifact (session + localStorage fallback). Called synchronously on sign-out. */
export function clearCloudflarePkceKeys(): void {
  try {
    sessionStorage.removeItem(PKCE_VERIFIER_KEY)
    sessionStorage.removeItem(PKCE_STATE_KEY)
  } catch {
    // ignore storage errors
  }
  try {
    localStorage.removeItem(PKCE_FALLBACK_KEY)
  } catch {
    // ignore storage errors
  }
}

// Monotonic epoch for backend writes. Deploy/connect/disconnect (and sign-out
// via the auth bridge) bump it, so a slow pre-connect sync captured earlier
// can never overwrite a newer user-initiated write.
let backendWriteEpoch = 0

export function getBackendWriteEpoch(): number {
  return backendWriteEpoch
}

export function bumpBackendWriteEpoch(): number {
  backendWriteEpoch += 1
  return backendWriteEpoch
}

export type ControlPlaneFault = "user" | "platform" | "unknown"

// @effect-diagnostics-next-line extendsNativeError:off
export class ControlPlaneError extends Error {
  readonly _tag = "ControlPlaneError" as const
  readonly status: number
  readonly fault: ControlPlaneFault
  readonly code: string | null

  constructor(init: { readonly status: number; readonly fault?: ControlPlaneFault; readonly code?: string | null; readonly message: string }) {
    super(init.message)
    this.name = "ControlPlaneError"
    this.status = init.status
    this.fault = init.fault ?? "unknown"
    this.code = init.code ?? null
  }
}

/**
 * Normalize deploy/connect/sync backend payloads, whose field names differ
 * by endpoint (`accountId` vs `cfAccountId`, `subdomain` vs `cfSubdomain`,
 * `version` vs `deployedVersion`). Returns null when no origin is present.
 */
export function normalizeBackendConfig(raw: unknown): BackendConnectionConfig | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const originRaw =
    typeof r.backendOrigin === "string"
      ? r.backendOrigin
      : typeof r.origin === "string"
        ? r.origin
        : typeof r.url === "string"
          ? r.url
          : typeof r.workerUrl === "string"
            ? r.workerUrl
            : ""
  if (!originRaw.trim()) return null
  const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null)
  const deployedVersion = str(r.version) ?? str(r.deployedVersion)
  const latestVersion = str(r.latestVersion)
  return {
    backendOrigin: originRaw.replace(/\/+$/, ""),
    accessKey: str(r.accessKey),
    clerkUserId: str(r.clerkUserId) ?? str(r.userId) ?? undefined,
    authMethod: r.authMethod === "oauth" || r.authMethod === "api_token" ? r.authMethod : undefined,
    cfAccountId: str(r.accountId) ?? str(r.cfAccountId),
    cfSubdomain: str(r.subdomain) ?? str(r.cfSubdomain),
    workerName: str(r.workerName),
    r2Enabled: Boolean(r.r2Enabled),
    maxFileBytes: typeof r.maxFileBytes === "number" ? r.maxFileBytes : 4 * 1024 * 1024,
    deployedVersion,
    latestVersion,
    updateAvailable:
      typeof r.updateAvailable === "boolean"
        ? r.updateAvailable
        : Boolean(deployedVersion && latestVersion && deployedVersion !== latestVersion),
  }
}

function assertOAuthState(paramsState: string | null | undefined, expectedState: string | null): void {
  // When state was stored at flow start, the callback MUST echo it exactly.
  if (expectedState && (!paramsState || expectedState !== paramsState)) {
    throw new ControlPlaneError({
      status: 400,
      fault: "user",
      code: "oauth_state_mismatch",
      message: "Cloudflare OAuth state mismatch — please try connecting again",
    })
  }
}

function consumePkceGrant(): { readonly verifier: string | null; readonly state: string | null } {
  let verifier: string | null = null
  let state: string | null = null
  try {
    verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY)
    state = sessionStorage.getItem(PKCE_STATE_KEY)
    sessionStorage.removeItem(PKCE_VERIFIER_KEY)
    sessionStorage.removeItem(PKCE_STATE_KEY)
  } catch {
    // ignore
  }
  try {
    const raw = localStorage.getItem(PKCE_FALLBACK_KEY)
    localStorage.removeItem(PKCE_FALLBACK_KEY)
    if (!verifier && raw) {
      const parsed = JSON.parse(raw) as { verifier?: string; state?: string; expiresAt?: number } | null
      if (parsed?.verifier && (!parsed.expiresAt || Date.now() <= parsed.expiresAt)) {
        verifier = parsed.verifier
        state = state ?? parsed.state ?? null
      }
    }
  } catch {
    // ignore
  }
  return { verifier, state }
}

/** Scopes required to deploy a Kiko Worker + SQLite Durable Object + optional R2 bucket into the user's CF account. */
export const CF_OAUTH_SCOPES = [
  "workers-scripts.write",
  "account-settings.read",
  "workers-r2.write",
  "offline_access",
].join(" ")

const CF_TOKEN_TEMPLATE_KEYS = [
  { key: "workers_scripts", type: "edit" },
  { key: "account_settings", type: "read" },
  { key: "workers_r2", type: "edit" },
]

export const CF_TOKEN_TEMPLATE_URL = `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(JSON.stringify(CF_TOKEN_TEMPLATE_KEYS))}&accountId=*&zoneId=all&name=Yuki`

export interface CloudflareAccountProbe {
  readonly id: string
  readonly name: string
  readonly subdomain: string | null
  readonly r2Enabled: boolean
  readonly existingWorker: boolean
}

declare const __KIKO_WEB_BUILD_ID__: string | undefined

export function getCurrentWebBuildId(): string {
  return typeof __KIKO_WEB_BUILD_ID__ === "string" && __KIKO_WEB_BUILD_ID__.length > 0
    ? __KIKO_WEB_BUILD_ID__
    : "dev"
}

export interface ControlPlaneConfig {
  readonly latestServerVersion: string
  readonly webBuildId?: string | null
  readonly cfOAuthClientId: string
  readonly cfOAuthRedirectUri: string
}

function base64Url(bytes: Uint8Array): string {
  let bin = ""
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

async function generatePkcePair(): Promise<{ readonly verifier: string; readonly challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  return { verifier, challenge: base64Url(new Uint8Array(digest)) }
}

async function controlPlaneFetch<T>(
  path: string,
  clerkToken: string | null,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers)
  if (clerkToken) headers.set("authorization", `Bearer ${clerkToken}`)
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json")
  }
  const signal =
    init.signal ?? (typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(35_000) : undefined)
  const res = await fetch(path, { ...init, headers, ...(signal ? { signal } : {}) })
  const json = (await res.json().catch(() => null)) as
    | (T & { ok?: boolean; error?: string; code?: string; errorCode?: string; fault?: string; message?: string; detail?: string })
    | null
  if (!res.ok || !json || json.ok === false) {
    const rawMessage = json?.error || json?.message || json?.detail || `Control plane request failed (${res.status})`
    const fault: ControlPlaneFault =
      json?.fault === "user" || json?.fault === "platform" ? json.fault : res.status >= 500 ? "platform" : "unknown"
    throw new ControlPlaneError({
      status: res.status,
      fault,
      code: json?.code ?? json?.errorCode ?? (typeof json?.error === "string" ? json.error : null),
      message: rawMessage,
    })
  }
  return json
}

export async function fetchControlPlaneHealth(): Promise<ControlPlaneConfig> {
  return controlPlaneFetch<ControlPlaneConfig>("/api/control/health", null)
}

/**
 * Pure fetch of the authenticated Clerk user's connected backend.
 * Deliberately does NOT write local config: callers (auth bridge) guard the
 * write with a monotonic epoch + userId check, so a slow pre-connect sync
 * can never overwrite a newer deploy/switch.
 */
export async function syncUserBackendFromControlPlane(
  clerkToken: string,
  opts?: { readonly clerkUserId?: string | null },
): Promise<BackendConnectionConfig | null> {
  const res = await controlPlaneFetch<{
    readonly connected: boolean
    readonly backend?: unknown
  }>("/api/control/backend", clerkToken)

  if (!res.connected || !res.backend) {
    return null
  }
  const normalized = normalizeBackendConfig(res.backend)
  if (!normalized) return null
  return normalized.clerkUserId || !opts?.clerkUserId ? normalized : { ...normalized, clerkUserId: opts.clerkUserId }
}

/** Launch the PKCE Cloudflare OAuth redirect flow (public client, zero secrets in browser). */
export async function startCloudflareOAuth(config?: {
  readonly clientId?: string
  readonly redirectUri?: string
}): Promise<void> {
  const health = config?.clientId ? null : await fetchControlPlaneHealth()
  const clientId = config?.clientId ?? health?.cfOAuthClientId ?? "0167bbe4f0276693ae891ad22026958a"
  const redirectUri =
    config?.redirectUri ??
    (typeof window !== "undefined" ? `${window.location.origin}/connect/callback` : health?.cfOAuthRedirectUri ?? "https://app.kiko.works/connect/callback")

  const { verifier, challenge } = await generatePkcePair()
  const state = base64Url(crypto.getRandomValues(new Uint8Array(16)))
  savePkceGrant(verifier, state)

  const authUrl = new URL(CF_OAUTH_AUTH_URL)
  authUrl.searchParams.set("response_type", "code")
  authUrl.searchParams.set("client_id", clientId)
  authUrl.searchParams.set("redirect_uri", redirectUri)
  authUrl.searchParams.set("scope", CF_OAUTH_SCOPES)
  authUrl.searchParams.set("state", state)
  authUrl.searchParams.set("code_challenge", challenge)
  authUrl.searchParams.set("code_challenge_method", "S256")

  window.location.assign(authUrl.toString())
}

type CloudflareExchangeResult = {
  readonly cfAccessToken: string
  readonly cfRefreshToken: string | null
  readonly expiresIn: number
  readonly accounts: readonly CloudflareAccountProbe[]
}

// Module-level deduplication so React StrictMode double-effects or remounts never
// submit the same single-use Cloudflare authorization code twice.
const inFlightCodeExchanges = new Map<string, Promise<CloudflareExchangeResult>>()

/** Complete the PKCE callback on `/connect/callback` and probe the user's Cloudflare accounts. */
export function exchangeCloudflareCallback(
  clerkToken: string,
  params: { readonly code: string; readonly state?: string | null },
): Promise<CloudflareExchangeResult> {
  const existing = inFlightCodeExchanges.get(params.code)
  if (existing) return existing

  const promise = (async () => {
    const { verifier: codeVerifier, state: expectedState } = consumePkceGrant()

    assertOAuthState(params.state, expectedState)
    if (!codeVerifier) {
      throw new Error("Missing PKCE verifier — please restart Cloudflare sign-in")
    }

    return controlPlaneFetch<CloudflareExchangeResult>("/api/control/cloudflare/exchange", clerkToken, {
      method: "POST",
      body: JSON.stringify({
        code: params.code,
        codeVerifier,
        redirectUri: typeof window !== "undefined" ? `${window.location.origin}/connect/callback` : undefined,
      }),
    })
  })()

  inFlightCodeExchanges.set(params.code, promise)
  void promise.then(
    () => {
      window.setTimeout(() => inFlightCodeExchanges.delete(params.code), 60_000)
    },
    () => {
      inFlightCodeExchanges.delete(params.code)
    },
  )
  return promise
}

/** Register a workers.dev subdomain for a brand-new Cloudflare account. */
export async function registerCloudflareSubdomain(
  clerkToken: string,
  input: { readonly cfAccessToken: string; readonly accountId: string; readonly subdomain?: string },
): Promise<string> {
  const res = await controlPlaneFetch<{ readonly subdomain: string }>(
    "/api/control/cloudflare/subdomain",
    clerkToken,
    { method: "POST", body: JSON.stringify(input) },
  )
  return res.subdomain
}

export type CloudflareConnectResult =
  | {
      readonly status: "deployed"
      readonly backend: BackendConnectionConfig
    }
  | {
      readonly status: "choose_account"
      readonly cfAccessToken: string
      readonly cfRefreshToken: string | null
      readonly accounts: readonly CloudflareAccountProbe[]
    }

const inFlightConnects = new Map<string, Promise<CloudflareConnectResult>>()

/**
 * Fast 1-round-trip PKCE exchange + immediate parallel deploy for `/connect/callback`.
 * Deduplicates StrictMode / remounts by `code` so the single-use code is never spent twice.
 */
export function connectCloudflareCallback(
  clerkToken: string,
  params: { readonly code: string; readonly state?: string | null; readonly clerkUserId?: string | null },
): Promise<CloudflareConnectResult> {
  const existing = inFlightConnects.get(params.code)
  if (existing) return existing

  const promise = (async () => {
    const { verifier: codeVerifier, state: expectedState } = consumePkceGrant()

    assertOAuthState(params.state, expectedState)
    if (!codeVerifier) {
      throw new Error("Missing PKCE verifier — please restart Cloudflare sign-in")
    }

    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    const res = await controlPlaneFetch<CloudflareConnectResult>("/api/control/cloudflare/connect", clerkToken, {
      method: "POST",
      body: JSON.stringify({
        code: params.code,
        codeVerifier,
        redirectUri: typeof window !== "undefined" ? `${window.location.origin}/connect/callback` : undefined,
        timezone,
      }),
    })
    if (res.status === "deployed") {
      const normalized = normalizeBackendConfig(res.backend)
      if (normalized) {
        const backend =
          normalized.clerkUserId || !params.clerkUserId ? normalized : { ...normalized, clerkUserId: params.clerkUserId }
        bumpBackendWriteEpoch()
        setBackendConfig(backend)
        return { ...res, backend }
      }
    }
    return res
  })()

  inFlightConnects.set(params.code, promise)
  void promise.then(
    () => {
      window.setTimeout(() => inFlightConnects.delete(params.code), 60_000)
    },
    () => {
      inFlightConnects.delete(params.code)
    },
  )
  return promise
}

/** Probe a user-pasted Cloudflare API token and return its accessible accounts. */
export async function probeCloudflareApiToken(
  clerkToken: string,
  cfApiToken: string,
): Promise<{ readonly accounts: readonly CloudflareAccountProbe[] }> {
  return controlPlaneFetch("/api/control/cloudflare/probe-token", clerkToken, {
    method: "POST",
    body: JSON.stringify({ cfApiToken }),
  })
}

/** Deploy (or 1-click upgrade) the headless Kiko Worker into the user's own Cloudflare account. */
export async function deployCloudflareBackend(
  clerkToken: string,
  input: {
    /** Optional for upgrades against an already-connected account; omitted (never "") when absent. */
    readonly cfAccessToken?: string | null
    readonly cfRefreshToken?: string | null
    readonly accountId: string
    readonly workerName?: string
    readonly subdomain?: string
    readonly preferR2?: boolean
    readonly clerkUserId?: string | null
  },
): Promise<BackendConnectionConfig> {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  const { cfAccessToken, clerkUserId, ...rest } = input
  const res = await controlPlaneFetch<{ readonly backend: unknown }>(
    "/api/control/cloudflare/deploy",
    clerkToken,
    {
      method: "POST",
      body: JSON.stringify({
        ...rest,
        ...(cfAccessToken?.trim() ? { cfAccessToken } : {}),
        ...(clerkUserId ? { clerkUserId } : {}),
        timezone,
      }),
    },
  )
  const normalized = normalizeBackendConfig(res.backend)
  if (!normalized) {
    throw new ControlPlaneError({
      status: 502,
      fault: "platform",
      code: "malformed_deploy_response",
      message: "Control plane returned a malformed deploy response",
    })
  }
  const backend = normalized.clerkUserId || !clerkUserId ? normalized : { ...normalized, clerkUserId }
  bumpBackendWriteEpoch()
  setBackendConfig(backend)
  return backend
}

export async function disconnectBackend(clerkToken: string): Promise<void> {
  await controlPlaneFetch("/api/control/backend", clerkToken, { method: "DELETE" })
  bumpBackendWriteEpoch()
  setBackendConfig(null)
}
