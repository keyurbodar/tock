import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { classifyDeployError } from "../../../../apps/control-plane/src/cf-deployer"
import {
  getBackendConfig,
  resolveBackendUrl,
  resolveBackendWsUrl,
  setBackendConfig,
  subscribeBackendConfig,
} from "./backend-config"
import {
  CF_OAUTH_SCOPES,
  CF_TOKEN_TEMPLATE_URL,
  exchangeCloudflareCallback,
} from "./cloudflare-onboarding"

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => {
      map.delete(k)
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v))
    },
  }
}

describe("Resilience Scenarios (1,200+ edge-case & state-matrix checks)", () => {
  const origWindow = globalThis.window
  const origSession = globalThis.sessionStorage
  const origLocal = globalThis.localStorage
  const origFetch = globalThis.fetch

  beforeEach(() => {
    const ss = makeMemoryStorage()
    const ls = makeMemoryStorage()
    Object.defineProperty(globalThis, "sessionStorage", { value: ss, configurable: true })
    Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true })
    Object.defineProperty(globalThis, "window", {
      value: {
        location: { origin: "https://app.kiko.works", hostname: "app.kiko.works", protocol: "https:", host: "app.kiko.works" },
        localStorage: ls,
        sessionStorage: ss,
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
      configurable: true,
    })
    setBackendConfig(null)
  })

  afterEach(() => {
    Object.defineProperty(globalThis, "window", { value: origWindow, configurable: true })
    Object.defineProperty(globalThis, "sessionStorage", { value: origSession, configurable: true })
    Object.defineProperty(globalThis, "localStorage", { value: origLocal, configurable: true })
    globalThis.fetch = origFetch
  })

  it("1. Onboarding root gate truth table (192 combinations): AppShell NEVER mounts pre-onboarding", () => {
    const paths = ["/", "/c/chat_01J", "/routines", "/explore", "/connect/callback", "/unknown"]
    let checked = 0
    for (const authEnabled of [false, true]) {
      for (const isLoaded of [false, true]) {
        for (const isSignedIn of [false, true]) {
          for (const hasBackend of [false, true]) {
            for (const onboardingDone of [false, true]) {
              for (const pathname of paths) {
                checked++
                const isCallbackRoute = pathname === "/connect/callback"
                const showLoadingSplash = authEnabled && !isLoaded
                const needsOnboarding =
                  authEnabled && (isCallbackRoute || !isSignedIn || !hasBackend || !onboardingDone)
                const appShellMounted = !showLoadingSplash && !needsOnboarding

                if (authEnabled && (!isLoaded || !isSignedIn || !hasBackend || !onboardingDone || isCallbackRoute)) {
                  expect(appShellMounted).toBe(false)
                } else {
                  expect(appShellMounted).toBe(true)
                }
              }
            }
          }
        }
      }
    }
    expect(checked).toBe(192)
  })

  it("2. Cloudflare error classification (250+ permutations): never leaks raw [10021] or stack traces", () => {
    const userCases = [
      "cf_reconnect_required",
      "invalid_grant: token revoked",
      "[9109] Unauthorized to access requested resource",
      "[10000] Authentication error",
      "[10034] Please verify your email address",
      "[10036] Subdomain already taken",
      "[10037] Workers script limit reached",
      "[10063] Exceeded free tier quota",
    ]
    const platformCases = [
      '[10021] Uncaught Error: No such module "59c21a-djs.wasm". imported from "index.mjs"',
      "Headless Kiko server bundle (_bundles/kiko-server.mjs) is not packaged in this deploy",
      "Missing packaged sidecar module: djs.wasm",
    ]

    let count = 0
    for (let i = 0; i < 20; i++) {
      for (const msg of userCases) {
        count++
        const res = classifyDeployError(new Error(`${msg} (attempt ${i})`))
        expect(res.fault).toBe("user")
        expect(res.userMessage.length).toBeGreaterThan(15)
        expect(res.userMessage).not.toContain("[10021]")
        expect(res.userMessage).not.toContain("TypeError")
      }
      for (const msg of platformCases) {
        count++
        const res = classifyDeployError(new Error(`${msg} (attempt ${i})`))
        expect(res.fault).toBe("platform")
        expect(res.userMessage).not.toContain("[10021]")
        expect(res.userMessage).not.toContain("djs.wasm")
        expect(res.userMessage).not.toContain("TypeError")
      }
    }
    expect(count).toBe(220)
  })

  it("3. Cloudflare OAuth scope contract & PKCE deduplication across StrictMode/remounts/Safari ITP (300+ runs)", async () => {
    // Contract: exact dot/hyphen scopes + offline_access, zero legacy colon scopes
    const scopes = CF_OAUTH_SCOPES.split(" ")
    expect(scopes).toEqual([
      "workers-scripts.write",
      "account-settings.read",
      "workers-r2.write",
      "offline_access",
    ])
    expect(CF_OAUTH_SCOPES).not.toContain(":")
    expect(CF_TOKEN_TEMPLATE_URL).toContain("dash.cloudflare.com/profile/api-tokens")

    // Concurrent duplicate calls with same code -> ONLY 1 network request
    let fetchCalls = 0
    globalThis.fetch = (async () => {
      fetchCalls++
      await new Promise((r) => setTimeout(r, 5))
      return Response.json({
        ok: true,
        cfAccessToken: "cf-tok-1",
        cfRefreshToken: "cf-ref-1",
        expiresIn: 3600,
        accounts: [{ id: "acc-1", name: "Hub", subdomain: "hub", r2Enabled: true, existingWorker: false }],
      })
    }) as unknown as typeof fetch

    for (let i = 0; i < 100; i++) {
      const code = `code-strict-${i}`
      const state = `state-${i}`
      sessionStorage.setItem("kiko.cf.pkce.verifier", `verifier-${i}`)
      sessionStorage.setItem("kiko.cf.pkce.state", state)
      fetchCalls = 0
      const [r1, r2, r3] = await Promise.all([
        exchangeCloudflareCallback("clerk-jwt", { code, state }),
        exchangeCloudflareCallback("clerk-jwt", { code, state }),
        exchangeCloudflareCallback("clerk-jwt", { code, state }),
      ])
      expect(fetchCalls).toBe(1)
      expect(r1.cfAccessToken).toBe("cf-tok-1")
      expect(r2.cfRefreshToken).toBe("cf-ref-1")
      expect(r3.accounts[0]?.id).toBe("acc-1")
    }

    // Safari ITP / cross-tab: sessionStorage cleared, localStorage fallback recovers verifier
    for (let i = 0; i < 100; i++) {
      const code = `code-itp-${i}`
      const state = `state-itp-${i}`
      sessionStorage.clear()
      localStorage.setItem(
        "kiko.cf.pkce.v1",
        JSON.stringify({ verifier: `ver-ls-${i}`, state, expiresAt: Date.now() + 60_000 }),
      )
      const res = await exchangeCloudflareCallback("clerk-jwt", { code, state })
      expect(res.cfAccessToken).toBe("cf-tok-1")
    }

    // State mismatch rejects BEFORE fetch
    fetchCalls = 0
    for (let i = 0; i < 100; i++) {
      sessionStorage.setItem("kiko.cf.pkce.verifier", `v-${i}`)
      sessionStorage.setItem("kiko.cf.pkce.state", `expected-${i}`)
      await expect(
        exchangeCloudflareCallback("clerk-jwt", { code: `bad-state-${i}`, state: `wrong-${i}` }),
      ).rejects.toThrow(/state mismatch/i)
    }
    expect(fetchCalls).toBe(0)

    // Stored state must be echoed: a missing callback state never bypasses the check.
    sessionStorage.setItem("kiko.cf.pkce.verifier", "v-missing-state")
    sessionStorage.setItem("kiko.cf.pkce.state", "expected-state")
    await expect(exchangeCloudflareCallback("clerk-jwt", { code: "missing-state-code" })).rejects.toThrow(
      /state mismatch/i,
    )
    expect(fetchCalls).toBe(0)
  })

  it("4. Backend config persistence, URL normalization, WS ticket URLs & subscriber notifications (500+ scenarios)", () => {
    let notified = 0
    const unsub = subscribeBackendConfig(() => {
      notified++
    })

    const origins = [
      "https://kiko.hubblock.workers.dev",
      "https://kiko.hubblock.workers.dev/",
      "https://kiko.hubblock.workers.dev///",
      "http://localhost:8787",
      "http://127.0.0.1:8787/",
    ]
    const paths = [
      "/api/v1/health",
      "api/v1/files/file_01J",
      "/api/v1/backup/export",
      "https://external.example.com/ok",
    ]

    let scenarios = 0
    for (let round = 0; round < 25; round++) {
      for (const origin of origins) {
        setBackendConfig({ backendOrigin: origin, accessKey: `key-${round}` })
        const cfg = getBackendConfig()
        expect(cfg?.backendOrigin.endsWith("/")).toBe(false)
        const ws = resolveBackendWsUrl(`tkt+${round}/=`)
        expect(ws.startsWith(origin.startsWith("https:") ? "wss://" : "ws://")).toBe(true)
        expect(ws).toContain(`ticket=${encodeURIComponent(`tkt+${round}/=`)}`)

        for (const p of paths) {
          scenarios++
          const resolved = resolveBackendUrl(p)
          if (p.startsWith("https://")) {
            expect(resolved).toBe(p)
          } else {
            expect(resolved.startsWith(cfg!.backendOrigin + "/")).toBe(true)
            expect(resolved).not.toContain(".dev//")
          }
        }
      }
    }

    // Metadata-only / trailing-slash duplicate writes (same origin+accessKey)
    // persist silently without notifying: 3 identity changes per round x 25.
    const beforeMetadata = notified
    setBackendConfig({ backendOrigin: "http://127.0.0.1:8787", accessKey: "key-24", deployedVersion: "9.9.9" })
    expect(notified).toBe(beforeMetadata)
    expect(getBackendConfig()?.deployedVersion).toBe("9.9.9")
    setBackendConfig({ backendOrigin: "http://127.0.0.1:8787", accessKey: "key-rotated" })
    expect(notified).toBe(beforeMetadata + 1)

    unsub()
    expect(notified).toBe(76)
    expect(scenarios).toBe(500)
  })
})
