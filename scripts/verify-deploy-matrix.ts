#!/usr/bin/env bun
/**
 * Layer 1 Autonomous Verification: Dirty-Account Cloudflare Deploy Matrix
 *
 * Tests `deployUserKikoWorker` against the REAL Cloudflare API using disposable
 * `kiko-canary-*` Workers (always deleted in `finally`), covering every real-world
 * user account state:
 *
 *   1. Fresh account (R2 off): deploy + /api/v1/health + CORS + /api/v1/auth/ws-ticket + live WS RPC
 *   2. Fresh account (R2 on): deploy + verify R2 binding active on /api/v1/health
 *   3. In-place upgrade (TockDO -> TockDO): verify keep_bindings preserves KIKO_ACCESS_KEY & DO boots
 *   4. Dirty/legacy Worker conflict (OwnerDO -> TockDO): reproduces [10064] legacy repo conflict
 *   5. Pre-existing plain Worker (no DO -> TockDO): proves adding TockDO onto a non-DO script succeeds
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { deployUserKikoWorker, type PackagedWorkerModule } from "../apps/control-plane/src/cf-deployer.ts"

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim()
if (!accountId || !apiToken) {
  console.error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required.")
  process.exit(1)
}

const CF_API = "https://api.cloudflare.com/client/v4"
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

const createdWorkers = new Set<string>()

async function deleteWorker(workerName: string): Promise<void> {
  await fetch(`${CF_API}/accounts/${accountId}/workers/scripts/${encodeURIComponent(workerName)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${apiToken}` },
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined)
}

async function seedCustomWorker(
  workerName: string,
  code: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  createdWorkers.add(workerName)
  await deleteWorker(workerName)
  const form = new FormData()
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }))
  form.append("index.mjs", new Blob([code], { type: "application/javascript+module" }), "index.mjs")
  const res = await fetch(`${CF_API}/accounts/${accountId}/workers/scripts/${encodeURIComponent(workerName)}`, {
    method: "PUT",
    headers: { authorization: `Bearer ${apiToken}` },
    body: form,
    signal: AbortSignal.timeout(20_000),
  })
  const json = (await res.json().catch(() => null)) as { success?: boolean; errors?: unknown } | null
  if (!res.ok || !json?.success) {
    throw new Error(`Failed to seed ${workerName}: ${JSON.stringify(json)}`)
  }
}

async function verifyEndpointsAndWs(
  origin: string,
  accessKey: string,
  label: string,
  expectR2?: boolean,
): Promise<void> {
  // Poll up to 15s for edge propagation
  let healthRes: Response | null = null
  for (let i = 0; i < 10; i++) {
    try {
      const r = await fetch(`${origin}/api/v1/health`, {
        headers: { origin: "https://app.kiko.works" },
        signal: AbortSignal.timeout(6_000),
      })
      if (r.ok) {
        healthRes = r
        break
      }
    } catch {
      // propagating
    }
    await new Promise((r) => setTimeout(r, 1_200))
  }
  if (!healthRes) throw new Error(`[${label}] /api/v1/health never returned 200 at ${origin}`)

  const acao = healthRes.headers.get("access-control-allow-origin")
  if (acao !== "https://app.kiko.works") {
    throw new Error(`[${label}] CORS mismatch: got "${acao}"`)
  }
  const health = (await healthRes.json()) as {
    ok?: boolean
    schemaVersion?: number
    capabilities?: { r2?: boolean }
  }
  if (!health.ok || health.schemaVersion !== 1) {
    throw new Error(`[${label}] Unexpected health payload: ${JSON.stringify(health)}`)
  }
  if (typeof expectR2 === "boolean" && Boolean(health.capabilities?.r2) !== expectR2) {
    throw new Error(`[${label}] Expected r2=${expectR2}, got ${JSON.stringify(health.capabilities)}`)
  }

  // Real WebSocket + Durable Object SQLite boot check (retry up to 3x for fresh workers.dev edge propagation)
  const connectAndRpc = async (): Promise<void> => {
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
    const { ticket } = (await ticketRes.json()) as { ticket?: string }
    if (!ticket) throw new Error(`[${label}] No WS ticket returned`)

    const wsUrl = `${origin.replace(/^https:/, "wss:")}/ws?ticket=${encodeURIComponent(ticket)}`
    await new Promise<void>((resolveWs, rejectWs) => {
      const timer = setTimeout(() => {
        try { ws.close() } catch { /* ignore */ }
        rejectWs(new Error(`[${label}] WebSocket RPC timed out`))
      }, 10_000)

      const ws = new WebSocket(wsUrl)
      ws.addEventListener("open", () => {
        ws.send(JSON.stringify({ _tag: "Request", id: "1", tag: "session.list", payload: {}, headers: [] }))
      })
      ws.addEventListener("message", (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            _tag?: string
            requestId?: string
            exit?: { _tag?: string; cause?: unknown }
          }
          if (msg._tag === "Exit" && msg.requestId === "1") {
            clearTimeout(timer)
            ws.close()
            if (msg.exit?._tag !== "Success") {
              rejectWs(new Error(`[${label}] WS RPC failed: ${JSON.stringify(msg.exit)}`))
            } else {
              resolveWs()
            }
          }
        } catch {
          // ignore non-matching frames
        }
      })
      ws.addEventListener("error", () => {
        clearTimeout(timer)
        rejectWs(new Error(`[${label}] WebSocket connection error`))
      })
    })
  }

  let lastWsErr: unknown
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      await connectAndRpc()
      lastWsErr = null
      break
    } catch (err) {
      lastWsErr = err
      if (attempt < 6) await new Promise((r) => setTimeout(r, 2_000))
    }
  }
  if (lastWsErr) throw lastWsErr
}

interface ScenarioResult {
  name: string
  passed: boolean
  durationMs: number
  error?: string
}

const results: ScenarioResult[] = []

async function runScenario(name: string, fn: () => Promise<void>): Promise<void> {
  const start = Date.now()
  process.stdout.write(`[matrix] Running: ${name}… `)
  try {
    await fn()
    const durationMs = Date.now() - start
    results.push({ name, passed: true, durationMs })
    console.log(`PASS (${durationMs}ms)`)
  } catch (err) {
    const durationMs = Date.now() - start
    const error = err instanceof Error ? err.message : String(err)
    results.push({ name, passed: false, durationMs, error })
    console.log(`FAIL (${durationMs}ms)\n  ↳ ${error}`)
  }
}

const runTag = randomHex(3)
const baseWorker = `kiko-canary-base-${runTag}`
const r2Worker = `kiko-canary-r2-${runTag}`
const ownerDoWorker = `kiko-canary-ownerdo-${runTag}`
const plainWorker = `kiko-canary-plain-${runTag}`

try {
  const baseAccessKey = randomHex(24)
  const baseVaultKey = randomHex(24)

  // 1. Fresh account (R2 off) + live WS/DO RPC
  await runScenario("1. Fresh deploy (R2 off) + health + CORS + WS/DO RPC", async () => {
    createdWorkers.add(baseWorker)
    const deployed = await deployUserKikoWorker({
      cfAccessToken: apiToken,
      accountId,
      workerName: baseWorker,
      accessKey: baseAccessKey,
      vaultMasterKey: baseVaultKey,
      seedAccessKey: true,
      serverBundle,
      modules,
      compatibilityDate: manifest.compatibilityDate,
      compatibilityFlags: manifest.compatibilityFlags,
      serverVersion: "0.2.0-matrix",
      allowedOrigins: "https://app.kiko.works,http://localhost:8851",
      preferR2: false,
      skipHealthPoll: true,
    })
    await verifyEndpointsAndWs(deployed.backendOrigin, baseAccessKey, "fresh-no-r2", false)
  })

  // 2. Fresh account (R2 on)
  await runScenario("2. Fresh deploy (R2 on) + R2 capability active", async () => {
    createdWorkers.add(r2Worker)
    const key = randomHex(24)
    const deployed = await deployUserKikoWorker({
      cfAccessToken: apiToken,
      accountId,
      workerName: r2Worker,
      accessKey: key,
      vaultMasterKey: randomHex(24),
      seedAccessKey: true,
      serverBundle,
      modules,
      compatibilityDate: manifest.compatibilityDate,
      compatibilityFlags: manifest.compatibilityFlags,
      serverVersion: "0.2.0-matrix",
      allowedOrigins: "https://app.kiko.works,http://localhost:8851",
      preferR2: true,
      skipHealthPoll: true,
    })
    await verifyEndpointsAndWs(deployed.backendOrigin, key, "fresh-r2", true)
  })

  // 3. In-place upgrade (TockDO -> TockDO) preserves secrets
  await runScenario("3. In-place upgrade (TockDO -> TockDO) preserves secrets", async () => {
    const upgraded = await deployUserKikoWorker({
      cfAccessToken: apiToken,
      accountId,
      workerName: baseWorker,
      accessKey: randomHex(24), // MUST be ignored by keep_bindings
      vaultMasterKey: randomHex(24),
      seedAccessKey: false,
      serverBundle,
      modules,
      compatibilityDate: manifest.compatibilityDate,
      compatibilityFlags: manifest.compatibilityFlags,
      serverVersion: "0.2.0-matrix-up",
      allowedOrigins: "https://app.kiko.works,http://localhost:8851",
      preferR2: false,
      skipHealthPoll: true,
    })
    await verifyEndpointsAndWs(upgraded.backendOrigin, baseAccessKey, "upgrade-tockdo", false)
  })

  // 4. Dirty/legacy account: existing Worker exports OwnerDO (reproduces [10064])
  await runScenario("4. Dirty account: legacy OwnerDO Worker -> Kiko deploy", async () => {
    await seedCustomWorker(
      ownerDoWorker,
      `export class OwnerDO { constructor(state) { this.state = state; } async fetch() { return new Response("legacy"); } }
export default { async fetch() { return new Response("legacy"); } };`,
      {
        main_module: "index.mjs",
        compatibility_date: "2025-01-01",
        bindings: [{ type: "durable_object_namespace", name: "OWNER_DO", class_name: "OwnerDO" }],
        migrations: { new_tag: "v1", new_sqlite_classes: ["OwnerDO"] },
      },
    )
    const key = randomHex(24)
    const deployed = await deployUserKikoWorker({
      cfAccessToken: apiToken,
      accountId,
      workerName: ownerDoWorker,
      accessKey: key,
      vaultMasterKey: randomHex(24),
      seedAccessKey: true,
      serverBundle,
      modules,
      compatibilityDate: manifest.compatibilityDate,
      compatibilityFlags: manifest.compatibilityFlags,
      serverVersion: "0.2.0-matrix-legacy",
      allowedOrigins: "https://app.kiko.works,http://localhost:8851",
      preferR2: false,
      skipHealthPoll: true,
    })
    await verifyEndpointsAndWs(deployed.backendOrigin, key, "legacy-ownerdo", false)
  })

  // 5. Pre-existing plain Worker (no DO) -> Kiko deploy
  await runScenario("5. Dirty account: plain non-DO Worker -> Kiko deploy", async () => {
    await seedCustomWorker(
      plainWorker,
      `export default { async fetch() { return new Response("plain"); } };`,
      {
        main_module: "index.mjs",
        compatibility_date: "2025-01-01",
        bindings: [],
      },
    )
    const key = randomHex(24)
    const deployed = await deployUserKikoWorker({
      cfAccessToken: apiToken,
      accountId,
      workerName: plainWorker,
      accessKey: key,
      vaultMasterKey: randomHex(24),
      seedAccessKey: true,
      serverBundle,
      modules,
      compatibilityDate: manifest.compatibilityDate,
      compatibilityFlags: manifest.compatibilityFlags,
      serverVersion: "0.2.0-matrix-plain",
      allowedOrigins: "https://app.kiko.works,http://localhost:8851",
      preferR2: false,
      skipHealthPoll: true,
    })
    await verifyEndpointsAndWs(deployed.backendOrigin, key, "plain-worker", false)
  })
} finally {
  console.log(`[matrix] Cleaning up ${createdWorkers.size} disposable canary worker(s)…`)
  await Promise.all([...createdWorkers].map((w) => deleteWorker(w)))
}

const passed = results.filter((r) => r.passed).length
const failed = results.length - passed
console.log(`\n[matrix] Summary: ${passed}/${results.length} passed, ${failed} failed`)
if (failed > 0) {
  process.exit(1)
}
