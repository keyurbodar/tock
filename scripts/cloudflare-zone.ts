#!/usr/bin/env bun
/**
 * Applies the app.kiko.works zone settings from the performance audit (§2.5, P0.4/C3) for the operator to run.
 * Without --apply it only reads the zone and prints what would change.
 *
 *   CLOUDFLARE_API_TOKEN=… bun scripts/cloudflare-zone.ts            # plan
 *   CLOUDFLARE_API_TOKEN=… bun scripts/cloudflare-zone.ts --apply    # change the zone
 *
 * Always Use HTTPS is what lets the control-plane Worker stop running for `/`: with it on, Cloudflare answers
 * http://app.kiko.works/ with the redirect before assets or the Worker see it, and wrangler.jsonc's
 * run_worker_first can stay limited to /api/control/* and /_bundles/*.
 *
 * Token permissions: Zone Settings Edit and Zone Read on kiko.works; for --d1-replicas also D1 Edit on the account.
 */
const API = "https://api.cloudflare.com/client/v4"
const ZONE = process.env.KIKO_ZONE ?? "kiko.works"
const D1_DATABASE_ID = "d8244d9d-2856-4c0a-adbc-b34edeffc198"
const apply = process.argv.includes("--apply")
const d1Replicas = process.argv.includes("--d1-replicas")
const token = process.env.CLOUDFLARE_API_TOKEN
if (!token) {
  console.error("CLOUDFLARE_API_TOKEN is required")
  process.exit(2)
}

/** Each zone setting the audit asks for: early hints, 0-RTT, HTTPS everywhere, TLS 1.2+, no HTML rewriting. */
const SETTINGS: ReadonlyArray<readonly [id: string, value: string, why: string]> = [
  ["early_hints", "on", "103 hints let the browser start preloads before the HTML arrives"],
  ["0rtt", "on", "repeat visitors skip a TLS round trip"],
  ["always_use_https", "on", "http→https at the edge, so / never runs the Worker"],
  ["min_tls_version", "1.2", "TLS 1.0/1.1 are obsolete"],
  ["email_obfuscation", "off", "it rewrites every HTML response"],
]

async function cf<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers },
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json()) as { success: boolean; result: T; errors?: Array<{ message: string }> }
  if (!body.success) throw new Error(`${init.method ?? "GET"} ${path}: ${body.errors?.map((e) => e.message).join("; ") ?? res.status}`)
  return body.result
}

const [zone] = await cf<Array<{ id: string; account: { id: string } }>>(`/zones?name=${ZONE}`)
if (!zone) throw new Error(`zone ${ZONE} not found for this token`)

let changes = 0
for (const [id, wanted, why] of SETTINGS) {
  const current = await cf<{ value: string }>(`/zones/${zone.id}/settings/${id}`)
  if (current.value === wanted) {
    console.log(`= ${id}: ${current.value}`)
    continue
  }
  changes += 1
  console.log(`${apply ? "→" : "would set"} ${id}: ${current.value} → ${wanted} (${why})`)
  if (apply) await cf(`/zones/${zone.id}/settings/${id}`, { method: "PATCH", body: JSON.stringify({ value: wanted }) })
}

const tiered = await cf<{ value: string }>(`/zones/${zone.id}/cache/tiered_cache_smart_topology_enable`)
if (tiered.value === "on") {
  console.log("= smart tiered cache: on")
} else {
  changes += 1
  console.log(`${apply ? "→" : "would set"} smart tiered cache: ${tiered.value} → on (fewer origin fetches for cold PoPs)`)
  if (apply) {
    await cf(`/zones/${zone.id}/argo/tiered_caching`, { method: "PATCH", body: JSON.stringify({ value: "on" }) })
    await cf(`/zones/${zone.id}/cache/tiered_cache_smart_topology_enable`, { method: "PATCH", body: JSON.stringify({ value: "on" }) })
  }
}

if (d1Replicas) {
  const db = await cf<{ read_replication?: { mode: string } }>(`/accounts/${zone.account.id}/d1/database/${D1_DATABASE_ID}`)
  const mode = db.read_replication?.mode ?? "disabled"
  if (mode === "auto") {
    console.log("= D1 kiko-auth read replication: auto")
  } else {
    changes += 1
    console.log(`${apply ? "→" : "would set"} D1 kiko-auth read replication: ${mode} → auto (control-plane reads near the user)`)
    if (apply) {
      await cf(`/accounts/${zone.account.id}/d1/database/${D1_DATABASE_ID}`, {
        method: "PUT",
        body: JSON.stringify({ read_replication: { mode: "auto" } }),
      })
    }
  }
}

console.log(apply ? `\napplied ${changes} change(s)` : `\n${changes} change(s) pending; rerun with --apply to make them`)
