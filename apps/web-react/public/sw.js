/* Self-unregistering cleanup service worker:
 * Cloudflare Edge CDN already caches content-hashed /assets/* globally with immutable headers.
 * This kill-switch clears any legacy kiko-* / tock-* SW caches and unregisters itself so no
 * user can ever get stuck in a stale Service Worker navigation loop. */
self.addEventListener("install", () => {
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.map((name) => caches.delete(name))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: "window" }))
      .then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: "kiko:sw-cleared" })
        }
      }),
  )
})
