/* Self-unregistering cleanup service worker:
 * Clears all legacy kiko-* / tock-* SW caches, unregisters itself, and navigates
 * any stuck window client back to a clean network load. */
self.addEventListener("install", () => {
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        await self.clients.claim()
      } catch {
        // ignore
      }
      const names = await caches.keys()
      await Promise.all(names.map((name) => caches.delete(name)))
      const clients = await self.clients.matchAll({ type: "window" })
      await self.registration.unregister()
      for (const client of clients) {
        try {
          await client.navigate(client.url)
        } catch {
          // ignore
        }
      }
    })(),
  )
})
