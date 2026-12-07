/* App shell for instant offline/repeat reloads:
 * - Navigations use Stale-While-Revalidate (<2 ms cached HTML shell) and revalidate in the background; when a new deploy
 *   changes the shell HTML, clients receive `{ type: "tock:shell-updated" }` to reload when idle.
 * - Hashed `/assets/*` (including `.wasm` and split SVG sprites), same-origin `.wasm` binaries, and immutable `/api/visuals/*`
 *   artifacts are served Cache-First with bounded retention.
 * - Live `/api` (except `/api/visuals/`), `/ws`, `/mcp`, `/oauth`, and `/.well-known` never touch a cache. */
const SHELL = "tock-shell-v8"
const ASSETS = "tock-assets-v8"
const VISUALS = "tock-visuals-v8"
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
    client.postMessage({ type: "tock:shell-updated" })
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
            .filter((name) => name.startsWith("tock-") && name !== SHELL && name !== ASSETS && name !== VISUALS)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== location.origin) return

  // Immutable rendered visuals under /api/visuals/* are safe to cache-first.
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
        const cached = await caches.match("/", { cacheName: SHELL })
        const network = (async () => {
          const response = await fetch(request.url, { cache: "no-cache", credentials: "same-origin" })
          if (response.ok && (response.headers.get("content-type") ?? "").includes("text/html")) {
            await keepShell(response.clone())
            return response
          }
          return cached ?? response
        })()
        if (!cached) {
          try {
            return await network
          } catch {
            return Response.error()
          }
        }
        try {
          const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 2500))
          const fresh = await Promise.race([network.catch(() => null), timeout])
          if (fresh) return fresh
          event.waitUntil(
            network
              .then(async (res) => {
                const prevHtml = await cached.clone().text().catch(() => null)
                const nextHtml = await res.clone().text().catch(() => null)
                if (prevHtml !== null && nextHtml !== null && prevHtml !== nextHtml) {
                  await notifyShellUpdated()
                }
              })
              .catch(() => undefined),
          )
          return cached
        } catch {
          return cached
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
          fetch(request).then((response) => {
            if (response.ok) event.waitUntil(caches.open(ASSETS).then((cache) => cache.put(request, response.clone())))
            return response
          }),
      ),
    )
    return
  }

  if (url.pathname.startsWith("/vendor/")) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request, { cacheName: SHELL })
        const network = fetch(request)
          .then((response) => {
            if (response.ok) event.waitUntil(caches.open(SHELL).then((cache) => cache.put(request, response.clone())))
            return response
          })
          .catch(() => cached ?? Response.error())
        if (cached) {
          event.waitUntil(network)
          return cached
        }
        return network
      })(),
    )
    return
  }

  if (url.pathname.startsWith("/brand/")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) event.waitUntil(caches.open(SHELL).then((cache) => cache.put(request, response.clone())))
          return response
        })
        .catch(async () => (await caches.match(request, { cacheName: SHELL })) ?? Response.error()),
    )
  }
})
