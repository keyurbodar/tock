#!/usr/bin/env bun
/**
 * The one way to deploy app.kiko.works (plan P0.5 / C5). Every gate runs, in order, and the first failure stops the
 * deploy:
 *   typecheck → lint → knip → tests → web build (chunk-cycle guard) → budget → boot closure denylist
 *   → headless backend bundle → backend startup budget → D1 migrations → deploy → live check
 * The upload keeps the hashed /assets of the previous builds, so tabs opened on those builds can still lazy-load
 * their chunks (H9). Only the newest ASSET_GENERATIONS builds are kept, tracked in /asset-history.json.
 *
 * Usage: bun scripts/deploy.ts [--dry-run]
 *   --dry-run runs every local gate and assembles dist, then stops before anything touches Cloudflare.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { carryPreviousAssets, listAssets, type AssetGeneration } from "./asset-history"

const ROOT = join(import.meta.dir, "..")
const DIST = join(ROOT, "apps/web-react/dist")
const CONTROL_PLANE = join(ROOT, "apps/control-plane")
const ORIGIN = process.env.KIKO_APP_ORIGIN ?? "https://app.kiko.works"
const dryRun = process.argv.includes("--dry-run")

function step(name: string, command: ReadonlyArray<string>, cwd = ROOT): void {
  const started = performance.now()
  console.log(`\n▶ ${name}: ${command.join(" ")}`)
  const proc = Bun.spawnSync([...command], { cwd, stdout: "inherit", stderr: "inherit", env: process.env })
  const seconds = ((performance.now() - started) / 1000).toFixed(1)
  if (proc.exitCode !== 0) {
    console.error(`\n✗ ${name} failed after ${seconds} s. Nothing was deployed.`)
    process.exit(1)
  }
  console.log(`✓ ${name} (${seconds} s)`)
}

step("typecheck", ["bun", "run", "typecheck"])
step("lint", ["bun", "run", "lint"])
step("knip", ["bun", "run", "knip:check:files"])
step("web tests", ["bun", "run", "--cwd", "apps/web-react", "test"])
step("package tests", ["bun", "run", "test"])
step("web build (chunk-cycle guard)", ["bun", "run", "build"])
step("budget", ["bun", "run", "budget"])
step("boot closure denylist", ["bun", "run", "boot-closure"])
step("headless backend bundle", ["bun", "run", "--cwd", "apps/server", "build:headless"])
step("backend startup budget", ["bun", "scripts/startup-budget.ts"])

const buildMeta = JSON.parse(readFileSync(join(DIST, "build-meta.json"), "utf8")) as { buildId?: string }
const buildId = buildMeta.buildId ?? "unknown"

if (dryRun) {
  const history: AssetGeneration[] = [{ buildId, files: listAssets(DIST) }]
  writeFileSync(join(DIST, "asset-history.json"), JSON.stringify(history))
  console.log(`\n✓ dry run: every gate passed for build ${buildId}. Stopped before D1 migrations and wrangler deploy.`)
  process.exit(0)
}

const history = await carryPreviousAssets(DIST, ORIGIN, buildId)
writeFileSync(join(DIST, "asset-history.json"), JSON.stringify(history))
step("control-plane master key present", ["bash", "-c", "npx wrangler secret list | grep -q CONTROL_PLANE_MASTER_KEY"], CONTROL_PLANE)
step("D1 migrations", ["npx", "wrangler", "d1", "migrations", "apply", "kiko-auth", "--remote"], CONTROL_PLANE)
step("deploy", ["npx", "wrangler", "deploy"], CONTROL_PLANE)

const health = (await (await fetch(`${ORIGIN}/api/control/health`, { signal: AbortSignal.timeout(10_000) })).json()) as {
  latestServerVersion?: string
}
console.log(`\n✓ deployed build ${buildId}; live control plane reports server ${health.latestServerVersion}`)
