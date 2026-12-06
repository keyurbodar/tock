/** On fixtures, the few REST reads the app makes answer from fixtures/data.ts instead of a server. */
import { fixtureThreads } from "./data"

const routes: Record<string, () => unknown> = {
  "/api/sessions": () => ({ threads: fixtureThreads, olderSettled: null }),
  "/api/skills": () => ({ skills: [] }),
  "/api/status": () => ({}),
}

export function installFixtureFetch() {
  const real = window.fetch.bind(window)
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url
    const path = new URL(url, location.origin).pathname
    const route = routes[path]
    return route ? Promise.resolve(new Response(JSON.stringify(route()), { headers: { "content-type": "application/json" } })) : real(input, init)
  }) as typeof fetch
}
