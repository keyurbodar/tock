
import { KIKO_API } from "@kiko/protocol"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Option from "effect/Option"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import { BackendConfig, type StoredBackend } from "~/backend/BackendConfig"
import { runtime } from "./runtime"

export type BackendConnectionConfig = StoredBackend

/** The signed-in user's stored backend, read from the BackendConfig service. */
export function getBackendConfig(): BackendConnectionConfig | null {
  return Option.getOrNull(runtime.runSync(Effect.flatMap(BackendConfig, (config) => SubscriptionRef.get(config.current))))
}

/** Calls `listener` when the backend endpoint, key or owner changes. */
export function subscribeBackendConfig(listener: () => void): () => void {
  const fiber = runtime.runFork(
    Effect.flatMap(BackendConfig, (config) =>
      config.connectionChanges.pipe(Stream.drop(1), Stream.runForEach(() => Effect.sync(listener))),
    ),
  )
  return () => void runtime.runFork(Fiber.interrupt(fiber))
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

/** Download a file from the active backend, attaching Bearer auth via Blob when cross-origin. */
export async function downloadBackendFile(path: string, filename: string): Promise<void> {
  if (typeof document === "undefined") return
  const triggerAnchor = (href: string) => {
    const anchor = document.createElement("a")
    anchor.href = href
    anchor.download = filename
    anchor.rel = "noopener"
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
  }
  if (!isCrossOriginBackend()) {
    triggerAnchor(resolveBackendUrl(path))
    return
  }
  const res = await backendFetch(path)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blob = await res.blob()
  const objectUrl = URL.createObjectURL(blob)
  try {
    triggerAnchor(objectUrl)
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000)
  }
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
