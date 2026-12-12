#!/usr/bin/env bun
/**
 * Startup budget for the backend Worker: builds the code-split bundle (apps/server/scripts/build.ts), runs
 * `wrangler check startup` on it three times and fails when the median CPU spent outside idle exceeds the budget
 * (plan Phase 2 gate: 30 ms). Usage: bun scripts/startup-budget.ts
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const BUDGET_MS = Number(process.env.STARTUP_BUDGET_MS ?? 30)
const RUNS = 3
const server = join(import.meta.dir, "../apps/server")

interface CpuProfile {
  readonly nodes: ReadonlyArray<{ readonly id: number; readonly callFrame: { readonly functionName: string } }>
  readonly samples: ReadonlyArray<number>
  readonly timeDeltas: ReadonlyArray<number>
}

/** CPU milliseconds the profile spent in anything but `(idle)`. */
function activeMs(profile: CpuProfile): number {
  const idle = new Set(profile.nodes.filter((node) => node.callFrame.functionName === "(idle)").map((node) => node.id))
  let micros = 0
  profile.samples.forEach((sample, index) => {
    if (!idle.has(sample)) micros += profile.timeDeltas[index] ?? 0
  })
  return micros / 1000
}

const built = Bun.spawnSync(["bun", "scripts/build.ts"], { cwd: server, stdout: "inherit", stderr: "inherit" })
if (built.exitCode !== 0) throw new Error("apps/server build failed")

const dir = mkdtempSync(join(tmpdir(), "kiko-startup-"))
const runs: number[] = []
try {
  for (let run = 0; run < RUNS; run++) {
    const outfile = join(dir, `startup-${run}.cpuprofile`)
    // check startup launches its own deploy --dry-run. Only --args forwards the split config to it.
    const proc = Bun.spawnSync(["npx", "wrangler", "check", "startup", "--args=--config wrangler.split.jsonc", "--outfile", outfile], { cwd: server, stdout: "pipe", stderr: "pipe" })
    if (proc.exitCode !== 0) {
      console.error(proc.stderr.toString())
      throw new Error("wrangler check startup failed")
    }
    runs.push(activeMs(JSON.parse(readFileSync(outfile, "utf8")) as CpuProfile))
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
const sorted = [...runs].sort((a, b) => a - b)
const median = sorted[Math.floor(sorted.length / 2)]!
console.log(`startup: median ${median.toFixed(1)} ms over ${RUNS} runs (${sorted.map((ms) => ms.toFixed(1)).join(", ")}), budget ${BUDGET_MS} ms`)
if (median > BUDGET_MS) {
  console.error(`startup budget exceeded: ${median.toFixed(1)} ms > ${BUDGET_MS} ms. Move heavy imports behind import() on the paths that need them.`)
  process.exit(1)
}
