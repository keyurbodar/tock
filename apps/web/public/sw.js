/* App shell for offline reloads: the HTML shell, hashed /assets/*, and versioned /vendor/* bundles. /api, /ws and /mcp
 * never touch a cache. Navigations fetch the shell network-first (updating the cached shell and its hashed assets in
 * the background) and fall back to the cached shell when offline or on a non-HTML/5xx response. Hashed assets are
 * immutable so they are served cache-first, and old builds' files age out after KEEP_DAYS. */
const SHELL = "tock-shell-v6"
const ASSETS = "tock-assets-v6"
const KEEP_DAYS = 7
const live = /^\/(api|ws|mcp|oauth|\.well-known)(\/|$)/

const referenced = (html) => [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1])

async function keepShell(response) {
  const html = await response.clone().text()
  await (await caches.open(SHELL)).put("/", response)
  const urls = referenced(html)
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
      .then((names) => Promise.all(names.filter((name) => name.startsWith("tock-") && name !== SHELL && name !== ASSETS).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== location.origin || live.test(url.pathname)) return
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request.url, { cache: "no-cache", credentials: "same-origin" })
          if (response.ok && (response.headers.get("content-type") ?? "").includes("text/html")) {
            event.waitUntil(keepShell(response.clone()))
            return response
          }
          return (await caches.match("/", { cacheName: SHELL })) ?? response
        } catch {
          return (await caches.match("/", { cacheName: SHELL })) ?? Response.error()
        }
      })(),
    )
    return
  }
  if (url.pathname.startsWith("/assets/")) {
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
