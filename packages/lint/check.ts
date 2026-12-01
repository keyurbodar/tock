/**
 * The structural checks oxlint can't express. Run by `bun run check`.
 * - apps/web carries no stylesheets beyond the legacy list, and that list (and the lint override list) only shrinks.
 * - one ui-sdk version across every @ui-sdk package.
 * - no onCleanup inside a ref callback (Solid throws, and the surface's boundary takes the whole chat down).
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

// Solid throws CLEANUP_IN_FORBIDDEN_SCOPE for onCleanup inside a ref callback, and the transcript boundary then shows
// "That one got burnt" for the whole chat (the minimap's strip refs did this). Register cleanups in the component body.
const refBody = (text: string, at: number) => {
  let depth = 0
  for (let index = at; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1
    else if (text[index] === "}" && --depth === 0) return text.slice(at, index)
  }
  return text.slice(at)
}
for (const file of walk("apps/web/src")) {
  if (!file.endsWith(".tsx")) continue
  const text = read(file)
  for (const match of text.matchAll(/\bref=\{/g))
    if (/\bonCleanup\(/.test(refBody(text, match.index + 4)))
      problems.push(file + ": onCleanup inside a ref callback throws in Solid (CLEANUP_IN_FORBIDDEN_SCOPE). Keep the node in a variable and clean up from the component body (onSettled or createEffect).")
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

// Theme: t3code's apps/web/src/index.css is the only theme. Above its TOCK marker it is the vendored file (rerun the sync,
// never hand-edit), and no source may reach for Tock's old token system: --tds-* variables, tds-* class or event names, or the @tock/tokens package.
{
  if (!read("apps/web/src/index.css").startsWith("/* vendored from t3code@")) problems.push("apps/web/src/index.css above the TOCK marker was edited by hand: rerun apps/web/scripts/sync-t3-theme.ts instead.")
  for (const file of walk("apps/web/src")) {
    if (!/[.](tsx?|css)$/.test(file)) continue
    const text = read(file)
    if (/var[(]--tds-|@tock[/]tokens/.test(text)) problems.push(file + ": uses Tock's deleted token system (--tds-* or @tock/tokens). Use t3code's names from apps/web/src/index.css or a Tailwind class.")
    else if (/tds-/.test(text)) problems.push(file + ": names a tds-* class, event or hook. Tock's tds-* names are gone: hook scripts onto a data-* attribute and name events tock:*.")
  }
}

if (problems.length) {
  console.error(problems.join("\n"))
  process.exit(1)
}
console.log("structure: ok")
