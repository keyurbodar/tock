#!/usr/bin/env bun
/**
 * Builds the backend Worker as code-split ES modules into .split-dist/ (plan D1). Wrangler's own bundler emits one
 * file, so every module, even one reached only through `await import()`, is parsed when an isolate starts. Here each
 * dynamic import becomes its own chunk that workerd compiles only when the code path first runs.
 * wrangler.split.jsonc deploys the output with no_bundle; build:headless packages it for the control plane.
 */
import { createHash } from "node:crypto"
import { builtinModules, createRequire } from "node:module"
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { basename, dirname, resolve } from "node:path"
import { build, type Plugin } from "esbuild"

const serverDir = resolve(import.meta.dir, "..")
const outdir = resolve(serverDir, ".split-dist")
const nodeBuiltins = new Set(builtinModules.filter((name) => !name.startsWith("_")))

/** `.wasm` imports stay modules of their own (CompiledWasm), copied next to the chunks under a content hash. */
const wasmModules: Plugin = {
  name: "kiko-wasm-modules",
  setup(builder) {
    builder.onResolve({ filter: /\.wasm(\?.*)?$/ }, (args) => {
      const spec = args.path.replace(/\?.*$/, "")
      const source = spec.startsWith(".") ? resolve(args.resolveDir, spec) : createRequire(resolve(args.resolveDir, "x.js")).resolve(spec)
      const hash = createHash("sha1").update(readFileSync(source)).digest("hex")
      const name = `${hash}-${basename(source)}`
      copyFileSync(source, resolve(outdir, name))
      return { path: `./${name}`, external: true }
    })
  },
}

/** Node built-ins resolve to the runtime's `node:` modules (nodejs_compat), with or without the prefix. */
const nodeCompat: Plugin = {
  name: "kiko-node-compat",
  setup(builder) {
    builder.onResolve({ filter: /^[a-z_]+(\/[a-z_]+)?$/ }, (args) =>
      nodeBuiltins.has(args.path) ? { path: `node:${args.path}`, external: true } : undefined,
    )
  },
}

rmSync(outdir, { recursive: true, force: true })
mkdirSync(outdir, { recursive: true })
const result = await build({
  entryPoints: { index: resolve(serverDir, "src/index.ts") },
  outdir,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "neutral",
  target: "es2024",
  conditions: ["workerd", "worker", "browser", "import", "default"],
  mainFields: ["module", "main"],
  external: ["cloudflare:*", "node:*"],
  define: { "process.env.NODE_ENV": '"production"' },
  minify: true,
  legalComments: "none",
  chunkNames: "chunk-[hash]",
  metafile: true,
  logLevel: "warning",
  plugins: [wasmModules, nodeCompat],
})
const outputs = Object.entries(result.metafile.outputs).filter(([file]) => file.endsWith(".js"))
const entry = outputs.find(([file]) => basename(file) === "index.js")
const startupFiles = new Set<string>(["index.js"])
// Everything the entry imports statically is evaluated at startup; dynamic imports are not.
const queue = [entry?.[1]]
while (queue.length > 0) {
  const output = queue.pop()
  for (const imported of output?.imports ?? []) {
    if (imported.kind !== "import-statement" || imported.external) continue
    const name = basename(imported.path)
    if (startupFiles.has(name)) continue
    startupFiles.add(name)
    queue.push(result.metafile.outputs[`${dirname(entry![0])}/${name}`])
  }
}
if (process.argv.includes("--report-inputs")) {
  const inputs: Array<[string, number]> = []
  for (const [file, output] of outputs) {
    if (!startupFiles.has(basename(file))) continue
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) inputs.push([input, bytesInOutput])
  }
  for (const [input, bytes] of inputs.sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`${(bytes / 1024).toFixed(0).padStart(6)} KB  ${input.replace(/^.*node_modules\//, "")}`)
}
if (process.argv.includes("--report")) {
  const byPackage = new Map<string, number>()
  for (const [file, output] of outputs) {
    if (!startupFiles.has(basename(file))) continue
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      const pkg = /node_modules\/(?:\.bun\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/.exec(input)?.[1] ?? input.replace(/^.*?(src|packages)\//, "$1/").replace(/\/[^/]+$/, "/")
      byPackage.set(pkg, (byPackage.get(pkg) ?? 0) + bytesInOutput)
    }
  }
  for (const [pkg, bytes] of [...byPackage].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
    console.log(`${(bytes / 1024).toFixed(0).padStart(7)} KB  ${pkg}`)
  }
}
const sizeOf = (names: Iterable<string>) =>
  [...names].reduce((sum, name) => sum + (outputs.find(([file]) => basename(file) === name)?.[1].bytes ?? 0), 0)
const total = outputs.reduce((sum, [, output]) => sum + output.bytes, 0)
console.log(
  `[build] ${outputs.length} chunk(s), ${(total / 1e6).toFixed(2)} MB; loaded at startup: ${startupFiles.size} file(s), ${(sizeOf(startupFiles) / 1e6).toFixed(2)} MB`,
)
