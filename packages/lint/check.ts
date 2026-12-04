/**
 * The structural checks oxlint can't express. Run by `bun run check`.
 * - apps/web carries two stylesheets: linear.css (Linear's tokens, the only place a colour, duration or easing is
 *   written) and index.css (rules on those tokens); components are Tailwind classes on the same tokens.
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

const TOKENS = "apps/web/src/linear.css"
for (const file of walk("apps/web/src")) if (file.endsWith(".css") && file !== "apps/web/src/index.css" && file !== TOKENS) problems.push(file + ": no extra stylesheets. Style the component with Tailwind classes on Linear's tokens.")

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

// Theme: every colour, duration and easing is one of Linear's tokens in apps/web/src/linear.css. Anywhere else in apps/web
// a literal is a fork of the design system, so name the token instead (bg-bgBase, text-labelMuted,
// duration-(--speed-quickTransition), ease-out-quad, var(--color-*), or speed() and ease() from ~/lib/motion).
{
  const PALETTE = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose"
  const rules: [RegExp, string, RegExp?][] = [
    [/(?<![\w&/-])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])/, "a hex colour"],
    [/(?<![a-zA-Z-])(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|light-dark)\(|(?<![a-zA-Z-])color\(display-p3/, "a colour function"],
    [new RegExp("\\b(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|shadow|decoration|caret|accent)-(?:" + PALETTE + ")-\\d{2,3}\\b"), "a Tailwind palette colour"],
    [/\bcubic-bezier\(|\blinear\(\s*\d|\b(?:easing|transitionTimingFunction):\s*["'`](?!var\()/, "a literal easing"],
    [/\b(?:duration|delay)-\d|\bduration:\s*\d|\[[^\]\s]*\d(?:ms|s)\b[^\]\s]*\]/, "a literal duration", /\.tsx?$/],
    [/(?<![\w.-])\d*\.?\d+m?s(?![\w-])/, "a literal duration", /\.css$/],
  ]
  for (const file of walk("apps/web/src")) {
    if (file === TOKENS || !/[.](tsx?|css)$/.test(file) || file.endsWith(".test.ts")) continue
    read(file).split("\n").forEach((line, index) => {
      if (line.includes("lint-tokens-ignore")) return
      for (const [pattern, what, only] of rules)
        if ((!only || only.test(file)) && pattern.test(line))
          problems.push(file + ":" + (index + 1) + ": " + what + " outside linear.css. Use one of Linear's tokens from apps/web/src/linear.css.")
    })
  }
}

if (problems.length) {
  console.error(problems.join("\n"))
  process.exit(1)
}
console.log("structure: ok")
