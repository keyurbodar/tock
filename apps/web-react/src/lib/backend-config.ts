import { KIKO_API } from "@kiko/protocol"

export interface BackendCapabilities {
  readonly r2: boolean
  readonly maxFileBytes: number
  readonly email: boolean
  readonly headless: boolean
}

export interface BackendConnectionConfig {
  readonly backendOrigin: string
  readonly accessKey: string | null
  readonly cfAccountId?: string | null
  readonly workerName?: string | null
  readonly r2Enabled?: boolean
  readonly maxFileBytes?: number
  readonly deployedVersion?: string | null
  readonly latestVersion?: string | null
  readonly updateAvailable?: boolean
}

const STORAGE_KEY = "kiko.backend.config.v1"

const listeners = new Set<() => void>()
let cachedConfig: BackendConnectionConfig | null | undefined

function readStoredConfig(): BackendConnectionConfig | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<BackendConnectionConfig> | null
    if (!parsed || typeof parsed.backendOrigin !== "string" || !parsed.backendOrigin.trim()) return null
    return {
      backendOrigin: parsed.backendOrigin.replace(/\/+$/, ""),
      accessKey: typeof parsed.accessKey === "string" && parsed.accessKey.trim() ? parsed.accessKey.trim() : null,
      cfAccountId: parsed.cfAccountId ?? null,
      workerName: parsed.workerName ?? null,
      r2Enabled: Boolean(parsed.r2Enabled),
      maxFileBytes: typeof parsed.maxFileBytes === "number" ? parsed.maxFileBytes : 4 * 1024 * 1024,
      deployedVersion: parsed.deployedVersion ?? null,
      latestVersion: parsed.latestVersion ?? null,
      updateAvailable: Boolean(parsed.updateAvailable),
    }
  } catch {
    return null
  }
}

export function getBackendConfig(): BackendConnectionConfig | null {
  if (cachedConfig === undefined) {
    cachedConfig = readStoredConfig()
  }
  return cachedConfig
}

export function setBackendConfig(config: BackendConnectionConfig | null): void {
  cachedConfig = config
    ? { ...config, backendOrigin: config.backendOrigin.replace(/\/+$/, "") }
    : null
  if (typeof window !== "undefined") {
    try {
      if (cachedConfig) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cachedConfig))
      } else {
        window.localStorage.removeItem(STORAGE_KEY)
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  for (const listener of listeners) listener()
}

export function subscribeBackendConfig(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether the app is talking to a cross-origin user backend (e.g. app.kiko.works -> user.workers.dev). */
export function isCrossOriginBackend(): boolean {
  const cfg = getBackendConfig()
  if (!cfg || typeof window === "undefined") return false
  return cfg.backendOrigin !== window.location.origin
}

/** Resolve any backend API path (`/api/v1/...`, `/ws`, `/p/...`) against the user's backend origin. */
export function resolveBackendUrl(path: string): string {
  if (/^https?:\/\//i.test(path) || /^wss?:\/\//i.test(path)) return path
  const cfg = getBackendConfig()
  if (cfg) {
    return `${cfg.backendOrigin}${path.startsWith("/") ? path : `/${path}`}`
  }
  return path
}

/** Resolve the WebSocket URL for the user's backend, optionally appending a short-lived ticket. */
export function resolveBackendWsUrl(ticket?: string | null): string {
  const cfg = getBackendConfig()
  let base: string
  if (cfg) {
    base = cfg.backendOrigin.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:")
  } else if (typeof location !== "undefined") {
    const scheme = location.protocol === "https:" ? "wss" : "ws"
    base = `${scheme}://${location.host}`
  } else {
    base = "ws://localhost"
  }
  const wsPath = `${base}${KIKO_API.ws()}`
  return ticket ? `${wsPath}?ticket=${encodeURIComponent(ticket)}` : wsPath
}

/** Fetch wrapper that automatically targets the user's backend origin and attaches Bearer auth cross-origin. */
export function backendFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const url = resolveBackendUrl(path)
  const cfg = getBackendConfig()
  const headers = new Headers(init.headers)
  if (cfg?.accessKey && !headers.has("authorization")) {
    headers.set("authorization", `Bearer ${cfg.accessKey}`)
  }
  return fetch(url, {
    ...init,
    headers,
    credentials: isCrossOriginBackend() ? "omit" : "same-origin",
  })
}

/** Fetch a short-lived signed WS ticket when connecting cross-origin to a user's Cloudflare Worker. */
export async function fetchCrossOriginWsTicket(): Promise<string | null> {
  if (!isCrossOriginBackend()) return null
  const cfg = getBackendConfig()
  if (!cfg?.accessKey) return null
  const res = await backendFetch(KIKO_API.wsTicket(), {
    method: "POST",
    signal: AbortSignal.timeout(5_000),
  })
  if (!res.ok) return null
  const json = (await res.json().catch(() => null)) as { ticket?: string | null } | null
  return typeof json?.ticket === "string" && json.ticket ? json.ticket : null
}
