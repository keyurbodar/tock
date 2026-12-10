#!/usr/bin/env bun
/**
 * End-to-end Cloudflare canary deploy verifier.
 * Proves the EXACT packaged `_bundles/` artifacts can:
 *   1. Fresh-deploy to a disposable Worker (`kiko-canary`) with SQLite DO + all WASM/sidecar modules
 *   2. Pass `/api/v1/health` with CORS for `https://app.kiko.works` and `schemaVersion: 1`
 *   3. Issue a signed `/api/v1/ws-ticket` using the seeded `KIKO_ACCESS_KEY`
 *   4. Upgrade in-place without rotating `KIKO_ACCESS_KEY` / `VAULT_MASTER_KEY`
 * Always deletes `kiko-canary` on exit so the account stays clean.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { deployUserKikoWorker, type PackagedWorkerModule } from "../apps/control-plane/src/cf-deployer.ts"

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim()
if (!accountId || !apiToken) {
  console.error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required for canary deploy verification.")
  process.exit(1)
}

const WORKER_NAME = "kiko-canary"
const root = resolve(import.meta.dir, "..")
const bundlesDir = resolve(root, "apps/web-react/dist/_bundles")

const manifest = JSON.parse(readFileSync(resolve(bundlesDir, "manifest.json"), "utf8")) as {
  compatibilityDate: string
  compatibilityFlags: string[]
  modules: Array<{ name: string; contentType: string }>
}

const serverBundle = new Uint8Array(readFileSync(resolve(bundlesDir, "kiko-server.mjs")))
const modules: PackagedWorkerModule[] = manifest.modules.map((m) => ({
  name: m.name,
  contentType: m.contentType,
  bytes: new Uint8Array(readFileSync(resolve(bundlesDir, m.name))),
}))

const randomHex = (n = 24) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")

async function deleteCanary(): Promise<void> {
  await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${WORKER_NAME}`,
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${apiToken}` },
      signal: AbortSignal.timeout(15_000),
    },
  ).catch(() => undefined)
}

async function verifyEndpoints(origin: string, accessKey: string, label: string): Promise<void> {
  const healthRes = await fetch(`${origin}/api/v1/health`, {
    headers: { origin: "https://app.kiko.works" },
    signal: AbortSignal.timeout(10_000),
  })
  if (!healthRes.ok) {
    throw new Error(`[${label}] /api/v1/health returned ${healthRes.status}`)
  }
  const acao = healthRes.headers.get("access-control-allow-origin")
  if (acao !== "https://app.kiko.works") {
    throw new Error(`[${label}] CORS mismatch on /api/v1/health: got "${acao}"`)
  }
  const health = (await healthRes.json()) as { ok?: boolean; schemaVersion?: number; version?: string }
  if (!health.ok || health.schemaVersion !== 1) {
    throw new Error(`[${label}] Unexpected health payload: ${JSON.stringify(health)}`)
  }

  const ticketRes = await fetch(`${origin}/api/v1/auth/ws-ticket`, {
    method: "POST",
    headers: {
      origin: "https://app.kiko.works",
      authorization: `Bearer ${accessKey}`,
    },
    signal: AbortSignal.timeout(10_000),
  })
  if (!ticketRes.ok) {
    throw new Error(`[${label}] /api/v1/auth/ws-ticket returned ${ticketRes.status}`)
  }
  const ticketJson = (await ticketRes.json()) as { ticket?: string }
  if (!ticketJson.ticket) {
    throw new Error(`[${label}] /api/v1/auth/ws-ticket returned no ticket`)
  }
  console.log(`[canary] ${label} OK — ${origin} (schema v${health.schemaVersion}, CORS & WS ticket verified)`)
}

const accessKey = randomHex(24)
const vaultMasterKey = randomHex(24)

try {
  console.log(`[canary] Cleaning any previous ${WORKER_NAME}…`)
  await deleteCanary()

  console.log(`[canary] 1/2 Fresh deploy (${modules.length} sidecar modules, compat ${manifest.compatibilityDate})…`)
  const fresh = await deployUserKikoWorker({
    cfAccessToken: apiToken,
    accountId,
    workerName: WORKER_NAME,
    accessKey,
    vaultMasterKey,
    seedAccessKey: true,
    serverBundle,
    modules,
    compatibilityDate: manifest.compatibilityDate,
    compatibilityFlags: manifest.compatibilityFlags,
    serverVersion: "0.2.0-canary",
    allowedOrigins: "https://app.kiko.works,http://localhost:8851",
    preferR2: false,
  })
  if (!fresh.healthy) {
    throw new Error(`[fresh] Worker deployed to ${fresh.backendOrigin} but did not pass health check`)
  }
  await verifyEndpoints(fresh.backendOrigin, accessKey, "fresh")

  console.log(`[canary] 2/2 In-place upgrade deploy (verifying keep_bindings preserves secrets)…`)
  const upgraded = await deployUserKikoWorker({
    cfAccessToken: apiToken,
    accountId,
    workerName: WORKER_NAME,
    accessKey: randomHex(24), // intentionally different — keep_bindings MUST preserve original accessKey!
    vaultMasterKey: randomHex(24),
    seedAccessKey: false,
    serverBundle,
    modules,
    compatibilityDate: manifest.compatibilityDate,
    compatibilityFlags: manifest.compatibilityFlags,
    serverVersion: "0.2.0-canary-up",
    allowedOrigins: "https://app.kiko.works,http://localhost:8851",
    preferR2: false,
  })
  if (!upgraded.healthy) {
    throw new Error(`[upgrade] Worker upgraded at ${upgraded.backendOrigin} but did not pass health check`)
  }
  await verifyEndpoints(upgraded.backendOrigin, accessKey, "upgrade")

  console.log("[canary] ALL CHECKS PASSED — headless bundle is proven deployable & upgrade-safe.")
} finally {
  console.log(`[canary] Deleting disposable ${WORKER_NAME}…`)
  await deleteCanary()
}
