/**
 * The structural checks oxlint can't express. Run by `bun run check`.
 * - apps/web carries one stylesheet, index.css (t3code's theme); components are Tailwind classes.
 * - one ui-sdk version across every workspace that depends on it.
 * - no onCleanup inside a ref callback or an onSettled callback (Solid throws, and the surface's boundary takes the whole chat down).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const root = join(import.meta.dir, "../..")
const read = (path: string) => readFileSync(join(root, path), "utf8")
const problems: string[] = []

const walk = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]))

for (const file of walk("apps/web/src")) if (file.endsWith(".css") && file !== "apps/web/src/index.css") problems.push(file + ": no extra stylesheets. Style the component with Tailwind classes, as t3code does.")

// Solid throws CLEANUP_IN_FORBIDDEN_SCOPE for onCleanup inside a ref callback or an onSettled callback, and the
// transcript boundary then shows "That one got burnt" for the whole chat (the minimap's strip refs did this, and the
// thinking orb's onSettled did it on every chat waiting on an ask). Register cleanups in the component body, or return
// the cleanup from onSettled.
const balanced = (text: string, at: number, open: string, close: string) => {
  let depth = 0
  for (let index = at; index < text.length; index += 1) {
    if (text[index] === open) depth += 1
    else if (text[index] === close && --depth === 0) return text.slice(at, index)
  }
  return text.slice(at)
}
for (const file of walk("apps/web/src")) {
  if (!/[.]tsx?$/.test(file)) continue
  const text = read(file)
  for (const match of text.matchAll(/\bref=\{/g))
    if (/\bonCleanup\(/.test(balanced(text, match.index + 4, "{", "}")))
      problems.push(file + ": onCleanup inside a ref callback throws in Solid (CLEANUP_IN_FORBIDDEN_SCOPE). Keep the node in a variable and clean up from the component body (onSettled or createEffect).")
  for (const match of text.matchAll(/\bonSettled\(/g))
    if (/\bonCleanup\(/.test(balanced(text, match.index + 9, "(", ")")))
      problems.push(file + ": onCleanup inside onSettled throws in Solid (CLEANUP_IN_FORBIDDEN_SCOPE). Return the cleanup function from the onSettled callback instead.")
}

const manifests = (JSON.parse(read("package.json")) as { workspaces: string[] }).workspaces.flatMap((pattern) => {
  const dir = pattern.replace(/\/\*$/, "")
  return readdirSync(join(root, dir), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, dir, entry.name, "package.json")))
    .map((entry) => join(dir, entry.name, "package.json"))
})
const versions = new Set<string>()
for (const pkg of manifests) {
  const json = JSON.parse(read(pkg)) as { dependencies?: Record<string, string>; peerDependencies?: Record<string, string> }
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
