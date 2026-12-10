#!/usr/bin/env bun
/**
 * Packages the headless Kiko server Worker bundle from `.headless-dist/` into
 * `apps/web-react/dist/_bundles/` with:
 * - Single-source-of-truth `compatibility_date` & `compatibility_flags` from `wrangler.jsonc`
 * - Every emitted sidecar module (`.wasm`, `.mjs`, `.bin`, `.txt`)
 * - Static import verification so a missing module can never ship
 */
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

interface PackagedModule {
  readonly name: string
  readonly contentType: string
}

interface HeadlessManifest {
  readonly mainModule: "index.mjs"
  readonly compatibilityDate: string
  readonly compatibilityFlags: readonly string[]
  readonly modules: readonly PackagedModule[]
  readonly wasmModules: readonly string[]
}

const serverDir = resolve(import.meta.dir, "..")
const distDir = resolve(serverDir, ".headless-dist")
const outDir = resolve(serverDir, "../web-react/dist/_bundles")
const wranglerPath = resolve(serverDir, "wrangler.jsonc")

function readWranglerConfig(): { compatibilityDate: string; compatibilityFlags: string[] } {
  const raw = readFileSync(wranglerPath, "utf8")
  const stripped = raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "")
    .replace(/,\s*([}\]])/g, "$1")
  const parsed = JSON.parse(stripped) as {
    compatibility_date?: string
    compatibility_flags?: string[]
  }
  return {
    compatibilityDate: parsed.compatibility_date ?? "2026-09-01",
    compatibilityFlags: Array.isArray(parsed.compatibility_flags)
      ? parsed.compatibility_flags
      : ["nodejs_compat", "durable_object_io_tasks_prevent_eviction"],
  }
}

function contentTypeFor(name: string): string {
  if (name.endsWith(".wasm")) return "application/wasm"
  if (name.endsWith(".mjs") || name.endsWith(".js")) return "application/javascript+module"
  if (name.endsWith(".txt")) return "text/plain"
  return "application/octet-stream"
}

mkdirSync(outDir, { recursive: true })

const entries = readdirSync(distDir).filter((f) => !f.endsWith(".map") && !f.endsWith(".md"))
if (!entries.includes("index.js")) {
  throw new Error("Expected .headless-dist/index.js from wrangler deploy --dry-run")
}

cpSync(resolve(distDir, "index.js"), resolve(outDir, "kiko-server.mjs"))

const modules: PackagedModule[] = []
for (const name of entries) {
  if (name === "index.js") continue
  cpSync(resolve(distDir, name), resolve(outDir, name))
  modules.push({ name, contentType: contentTypeFor(name) })
}

// Verify every relative/sidecar import in kiko-server.mjs is present in packaged modules.
const mainSource = readFileSync(resolve(outDir, "kiko-server.mjs"), "utf8")
const packagedSet = new Set(modules.map((m) => m.name))
const missing: string[] = []
for (const match of mainSource.matchAll(/(?:from|import)\s*["'](?:\.\/)?([^"']+\.(?:wasm|mjs|bin|txt))["']/g)) {
  const target = match[1]!
  if (!packagedSet.has(target)) {
    missing.push(target)
  }
}
if (missing.length > 0) {
  throw new Error(`Headless bundle imports unpackaged modules: ${[...new Set(missing)].join(", ")}`)
}

const { compatibilityDate, compatibilityFlags } = readWranglerConfig()
const manifest: HeadlessManifest = {
  mainModule: "index.mjs",
  compatibilityDate,
  compatibilityFlags,
  modules,
  wasmModules: modules.filter((m) => m.name.endsWith(".wasm")).map((m) => m.name),
}

writeFileSync(resolve(outDir, "manifest.json"), JSON.stringify(manifest, null, 2))
console.log(
  `[package-headless] Packaged kiko-server.mjs + ${modules.length} sidecar module(s) (compat ${compatibilityDate}): ${modules.map((m) => m.name).join(", ")}`,
)
