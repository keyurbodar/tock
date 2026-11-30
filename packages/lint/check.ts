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
for (const file of walk("apps/web/src")) if (file.endsWith(".css") && file !== "apps/web/src/index.css" && !legacy.css.includes(file)) problems.push(file + ": no new stylesheets. Style the component with Tailwind classes, as t3code does.")

const lintLegacy = (text: string) => (JSON.parse(text) as { overrides: { files: string[]; rules: Record<string, string> }[] }).overrides.filter((o) => Object.values(o.rules).every((v) => v === "off") && !o.files.every((f) => f.startsWith("apps/web/src/components/"))).flatMap((o) => o.files) // components/ui and components/chat are where primitives live, as in t3code: their exemption is structure, not legacy
// Counted, not matched by path, so moving a legacy file (the t3code layout move) is not an addition.
const shrinkOnly = (name: string, now: string[], before: string[]) => {
  if (now.length > before.length) problems.push(name + " grew from " + before.length + " to " + now.length + " entries. The list only shrinks; style the component with Tailwind classes instead.")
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

// Tokens: the theme is t3code's (apps/web/src/index.css, vendored above its TOCK marker). Tock's generated theme may add names, never
// redefine one t3code or Tailwind owns, so every value t3code defines stays t3code's.
{
  const names = (css: string) => new Set([...css.matchAll(/(?:^|[\s{;])--([a-z0-9-]+)\s*:/g)].map((m) => m[1]!))
  const owned = new Set([...names(read("apps/web/src/index.css")), ...names(read("apps/web/node_modules/tailwindcss/theme.css"))])
  const theme = read("packages/tokens/dist/theme.css")
  for (const name of names(theme)) if (owned.has(name)) problems.push("--" + name + " is t3code's or Tailwind's: packages/tokens must not redefine it (remove it from cds.ts or t3/aliases.ts).")
  if (!read("apps/web/src/index.css").startsWith("/* vendored from t3code@")) problems.push("apps/web/src/index.css above the TOCK marker was edited by hand: rerun apps/web/scripts/sync-t3-theme.ts instead.")
}

if (problems.length) {
  console.error(problems.join("\n"))
  process.exit(1)
}
console.log("structure: ok")
