import { app } from "../state/app"
import { layerOpen } from "./layers"

/** How long nobody has typed or pointed before a waiting update may reload a visible tab. */
const QUIET_MS = 30_000
const CHECK_MS = 5_000

let lastInput = Date.now()
let waiting = false

const busy = () =>
  Boolean(document.querySelector(".ProseMirror")?.textContent?.trim()) ||
  layerOpen('[role="dialog"], [role="menu"], [role="listbox"], [data-rename]') ||
  Object.values(app.threads).some((thread) => (thread?.pending.length ?? 0) > 0 || thread?.live?.run !== undefined)

/**
 * A new build is live (the service worker took over, or a lazy chunk of the old build is gone). Reload, but only
 * when it can't cost anything: nothing typed, no send in flight, no run streaming, no menu or dialog open, and the
 * tab either hidden or untouched for QUIET_MS.
 */
export function reloadWhenIdle() {
  if (waiting) return
  waiting = true
  document.documentElement.dataset.updateWaiting = ""
  const attempt = () => {
    if (busy()) return
    if (document.hidden || Date.now() - lastInput >= QUIET_MS) location.reload()
  }
  for (const type of ["pointerdown", "keydown", "wheel"]) addEventListener(type, () => (lastInput = Date.now()), { capture: true, passive: true })
  document.addEventListener("visibilitychange", attempt)
  setInterval(attempt, CHECK_MS)
  attempt()
}

const SHELL_CACHE = "tock-shell-v8"
const ASSETS_CACHE = "tock-assets-v8"
const VISUALS_CACHE = "tock-visuals-v8"

/**
 * This page is running a build whose files are gone (a deploy replaced them). The reload has to land on the new build,
 * so the cached shell that names the old chunks goes first: the worker answers the next navigation from the network
 * instead, which is the only way to stop a reload from returning to the same missing chunk.
 */
async function reloadIntoNewBuild() {
  if (typeof caches !== "undefined") {
    const names = await caches.keys().catch(() => [SHELL_CACHE, ASSETS_CACHE, VISUALS_CACHE])
    const stale = new Set([
      SHELL_CACHE,
      ASSETS_CACHE,
      ...names.filter((name) => name.startsWith("tock-shell-") || name.startsWith("tock-assets-")),
    ])
    await Promise.all([...stale].map((name) => caches.delete(name).catch(() => false)))
  }
  reloadWhenIdle()
}

/** Register the app-shell worker, look for a new build whenever the tab comes back, and reload into it when idle. */
export function installServiceWorker() {
  if (!("serviceWorker" in navigator)) return
  const hadController = Boolean(navigator.serviceWorker.controller)
  navigator.serviceWorker.addEventListener("controllerchange", () => hadController && reloadWhenIdle())
  navigator.serviceWorker.addEventListener("message", (event: MessageEvent<{ type?: string }>) => {
    if (event.data?.type === "tock:shell-updated") reloadWhenIdle()
  })
  addEventListener("vite:preloadError", (event) => (event.preventDefault(), void reloadIntoNewBuild()))
  // The app is bootstrap.ts's dynamic import, so this can run after `load` has already fired; a listener registered then
  // never runs, and the shell would never install from the second visit on.
  const register = () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void registration.update().catch(() => undefined)))
      .catch(() => undefined)
  }
  if (document.readyState === "complete") register()
  else addEventListener("load", register, { once: true })
}
