// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { BACKEND_CONFIG_KEY, type StoredBackend } from "~/backend/BackendConfig"

const stored = (apiRoute?: "direct" | "gateway"): StoredBackend => ({
  backendOrigin: "https://yuki.user.workers.dev",
  ...(apiRoute ? { apiRoute } : {}),
  accessKey: "key-1",
  clerkUserId: "user_1",
  cfAccountId: null,
  cfSubdomain: null,
  workerName: null,
  r2Enabled: false,
  maxFileBytes: 1,
  deployedVersion: null,
  latestVersion: null,
  updateAvailable: false,
})

/** The app's backend helpers as a fresh page boots them with `config` saved. */
const bootWith = async (config: StoredBackend) => {
  vi.resetModules()
  // The booted runtime starts dialing its backend; nothing here should reach a network.
  vi.stubGlobal("fetch", () => new Promise<never>(() => {}))
  localStorage.setItem(BACKEND_CONFIG_KEY, JSON.stringify(config))
  const lib = await import("./backend-config")
  return [lib.resolveBackendUrl("/api/files/f1"), lib.backendAccessKey(), lib.isCrossOriginBackend()]
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

it("reaches the backend at its own origin with the key, or through this page's gateway without it", async () => {
  expect(await bootWith(stored())).toEqual(["https://yuki.user.workers.dev/api/files/f1", "key-1", true])
  expect(await bootWith(stored("direct"))).toEqual(["https://yuki.user.workers.dev/api/files/f1", "key-1", true])
  expect(await bootWith(stored("gateway"))).toEqual(["/api/files/f1", null, false])
})
