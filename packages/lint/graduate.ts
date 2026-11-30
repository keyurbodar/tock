/**
 * Drops every file from the legacy lists that no longer needs to be there: legacy .ts/.tsx files the tock rules now pass
 * on, and legacy stylesheets that are gone. Run after migrating a surface: bun packages/lint/graduate.ts
 */
import { execSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const root = join(import.meta.dir, "../..")
const configPath = join(root, ".oxlintrc.json")
const original = readFileSync(configPath, "utf8")
type Override = { files: string[]; rules: Record<string, string> }
const config = JSON.parse(original) as { overrides: Override[] }
const legacy = config.overrides.find((o) => Object.values(o.rules).every((v) => v === "off"))
if (!legacy) process.exit(0)

writeFileSync(configPath, JSON.stringify({ ...config, overrides: config.overrides.filter((o) => o !== legacy) }, null, 2))
let report = ""
try {
  report = execSync("npx oxlint -f unix apps/web/src", { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString()
} catch (error) {
  report = String((error as { stdout?: Buffer }).stdout ?? "")
} finally {
  writeFileSync(configPath, original)
}
const dirty = new Set(report.split("\n").filter((line) => line.includes("tock(")).map((line) => line.split(":")[0]))
const kept = legacy.files.filter((file) => dirty.has(file))
const dropped = legacy.files.filter((file) => !dirty.has(file))
legacy.files = kept
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n")

const cssPath = join(root, "packages/lint/legacy.json")
const css = JSON.parse(readFileSync(cssPath, "utf8")) as { css: string[] }
const goneCss = css.css.filter((file) => !existsSync(join(root, file)))
css.css = css.css.filter((file) => existsSync(join(root, file)))
writeFileSync(cssPath, JSON.stringify(css, null, 2) + "\n")
console.log("graduated: " + [...dropped, ...goneCss].join(", ") + (dropped.length + goneCss.length ? "" : "nothing") + "; still legacy: " + kept.length + " files, " + css.css.length + " stylesheets")
