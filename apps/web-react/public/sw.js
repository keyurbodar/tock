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
      let windowClients = []
      try {
        const names = await caches.keys()
        await Promise.allSettled(
          names
            .filter((name) => /^(kiko|tock)-/.test(name))
            .map((name) => caches.delete(name)),
        )
        windowClients = await self.clients.matchAll({ type: "window" })
      } catch {
        // ignore — finally still unregisters and navigates
      } finally {
        try {
          await self.registration.unregister()
        } catch {
          // ignore
        }
        for (const client of windowClients) {
          try {
            await client.navigate(client.url)
          } catch {
            // ignore
          }
        }
      }
    })(),
  )
})
