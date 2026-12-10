/* Kiko React v36 Service Worker:
 * - Bumps cache version (v36: kiko-shell-v36, kiko-assets-v36, kiko-visuals-v36) so activate() immediately deletes stale v35 caches, including legacy tock-* caches.
 * - Navigations use Network-First (falling back to cached shell offline), so every new deploy
 *   appears on the very first page load instead of serving a stale shell.
 * - Hashed /assets/* and immutable /api/visuals/* remain Cache-First, but /assets/* responses
 *   with a text/html content-type are never cached (SPA fallback HTML would poison the asset
 *   cache during deploy skew). */
const SHELL = "kiko-shell-v43"
const ASSETS = "kiko-assets-v43"
const VISUALS = "kiko-visuals-v43"
const KEEP_DAYS = 7
const MAX_VISUALS = 200
const live = /^\/(api|ws|mcp|oauth|\.well-known)(\/|$)/

const referenced = (html) => [...html.matchAll(/(?:src|href|content)="(\/assets\/[^"]+)"/g)].map((match) => match[1])

async function keepShell(response) {
  const html = await response.clone().text()
  await (await caches.open(SHELL)).put("/", response)
  const urls = [...new Set(referenced(html))]
  const assets = await caches.open(ASSETS)
  await Promise.all(urls.map(async (url) => (await assets.match(url)) || assets.add(url).catch(() => undefined)))
  const stale = Date.now() - KEEP_DAYS * 86400000
  for (const request of await assets.keys()) {
    const path = new URL(request.url).pathname
    if (urls.includes(path)) continue
    const cached = await assets.match(request)
    const at = Date.parse(cached?.headers.get("date") ?? "")
    if (!(at > stale)) await assets.delete(request)
  }
  return html
}

async function pruneVisuals(cache) {
  const keys = await cache.keys()
  if (keys.length <= MAX_VISUALS) return
  for (const key of keys.slice(0, keys.length - MAX_VISUALS)) {
    await cache.delete(key)
  }
}

async function notifyShellUpdated() {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
  for (const client of clients) {
    client.postMessage({ type: "kiko:shell-updated" })
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    fetch("/", { cache: "no-cache" })
      .then((response) => (response.ok ? keepShell(response) : undefined))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter(
              (name) =>
                (name.startsWith("kiko-") || name.startsWith("tock-")) &&
                name !== SHELL &&
                name !== ASSETS &&
                name !== VISUALS,
            )
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim())
      .then(() => notifyShellUpdated()),
  )
})

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== location.origin) return

  if (url.pathname.startsWith("/api/visuals/")) {
    event.respondWith(
      caches.match(request, { cacheName: VISUALS }).then(
        (cached) =>
          cached ??
          fetch(request, { credentials: "same-origin" }).then((response) => {
            if (response.ok) {
              event.waitUntil(
                caches.open(VISUALS).then(async (cache) => {
                  await cache.put(request, response.clone())
                  await pruneVisuals(cache)
                }),
              )
            }
            return response
          }),
      ),
    )
    return
  }

  if (live.test(url.pathname)) return

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request.url, { cache: "no-cache", credentials: "same-origin" })
          if (response.ok && (response.headers.get("content-type") ?? "").includes("text/html")) {
            event.waitUntil(keepShell(response.clone()))
            return response
          }
          const cached = await caches.match("/", { cacheName: SHELL })
          return cached ?? response
        } catch {
          const cached = await caches.match("/", { cacheName: SHELL })
          return cached ?? Response.error()
        }
      })(),
    )
    return
  }

  if (url.pathname.startsWith("/assets/") || url.pathname.endsWith(".wasm")) {
    event.respondWith(
      caches.match(request, { cacheName: ASSETS }).then(
        (cached) =>
          cached ??
          fetch(request, { credentials: "same-origin" }).then((response) => {
            if (response.ok && !(response.headers.get("content-type") ?? "").includes("text/html")) {
              event.waitUntil(caches.open(ASSETS).then((cache) => cache.put(request, response.clone())))
            }
            return response
          }),
      ),
    )
  }
})
