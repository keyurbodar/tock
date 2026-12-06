/**
 * The structural checks oxlint can't express. Run by `bun run check`.
 * - apps/web carries two stylesheets: tokens.css (the three token layers, the only place a colour, duration or easing is
 *   written) and index.css (rules on those tokens); components are Tailwind classes on the same tokens.
 * - one ui-sdk version across every workspace that depends on it.
 * - no onCleanup inside a ref callback or an onSettled callback (Solid throws, and the surface's boundary takes the whole chat down).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, normalize } from "node:path"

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
    [/--speed-stream|speed\("stream"\)|animate-stream-in/, "the stream speed", ["apps/web/src/index.css", "apps/web/src/lib/motion.ts", "apps/web/src/chat/chatScroller.ts", "apps/web/src/surface/SurfaceCard.tsx", "apps/web/src/chat/followups.tsx", "apps/web/src/components/chat/composer-banner.tsx", "apps/web/src/components/chat/timeline.tsx", "apps/web/src/components/chat/thread-error-banner.tsx"]],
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

// Design rules (DESIGN.md): no borders on UI, overlays open at once, transitions name what they animate, hover never
// waits, timings come from tokens, ported cards cite the pinned t3code, and opacity never forks a role. Each escape
// marker needs a reason.
{
  const UI_DIRS = ["apps/web/src/components/ui/", "apps/web/src/components/chat/", "apps/web/src/chat/", "apps/web/src/shell/", "apps/web/src/surface/", "apps/web/src/openui/"]
  const OVERLAYS = ["menu", "popover", "tooltip", "dialog", "dialog-styles", "alert-dialog", "command", "peek", "suggest"].map((name) => "apps/web/src/components/ui/" + name)
  const BORDER = /(?:^|[\s"'`:])(border(?:-[trblxyse])?(?:-(?:[1-9]\d*|\[[^\]\s]+\]))?|divide-[xy](?:-\d+)?)(?=[\s"'`]|$)/
  const OVERLAY_MOTION = /(?:^|[\s"'`:])(transition(?!-none\b|-colors\b)(?:-[\w[\],-]+)?|(?:starting|data-starting-style|data-ending-style):(?:[\w-]+:)*-?(?:opacity|scale|translate|rotate|transform|blur|h|w|clip)\b)/
  const ROLE_FORK = /(?<![\w-])(?:bg|text|border|ring|fill|stroke|outline|decoration|placeholder|from|to|via|divide|caret)-(?!(?:3xs|2xs|xs|ui|sm|base|lg|xl|2xl|3xl)\/)[a-z(][\w()-]*\/(?:\d+|\[[^\]]+\]|\([^)]+\))/
  const SIZE_FIELD = /<Input\b|<Textarea\b|contenteditable|\binputRich\s*=|^const field\b/
  const comment = (line: string) => /^\s*(?:\/\/|\*|\/\*)/.test(line)
  const strings = (line: string) => [...line.matchAll(/"([^"]*)"|`([^`]*)`/g)].map((match) => match[1] ?? match[2] ?? "")
  for (const file of walk("apps/web/src")) {
    if (!/[.]tsx?$/.test(file) || file.endsWith(".test.ts")) continue
    const text = read(file)
    const ui = UI_DIRS.some((dir) => file.startsWith(dir))
    const overlay = OVERLAYS.some((path) => file.startsWith(path + "."))
    if (file.startsWith("apps/web/src/chat/cards/") && file.endsWith(".tsx") && !/(?:t3code[^\n]*@66526def|coworkers[^\n]*@[0-9a-f]{7,40})/.test(text))
      problems.push(file + ": a ported card cites its t3code (@66526def) or coworkers (@sha) source in its top comment.")
    text.split("\n").forEach((line, index) => {
      const at = file + ":" + (index + 1) + ": "
      for (const marker of line.matchAll(/lint-[\w-]+-(?:ignore|ok)\b(.*)/g))
        if (!/^:\s*[^*\s][^*]{7,}/.test(marker[1]!)) problems.push(at + "an escape marker needs a reason: lint-…-ignore: <why, 8+ characters>.")
      if (comment(line)) return
      if (ui && !line.includes("lint-border-ok") && BORDER.test(line))
        problems.push(at + "a border on UI (" + BORDER.exec(line)![1] + "). Separate with a surface step or a shadow token; a divider inside long content takes /* lint-border-ok: <reason> */.")
      if (overlay && OVERLAY_MOTION.test(line))
        problems.push(at + "an overlay animates (" + OVERLAY_MOTION.exec(line)![1] + "). Menus, popovers, tooltips and dialogs open and close at once: transition-none or transition-colors only.")
      if (ROLE_FORK.test(line))
        problems.push(at + "an opacity on a role (" + ROLE_FORK.exec(line)![0] + "). Use a role from tokens.css (fg-soft, fg-subtle, wash, surface-tint, scrim-control…) or add one there. A translucent overlay is glass: the glass utility with --glass-fill, never an opaque fill.")
      if (/\bsetTimeout\(.*,\s*\d{2,}\s*\)/.test(line) && !line.includes("lint-tokens-ignore"))
        problems.push(at + "a literal wait. Read it from speed() or ~/lib/behavior.")
      if (/calc\(\s*var\(--speed-[\w-]+\)[\s_]*[*/]/.test(line)) problems.push(at + "a multiplied speed. Use the --speed-* token as it is.")
      if (/var\(--spacing\(/.test(line)) problems.push(at + "var(--spacing(N)) is not a value; write --spacing(N) on its own.")
      if (/behavior:\s*["']smooth["']/.test(line)) problems.push(at + 'behavior: "smooth". Scrolls that answer input are instant; the chat glide is chatScroller.ts.')
      if (/\btoast\.success\(|type:\s*"success"/.test(line) && file !== "apps/web/src/shell/thread-notifications.tsx")
        problems.push(at + "a success toast. Success shows on the control that did it; toasts are for errors and background events.")
      if (SIZE_FIELD.test(line) || file === "apps/web/src/components/ui/field.tsx")
        for (const value of strings(line))
          if (/(?<![\w:-])text-(?:xs|sm)\b/.test(value)) problems.push(at + "a text field under 16px on touch (iOS zooms it). Use text-base pointer-fine:text-sm.")
      for (const value of strings(line)) {
        const list = /\btransition-\[([^\]]+)\]/.exec(value)?.[1]?.split(",")
        if (list && !list.includes("all") && !list.includes("transform"))
          for (const property of ["scale", "translate", "rotate"])
            if (!list.includes(property) && new RegExp("(?:^|\\s)!?[^\\s]*:-?" + property + "-").test(value))
              problems.push(at + "a state sets " + property + " but transition-[" + list.join(",") + "] leaves it out, so it jumps. Add " + property + " to the list.")
        if (/(?<![\w-])(?:hover|active):/.test(value) && /\bdelay-[([]|transition-delay/.test(value))
          problems.push(at + "a hover or press that waits (a transition delay). Hover and press answer at once.")
        if (/(?<![\w-])hover:-?scale-/.test(value)) problems.push(at + "hover scales. Hover changes the background only; press uses active:scale-(--scale-press).")
      }
    })
  }
  const css = read("apps/web/src/index.css")
  // Glass (Keyur, 2026-12-04: "the blur is gone… we were using some cheap CSS trick before. we can keep that"): the
  // overlays stay frosted. 8412113 swapped the composer banners' translucent glass for an opaque fill to satisfy the
  // opacity-on-a-role rule, and 12d0369 dropped the dialog backdrop's blur. Opening stays instant either way: a blur
  // that is simply on carries no motion, and reduced transparency zeroes it through tokens.css.
  const GLASS: [string, string][] = [["glass", "--glass-blur"], ["glass-menu", "--glass-blur"], ["glass-dialog", "--glass-blur"], ["dialog-backdrop", "--glass-backdrop-blur"]]
  for (const [utility, blur] of GLASS) {
    const at = css.indexOf("@utility " + utility + " {")
    if (at < 0 || !new RegExp("(?<!-webkit-)backdrop-filter:\\s*blur\\(var\\(" + blur + "\\)\\)").test(balanced(css, css.indexOf("{", at), "{", "}")))
      problems.push("apps/web/src/index.css: @utility " + utility + " must keep backdrop-filter: blur(var(" + blur + ")). Overlays are frosted glass; tune the blur in tokens.css, never remove it.")
  }
  const SURFACES: [string, string][] = [
    ["apps/web/src/components/ui/menu.tsx", "glass-menu"],
    ["apps/web/src/components/ui/popover.tsx", "glass-menu"],
    ["apps/web/src/components/ui/dialog-styles.ts", "glass-dialog"],
    ["apps/web/src/components/ui/dialog-styles.ts", "dialog-backdrop"],
    ["apps/web/src/components/chat/composer-banner.tsx", "before:glass"],
  ]
  for (const [file, utility] of SURFACES)
    if (!new RegExp("(?<![\\w:-])" + utility + "(?![\\w-])").test(read(file)))
      problems.push(file + ": the overlay lost its glass (" + utility + "). Menus, popovers, dialogs, the palette and the composer's @, # and / menus and docks are translucent and blurred.")
  for (const match of css.matchAll(/:hover[^{]*\{([^}]*)\}/g))
    if (/\b(?:scale|transform):\s*(?:scale)?/.test(match[1]!) && /scale/.test(match[1]!)) problems.push("apps/web/src/index.css: a :hover rule scales. Hover changes the background only.")

  // Horizontal overflow guard: Button carries `whitespace-nowrap` by default, so any card/row/auto-height
  // `<Button>` without `size="block"|"multiline"|"sm-multiline"` or `whitespace-normal` leaks text off-screen.
  for (const file of walk("apps/web/src")) {
    if (!file.endsWith(".tsx")) continue
    const text = read(file)
    for (const match of text.matchAll(/<Button\b/g)) {
      const start = match.index
      let depth = 0
      let end = start
      for (let i = start; i < text.length; i += 1) {
        const ch = text[i]
        if (ch === "{") depth += 1
        else if (ch === "}") depth = Math.max(0, depth - 1)
        else if (ch === ">" && depth === 0) {
          end = i + 1
          break
        }
      }
      const tag = text.slice(start, end)
      const isMultilineLayout = /(?:!|\b)h-auto\b|\bflex-col\b/.test(tag)
      const allowsWrap =
        /\bwhitespace-normal\b|\bsize=(?:"|'|`|\{[^}]*["'`])(?:block|multiline|sm-multiline)/.test(tag)
      if (isMultilineLayout && !allowsWrap) {
        const lineNum = text.slice(0, start).split("\n").length
        problems.push(
          `${file}:${lineNum}: multi-line <Button> (${isMultilineLayout ? "h-auto/flex-col" : ""}) inherits whitespace-nowrap from buttonBase and overflows off-screen. Use size="block" or size="multiline" or whitespace-normal.`,
        )
      }
    }
  }
}

// Server architecture invariants: zero local import cycles, strict 6-tier layer direction,
// resolved relative imports (static + dynamic), 700-line ceiling, and no copy-pasted lib/sql.ts helpers.
{
  const serverFiles = walk("apps/server/src").filter((file) => file.endsWith(".ts"))
  const serverSet = new Set(serverFiles)
  const edges = new Map<string, string[]>()
  const LOCAL_IMPORT = /(?:from|import\s*\(|import)\s*["'](\.[^"']+)["']/g
  const stripComments = (source: string) =>
    source
      .replace(/(?<!\\)\/\*[\s\S]*?\*\//g, "")
      .replace(/(?<![:\\])\/\/[^\n]*/g, "")
  const LINE_CAPS: Record<string, number> = {
    "apps/server/src/storage/conversation-storage.ts": 1400,
  }
  const TIER0_ZERO_LOCAL = new Set(["apps/server/src/env.ts", "apps/server/src/types.ts"])
  const TIER2_DIRS = ["apps/server/src/security/", "apps/server/src/storage/"]
  const DOMAIN_DIRS = [
    "apps/server/src/files/",
    "apps/server/src/memory/",
    "apps/server/src/channels/",
    "apps/server/src/mcp/",
    "apps/server/src/automation/",
    "apps/server/src/runtime/",
  ]
  const resolveServerTarget = (fromFile: string, spec: string): string | null => {
    const base = normalize(join(dirname(fromFile), spec.replace(/\.(?:js|ts)$/, "")))
    for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) {
      if (serverSet.has(candidate)) return candidate
    }
    return null
  }

  for (const file of serverFiles) {
    const text = read(file)
    const lines = text.split("\n").length
    const cap = LINE_CAPS[file] ?? 700
    if (lines > cap) {
      problems.push(`${file}: ${lines} lines exceeds the ${cap}-line ceiling. Split responsibilities into focused modules.`)
    }
    if (file !== "apps/server/src/lib/sql.ts") {
      if (/\bfunction\s+sanitizeFtsQuery\b|\bconst\s+sanitizeFtsQuery\s*=/.test(text))
        problems.push(`${file}: re-declares sanitizeFtsQuery. Import it from lib/sql.ts.`)
      if (/\bconst\s+PRUNE_EVERY\s*=/.test(text))
        problems.push(`${file}: re-declares PRUNE_EVERY. Use pruneByCutoff from lib/sql.ts.`)
    }

    const targets: string[] = []
    const cleaned = stripComments(text)
    for (const match of cleaned.matchAll(LOCAL_IMPORT)) {
      const spec = match[1]!
      const resolved = resolveServerTarget(file, spec)
      if (!resolved) {
        if (/\.(?:js|ts)$/.test(spec) || !/\.[a-z0-9]+$/i.test(spec)) {
          problems.push(`${file}: unresolved relative server import "${spec}".`)
        }
        continue
      }
      targets.push(resolved)

      // Tier 0: env.ts, types.ts — zero local imports.
      if (TIER0_ZERO_LOCAL.has(file)) {
        problems.push(`${file}: must have zero local imports (found ${resolved}).`)
      }
      // Tier 1: lib/* — may only import lib/*.
      if (file.startsWith("apps/server/src/lib/") && !resolved.startsWith("apps/server/src/lib/")) {
        problems.push(`${file}: lib/ must only import lib/ (found ${resolved}).`)
      }
      // Tier 2: security/*, storage/* — may only import env.ts, types.ts, lib/*, or own directory.
      const tier2Dir = TIER2_DIRS.find((dir) => file.startsWith(dir))
      if (
        tier2Dir &&
        !TIER0_ZERO_LOCAL.has(resolved) &&
        !resolved.startsWith("apps/server/src/lib/") &&
        !resolved.startsWith(tier2Dir)
      ) {
        problems.push(`${file}: ${tier2Dir.replace("apps/server/src/", "")} may only import env.ts, types.ts, lib/*, or own directory (found ${resolved}).`)
      }
      // Tier 3: Domain dirs — must not import do/*, http/*, worker-env.ts, or index.ts.
      if (
        DOMAIN_DIRS.some((dir) => file.startsWith(dir)) &&
        (resolved.startsWith("apps/server/src/do/") ||
          resolved.startsWith("apps/server/src/http/") ||
          resolved === "apps/server/src/worker-env.ts" ||
          resolved === "apps/server/src/index.ts")
      ) {
        problems.push(`${file}: domain modules must not import ${resolved}. Inject callbacks or depend on env.ts/types.ts.`)
      }
      // Tier 4: do/* — must not import http/*, worker-env.ts, or index.ts.
      if (
        file.startsWith("apps/server/src/do/") &&
        (resolved.startsWith("apps/server/src/http/") ||
          resolved === "apps/server/src/worker-env.ts" ||
          resolved === "apps/server/src/index.ts")
      ) {
        problems.push(`${file}: do/ must not import ${resolved}.`)
      }
      // Tier 5: http/* — only index.ts and sibling http/* may import http/*.
      if (
        resolved.startsWith("apps/server/src/http/") &&
        file !== "apps/server/src/index.ts" &&
        !file.startsWith("apps/server/src/http/")
      ) {
        problems.push(`${file}: only index.ts and http/* may import ${resolved}.`)
      }
    }
    edges.set(file, targets)
  }

  const state = new Map<string, 1 | 2>()
  const stack: string[] = []
  const visit = (node: string) => {
    state.set(node, 1)
    stack.push(node)
    for (const next of edges.get(node) ?? []) {
      const s = state.get(next)
      if (s === 1) {
        const start = stack.indexOf(next)
        problems.push(`server import cycle: ${[...stack.slice(start), next].join(" -> ")}`)
      } else if (!s) {
        visit(next)
      }
    }
    stack.pop()
    state.set(node, 2)
  }
  for (const file of serverFiles) if (!state.get(file)) visit(file)
}

if (problems.length) {
  console.error(problems.join("\n"))
  process.exit(1)
}
console.log("structure: ok")
