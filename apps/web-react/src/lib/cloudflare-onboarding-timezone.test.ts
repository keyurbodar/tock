import { isTimeZone } from "@kiko/protocol"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startConnectJob } from "./cloudflare-onboarding"

const memoryStorage = (): Storage => {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => void map.set(k, String(v)),
  }
}

describe("the timezone a new backend starts in", () => {
  const original = { window: globalThis.window, fetch: globalThis.fetch, tz: process.env.TZ }

  beforeEach(() => {
    const session = memoryStorage()
    const local = memoryStorage()
    Object.defineProperty(globalThis, "sessionStorage", { value: session, configurable: true })
    Object.defineProperty(globalThis, "localStorage", { value: local, configurable: true })
    Object.defineProperty(globalThis, "window", {
      value: { location: { origin: "https://app.kiko.works" }, localStorage: local, sessionStorage: session, setTimeout: globalThis.setTimeout.bind(globalThis) },
      configurable: true,
    })
  })

  afterEach(() => {
    Object.defineProperty(globalThis, "window", { value: original.window, configurable: true })
    globalThis.fetch = original.fetch
    process.env.TZ = original.tz
  })

  const sentTimezone = async (hostZone: string, code: string): Promise<unknown> => {
    process.env.TZ = hostZone
    let sent: unknown
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sent = (JSON.parse(String(init.body)) as { timezone?: unknown }).timezone
      return Response.json({ ok: true, jobId: "job-tz" }, { status: 202 })
    }) as unknown as typeof fetch
    sessionStorage.setItem("kiko.cf.pkce.verifier", "verifier")
    sessionStorage.setItem("kiko.cf.pkce.state", "state")
    await startConnectJob("clerk-jwt", { code, state: "state" })
    return sent
  }

  it("is the browser's own zone, which the control plane's check accepts", async () => {
    for (const [i, zone] of ["Europe/Paris", "America/Ciudad_Juarez", "Pacific/Chatham"].entries()) {
      const sent = await sentTimezone(zone, `code-zone-${i}`)
      expect(sent).toBe(zone)
      expect(isTimeZone(String(sent))).toBe(true)
    }
  })

  it("is UTC when the browser cannot name its zone, so connecting never fails on the timezone", async () => {
    process.env.TZ = ""
    expect(isTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(false)
    expect(await sentTimezone("", "code-unknown-zone")).toBe("UTC")
  })
})
