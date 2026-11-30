/**
 * The structural checks oxlint can't express. Run by `bun run check`.
 * - apps/web carries no stylesheets beyond the legacy list, and that list (and the lint override list) only shrinks.
 * - one ui-sdk version across every @ui-sdk package.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { execSync } from "node:child_process"

const root = join(import.meta.dir, "../..")
const read = (path: string) => readFileSync(join(root, path), "utf8")
const problems: string[] = []

const walk = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]))

const legacy = JSON.parse(read("packages/lint/legacy.json")) as { css: string[] }
for (const file of walk("apps/web/src")) if (file.endsWith(".css") && !legacy.css.includes(file)) problems.push(file + ": apps carry no CSS. Style through @tock/ui components and token classes.")

const lintLegacy = (text: string) => (JSON.parse(text) as { overrides: { files: string[]; rules: Record<string, string> }[] }).overrides.filter((o) => Object.values(o.rules).every((v) => v === "off")).flatMap((o) => o.files)
const shrinkOnly = (name: string, now: string[], before: string[]) => {
  for (const file of now) if (!before.includes(file)) problems.push(name + ": " + file + " was added to the legacy list. The list only shrinks; build it on @tock/ui instead.")
}
try {
  const base = (path: string) => execSync("git show origin/main:" + path, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString()
  shrinkOnly("packages/lint/legacy.json", legacy.css, (JSON.parse(base("packages/lint/legacy.json")) as { css: string[] }).css)
  shrinkOnly(".oxlintrc.json", lintLegacy(read(".oxlintrc.json")), lintLegacy(base(".oxlintrc.json")))
} catch {
  // origin/main has no legacy list yet: this commit introduces it.
}

const versions = new Set<string>()
for (const pkg of ["apps/web/package.json", "packages/ui/package.json", "packages/motion/package.json"]) {
  let json: { dependencies?: Record<string, string>; peerDependencies?: Record<string, string> }
  try {
    json = JSON.parse(read(pkg))
  } catch {
    continue
  }
  for (const [name, version] of Object.entries({ ...json.dependencies, ...json.peerDependencies })) if (name.startsWith("@ui-sdk/")) versions.add(version)
}
if (versions.size > 1) problems.push("ui-sdk packages disagree on version (" + [...versions].join(", ") + "): pin every @ui-sdk package to one version.")

// Tokens: @tock/tokens defines every CDS token name, and nothing beyond them except its declared additions.
{
  const schema = (JSON.parse(read("packages/tokens/cds-schema.json")) as { names: string[] }).names
  const theme = read("packages/tokens/dist/theme.css")
  const cdsBlock = theme.slice(theme.indexOf("@theme {"))
  const defined = new Set([...cdsBlock.matchAll(/^  --([a-z0-9-]+):/gm)].map((m) => m[1]!))
  for (const name of schema) if (!defined.has(name)) problems.push("@tock/tokens is missing CDS token --" + name + ": define it in packages/tokens/cds.ts.")
  // The additions cds.ts declares (globs like color-code-*), so an addition is declared once, beside its value.
  const declared = (await import("../tokens/cds")).additions as readonly string[]
  const additions = new RegExp("^(" + declared.map((glob) => glob.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")).join("|") + ")$")
  for (const name of defined) if (!schema.includes(name) && !additions.test(name)) problems.push("--" + name + " is not a CDS token or a declared addition: use a CDS name, or add it to cds.ts additions and this check.")
}

if (problems.length) {
  console.error(problems.join("\n"))
  process.exit(1)
}
console.log("structure: ok")
