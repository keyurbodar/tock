/**
 * The structural checks oxlint can't express. Run by `bun run check`.
 * - apps/web carries two stylesheets: tokens.css (the three token layers, the only place a colour, duration or easing is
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

const TOKENS = "apps/web/src/tokens.css"
for (const file of walk("apps/web/src")) if (file.endsWith(".css") && file !== "apps/web/src/index.css" && file !== TOKENS) problems.push(file + ": no extra stylesheets. Style the component with Tailwind classes on the semantic tokens.")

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

// Tokens: apps/web/src/tokens.css holds three layers (its header explains them). Only its primitives layer may write a
// literal colour; the semantic layer names primitives; the component layer names semantic tokens only. Everywhere else
// in apps/web a literal colour, duration or easing, or a primitive, is a fork of the design system: name a semantic or
// component token instead (bg-surface, text-fg-muted, duration-(--speed-feedback), ease-out-quad, var(--color-*), or
// speed() and ease() from ~/lib/motion).
{
  const PRIMITIVE = /--(?:gray|stone|black|white|rose|red|orange|yellow|green|teal|blue|purple)-a?\d+(?![\w-])/
  const HEX = /(?<![\w&/-])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])/
  const COLOR_FN = /(?<![a-zA-Z-])(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|light-dark)\(|(?<![a-zA-Z-])color\(display-p3/
  const tokens = read(TOKENS)
  const layers = tokens.split(/\/\* @layer (primitives|semantic|component) \*\//)
  const layer = (name: string) => layers[layers.indexOf(name) + 1] ?? ""
  if (!layers.includes("primitives") || !layers.includes("semantic") || !layers.includes("component"))
    problems.push(TOKENS + ": mark the three layers with /* @layer primitives */, /* @layer semantic */ and /* @layer component */.")
  for (const line of layer("primitives").split("\n")) {
    const name = /^\s*(--[\w-]+)\s*:/.exec(line)?.[1]
    if (name && !PRIMITIVE.test(name)) problems.push(TOKENS + ": " + name + " is in the primitives layer but is not a <hue>-<lightness> ramp step. Give it a role in the semantic layer instead.")
  }
  for (const [name, forbidPrimitive] of [["semantic", false], ["component", true]] as const)
    layer(name).split("\n").forEach((line) => {
      if (HEX.test(line) || COLOR_FN.test(line)) problems.push(TOKENS + ": a literal colour in the " + name + " layer (" + line.trim() + "). Add it to the primitives layer and name it here.")
      if (forbidPrimitive && PRIMITIVE.test(line)) problems.push(TOKENS + ": the component layer names a primitive (" + line.trim() + "). Name a semantic token instead.")
    })

  // Motion: interactions are instant or answer within the feedback speed, capped at 75ms. Only "stream" (a reply
  // arriving) and "flourish" (the reaction burst) may run longer, and only where nobody is waiting on them. Nothing
  // enters or leaves through a blur.
  const ms = (value: string) => (value.endsWith("ms") ? Number.parseFloat(value) : Number.parseFloat(value) * 1000)
  const speeds = new Map([...tokens.matchAll(/--speed-([\w-]+):\s*([\d.]+m?s)\s*;/g)].map((match) => [match[1]!, ms(match[2]!)]))
  const ceiling = speeds.get("max-interaction")
  if (ceiling === undefined || ceiling > 75) problems.push(TOKENS + ": --speed-max-interaction must exist and be at most 75ms.")
  for (const [name, value] of speeds)
    if (!["max-interaction", "stream", "flourish"].includes(name) && value > (ceiling ?? 75))
      problems.push(TOKENS + ": --speed-" + name + " is " + value + "ms, over --speed-max-interaction. Interactions are instant or answer within --speed-feedback.")
  for (const match of tokens.matchAll(/--animate-([\w-]+):\s*([^;]+);/g))
    if (!/\binfinite\b/.test(match[2]!) && !/var\(--speed-[\w-]+\)/.test(match[2]!))
      problems.push(TOKENS + ": --animate-" + match[1] + " runs once on a literal duration. Use a --speed-* token, or make it an infinite loop.")
  const SLOW: [RegExp, string, string[]][] = [
    // Streaming text, scroll glide and width morphs, plus the entrances the system starts on its own and nobody waits on:
    // the follow-up row landing after a reply, the question and connection banners, the working chip's morphed children
    // and the chat error banner.
    [/--speed-stream|speed\("stream"\)|animate-stream-in/, "the stream speed", ["apps/web/src/index.css", "apps/web/src/lib/motion.ts", "apps/web/src/chat/chatScroller.ts", "apps/web/src/visual/visual.tsx", "apps/web/src/chat/followups.tsx", "apps/web/src/components/chat/composer-banner.tsx", "apps/web/src/components/chat/timeline.tsx", "apps/web/src/components/chat/thread-error-banner.tsx"]],
    [/--speed-flourish|animate-burst/, "the flourish speed", ["apps/web/src/index.css"]],
  ]
  for (const file of walk("apps/web/src")) {
    if (file === TOKENS || !/[.](tsx?|css)$/.test(file) || file.endsWith(".test.ts")) continue
    const text = read(file)
    for (const [pattern, what, allowed] of SLOW)
      if (pattern.test(text) && !allowed.includes(file)) problems.push(file + ": uses " + what + ", which is only for motion nobody waits on (" + allowed.join(", ") + "). Interactions use --speed-instant or --speed-feedback.")
  }
  for (const file of [TOKENS, "apps/web/src/index.css"])
    for (const match of read(file).matchAll(/@keyframes\s+([\w-]+)\s*\{/g))
      // Streaming words blur into focus as they arrive (Keyur: streaming as it was before the Linear swap); nothing waits on them.
      if (match[1] !== "tk-word-in" && /filter:\s*blur/.test(balanced(read(file), match.index + match[0].length - 1, "{", "}")))
        problems.push(file + ": @keyframes " + match[1] + " blurs in or out. Things appear instantly or fade within --speed-feedback.")

  const PALETTE = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose"
  const rules: [RegExp, string, RegExp?][] = [
    [HEX, "a hex colour"],
    [COLOR_FN, "a colour function"],
    [PRIMITIVE, "a primitive token"],
    [new RegExp("\\b(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|caret|accent|shadow)-(?:" + PALETTE + "|white|black)(?:-\\d{2,3})?\\b(?!-)"), "a Tailwind palette colour"],
    [/(?<![\w-])-?(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|caret|accent|placeholder|shadow)-[a-z]+[A-Z][A-Za-z]*/, "a colour name that is not a token (Linear's camelCase names are gone)", /\.tsx?$/],
    [/\bcubic-bezier\(|\blinear\(\s*\d|\b(?:easing|transitionTimingFunction):\s*["'\x60](?!var\()/, "a literal easing"],
    [/\b(?:duration|delay)-\d|\bduration:\s*\d|\[[^\]\s]*\d(?:ms|s)\b[^\]\s]*\]/, "a literal duration", /\.tsx?$/],
    [/(?<![\w.-])\d*\.?\d+m?s(?![\w-])/, "a literal duration", /\.css$/],
  ]
  for (const file of walk("apps/web/src")) {
    if (file === TOKENS || !/[.](tsx?|css)$/.test(file) || file.endsWith(".test.ts")) continue
    read(file).split("\n").forEach((line, index) => {
      if (line.includes("lint-tokens-ignore")) return
      for (const [pattern, what, only] of rules)
        if ((!only || only.test(file)) && pattern.test(line))
          problems.push(file + ":" + (index + 1) + ": " + what + " outside tokens.css. Use a semantic or component token from apps/web/src/tokens.css.")
    })
  }
}

if (problems.length) {
  console.error(problems.join("\n"))
  process.exit(1)
}
console.log("structure: ok")
