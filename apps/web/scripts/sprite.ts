import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * The icon sprite: Lucide (ISC) for every Tock icon name (icons/lucide.json maps one to the other), plus the brand logos
 * from icons/tock.json, for the names the app can draw: every icon referenced in src and the whole channel catalog (the
 * server picks a glyph at runtime). Symbols go into index.html at build and dev (vite.config.ts), off the JS critical path.
 * A line icon is a 1.75 stroke; a fill icon is the same shape filled; a channel ("duet") icon is the line icon tinted by its row.
 */
type Shape = { regular?: string; light?: string; fill?: string; region?: string }

const root = join(import.meta.dirname, "..")
const brands = JSON.parse(readFileSync(join(root, "icons/tock.json"), "utf8")) as Record<string, Shape>
const lucide = JSON.parse(readFileSync(join(root, "icons/lucide.json"), "utf8")) as Record<string, string>
const lucideDir = join(root, "node_modules/lucide-static/icons")
const inner = (name: string) =>
  readFileSync(join(lucideDir, name + ".svg"), "utf8").replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>[\s\S]*$/, "").replace(/<!--[\s\S]*?-->/g, "").trim()
/** The server's channel catalog, read from the protocol source: it is imported by vite.config too, which cannot load a TS package. */
const catalog = readFileSync(join(root, "../../packages/protocol/src/channels.ts"), "utf8").match(/export const CHANNEL_ICONS = \[([\s\S]*?)\] as const/)
if (!catalog) throw new Error("protocol CHANNEL_ICONS moved; update scripts/sprite.ts")
const CHANNEL_ICONS = [...catalog[1]!.matchAll(/"([a-z0-9-]+)"/g)].map((match) => match[1]!)

function sources(directory: string, out: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) sources(path, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path)
  }
  return out
}

/** Every name the source can pass to <Icon>: any literal in a file that imports the component, plus the channel catalog. */
function referenced(): { names: Set<string>; fills: Set<string> } {
  const names = new Set<string>(CHANNEL_ICONS)
  const fills = new Set<string>()
  for (const file of sources(join(root, "src"))) {
    const text = readFileSync(file, "utf8")
    if (!text.includes('from "~/components/ui/icon"')) continue
    for (const [, name] of text.matchAll(/"([a-z0-9-]+(?::fill)?)"/g)) (name!.endsWith(":fill") ? fills.add(name!.slice(0, -5)) : names.add(name!))
  }
  return { names, fills }
}

const { names: used, fills } = referenced()
const drawable = (name: string) => name in lucide || Boolean(brands[name]?.regular ?? brands[name]?.light)
const line = [...used].filter((name) => name !== "//" && drawable(name)).sort()
const duet = CHANNEL_ICONS.filter((name) => name in lucide).sort()
const fill = [...fills].filter((name) => name in lucide).sort()

const stroke = (body: string, filled = false) =>
  `<g ${filled ? 'fill="currentColor"' : 'style="fill:var(--icon-fill,none);fill-opacity:var(--icon-fill-opacity,1)"'} stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${body}</g>`
const symbol = (id: string, name: string, filled = false) =>
  name in lucide
    ? `<symbol id="i-${id}" viewBox="0 0 24 24">${stroke(inner(lucide[name]!), filled)}</symbol>`
    : `<symbol id="i-${id}" viewBox="0 0 256 256">${(brands[name]!.regular ?? brands[name]!.light)!}</symbol>`

/** ~10 critical first-paint chrome symbols kept inline in index.html so the shell paints with zero icon pop-in. */
export const CRITICAL_ICON_NAMES = [
  "sidebar-simple",
  "magnifying-glass",
  "dots-three",
  "layers",
  "plus",
  "arrow-up",
  "caret-down",
  "x",
  "device-mobile",
  "megaphone",
] as const

const criticalSet = new Set<string>(CRITICAL_ICON_NAMES)
const criticalLine = line.filter((name) => criticalSet.has(name))
const deferredLine = line.filter((name) => !criticalSet.has(name))

const criticalSymbols = criticalLine.map((name) => symbol(name, name))
const deferredSymbols = [...deferredLine.map((name) => symbol(name, name)), ...fill.map((name) => symbol(`${name}:fill`, name, true))]
const symbols = [...line.map((name) => symbol(name, name)), ...fill.map((name) => symbol(`${name}:fill`, name, true))]

const wrapSvg = (id: string, body: readonly string[]) =>
  `<svg id="${id}" aria-hidden="true" style="display:none" xmlns="http://www.w3.org/2000/svg">${body.join("")}</svg>`

/** The full sprite as one SVG (used by scripts/icons.ts and as the source of truth). */
export const sprite = wrapSvg("tock-sprite", symbols)

/** Inline critical chrome subset (~10 symbols, <1 KB gz) injected into index.html for instant first paint. */
export const criticalSprite = wrapSvg("tock-sprite-critical", criticalSymbols)

/** Deferred sprite (all remaining line + fill icons) emitted as an immutable hashed asset and fetched once off the critical path. */
export const deferredSprite = wrapSvg("tock-sprite-deferred", deferredSymbols)

/** Short content hash of the deferred sprite for immutable /assets/sprite-<hash>.svg caching. */
export const spriteHash = createHash("sha256").update(deferredSprite).digest("hex").slice(0, 8)

const union = (names: string[]) => names.map((name) => JSON.stringify(name)).join(" | ")
export const typesSource = `// generated by scripts/sprite.ts from icons/lucide.json and icons/tock.json: the names the app can draw.
export type LineName = ${union(line)}
export type DuetName = ${union(duet)}
export type FillName = ${union(fill)}
export type IconName = LineName | \`\${FillName}:fill\`
`

/** Names in the sprite, for the generator's own sanity check. */
export const iconNames = { line, duet, fill }
