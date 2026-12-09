import { type ComponentType, type LazyExoticComponent, lazy } from "react"

const CHUNK_RELOAD_KEY = "kiko:chunk-reload-ts"
const CHUNK_RELOAD_WINDOW_MS = 20_000

const CHUNK_ERROR_PATTERNS = [
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
  /Loading chunk [\d\w-]+ failed/i,
  /ChunkLoadError/i,
]

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false
  const msg =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === "string"
        ? error
        : typeof (error as { message?: unknown }).message === "string"
          ? String((error as { message: unknown }).message)
          : ""
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(msg))
}

export function canAutoReloadForChunk(): boolean {
  if (typeof window === "undefined") return false
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RELOAD_KEY)
    const last = raw ? Number(raw) : 0
    return !Number.isFinite(last) || Date.now() - last > CHUNK_RELOAD_WINDOW_MS
  } catch {
    return false
  }
}

export function triggerGuardedChunkReload(): boolean {
  if (!canAutoReloadForChunk()) return false
  try {
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  } catch {
    // ignore storage failures
  }
  window.location.reload()
  return true
}

export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory()
    } catch (err) {
      if (isChunkLoadError(err) && triggerGuardedChunkReload()) {
        return await new Promise<{ default: T }>(() => {})
      }
      throw err
    }
  })
}

let globalRecoveryInstalled = false

export function installGlobalChunkRecovery(onShellUpdated?: () => void): void {
  if (typeof window === "undefined" || globalRecoveryInstalled) return
  globalRecoveryInstalled = true

  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault()
    triggerGuardedChunkReload()
  })

  window.addEventListener("unhandledrejection", (event) => {
    if (isChunkLoadError(event.reason)) {
      event.preventDefault()
      triggerGuardedChunkReload()
    }
  })

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      const data = event.data as { type?: string } | null
      if (data?.type === "kiko:shell-updated" || data?.type === "tock:shell-updated") {
        onShellUpdated?.()
      }
    })
  }
}
