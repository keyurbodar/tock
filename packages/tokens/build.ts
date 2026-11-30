import { readFileSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { colorAliases, legacyColorAliases, materialAliases } from "./t3/aliases"
import source from "./tokens.json" with { type: "json" }
import * as cds from "./cds"

type Tokens = typeof source
/** "{duet.bg}" points a token at the semantic colour layer: CSS gets var(--tds-duet-bg), tokens.ts the literal. */
const refs = /\{(\w+)\.([\w-]+)\}/g
const colors = source.color as unknown as Record<string, Record<string, string>>
const literal = (value: string): string => value.replace(refs, (_, group: string, key: string) => literal(colors[group]![key]!))
const deref = (value: unknown): unknown =>
  typeof value === "string" ? literal(value) : Array.isArray(value) ? value.map(deref) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, x]) => [k, deref(x)])) : value
const t: Tokens = source
const px = (n: number) => (n === 0 ? "0" : `${n}px`)
const rem = (n: number) => `${+(n / 16).toFixed(5)}rem`
const lines: string[] = []
const theme: string[] = []
const v = (name: string, value: string | number) => lines.push(`  --tds-${name}: ${String(value).replace(refs, "var(--tds-$1-$2)")};`)
const th = (name: string, value: string) => theme.push(`  --${name}: ${value};`)

const colorNames = new Set<string>()
const color = (tailwind: string, cssVar: string) => {
  if (colorNames.has(tailwind)) throw new Error(`duplicate colour token ${tailwind}`)
  colorNames.add(tailwind)
  th(`color-${tailwind}`, `var(--tds-${cssVar})`)
}

for (const [k, val] of Object.entries(t.color.duet)) { v(`duet-${k}`, val); color(`duet-${k}`, `duet-${k}`) }
for (const [k, val] of Object.entries(t.color.surface)) { v(`surface-${k}`, val); color(k, `surface-${k}`) }
for (const [k, val] of Object.entries(t.color.text)) {
  v(`text-${k}`, val)
  color(k in t.color.surface || k in t.color.accent ? `on-${k}` : k, `text-${k}`)
}
for (const [k, val] of Object.entries(t.color.accent)) { v(`accent-${k}`, val); color(k, `accent-${k}`) }
for (const [k, val] of Object.entries(t.color.status)) { v(`status-${k}`, val); color(k, `status-${k}`) }
for (const [k, val] of Object.entries(t.color.wash)) { v(`wash-${k}`, val); color(`wash-${k}`, `wash-${k}`) }
for (const [k, val] of Object.entries(t.color.swipe)) { v(`swipe-${k}`, val); color(`swipe-${k}`, `swipe-${k}`) }
for (const [k, val] of Object.entries(t.color.overlay)) { v(`overlay-${k}`, val); color(k, `overlay-${k}`) }
for (const [k, val] of Object.entries(t.color.code)) { v(`code-${k}`, val); color(`code-${k}`, `code-${k}`) }
for (const [k, val] of Object.entries(t.color.hue)) { v(`hue-${k}`, val); color(`hue-${k}`, `hue-${k}`) }
for (const [k, val] of Object.entries(t.color.chip)) { v(`chip-${k}`, val); color(`chip-${k}`, `chip-${k}`) }
for (const [k, val] of Object.entries(t.color.mention)) { v(`mention-${k}`, val); color(`mention-${k}`, `mention-${k}`) }
// Visual series: eight chart slots, strong enough for a 1.5px line, and dark when a tile wears them at .12 to .3.
for (const [k, val] of Object.entries(t.color.chart)) v("chart-" + k, val)
th("color-transparent", "transparent")
th("color-current", "currentColor")

const m = t.material
v("glass-fill", m.glass.fill); v("glass-fill-on", m.glass["fill-on"]); v("glass-shadow", m.glass.shadow)
v("over-fill", m.over.fill); v("over-blur", m.over.blur); v("over-saturate", m.over.saturate); v("over-shadow", m.over.shadow)
v("cap-fill", m.cap.fill); v("cap-shadow", m.cap.shadow); v("cap-lift", m.cap.lift)
v("key-fill", m.key.fill); v("key-shadow", m.key.shadow)
v("key-cream-fill", m["key-cream"].fill); v("key-cream-shadow", m["key-cream"].shadow)
v("focus-outline", m.focus.outline)
for (const [k, val] of Object.entries(m.raise)) v(`raise-${k}`, val)
for (const [k, val] of Object.entries(m.backdrop)) v(`backdrop-${k}`, val)
for (const [k, val] of Object.entries(m.lift)) v(`lift-${k}`, val)
for (const [k, val] of Object.entries(m.tip)) v(`tip-${k}`, val)
v("veil-blur", m.veil.blur); v("veil-saturate", m.veil.saturate)
v("pill-blur", m.pill.blur); v("pill-saturate", m.pill.saturate)
for (const [k, val] of Object.entries(m.followup)) v(`followup-${k}`, val)
for (const [k, val] of Object.entries(m.ring)) { v(`ring-${k}`, val); th(`shadow-ring-${k}`, `var(--tds-ring-${k})`) }
for (const [k, val] of Object.entries(t.optical)) if (typeof val === "number") v(`optical-${k}`, px(val))
color("glass", "glass-fill"); color("glass-on", "glass-fill-on"); color("over", "over-fill")
for (const [name, cssVar] of [["glass", "glass-shadow"], ["over", "over-shadow"], ["cap", "cap-shadow"], ["cap-lift", "cap-lift"], ["key", "key-shadow"], ["cream", "key-cream-shadow"], ["ghost", "lift-ghost"], ["media", "lift-media"], ["fan", "lift-fan"], ["remove", "lift-remove"]] as const)
  th(`shadow-${name}`, `var(--tds-${cssVar})`)

v("font-sans", t.font.sans); v("font-mono", t.font.mono); v("font-round", String(t.font.round)); v("font-opsz", String(t.font.opsz))
th("font-sans", "var(--tds-font-sans)"); th("font-mono", "var(--tds-font-mono)")
for (const [k, w] of Object.entries(t.weight)) { v(`weight-${k}`, w); th(`font-weight-${k}`, `var(--tds-weight-${k})`) }
for (const [role, [size, lh, weight, tracking]] of Object.entries(t.type) as [string, [number, number, number, string]][]) {
  v(`type-${role}-size`, rem(size)); v(`type-${role}-leading`, px(lh)); v(`type-${role}-lh`, `calc(${lh} / ${size})`); v(`type-${role}-weight`, weight); v(`type-${role}-tracking`, tracking)
  th(`text-${role}`, `var(--tds-type-${role}-size)`)
  th(`text-${role}--line-height`, `var(--tds-type-${role}-lh)`)
  th(`text-${role}--letter-spacing`, `var(--tds-type-${role}-tracking)`)
  th(`text-${role}--font-weight`, `var(--tds-type-${role}-weight)`)
}

for (const n of t.space) v(`space-${n}`, px(n))
th("spacing-full", "100%")
const textBox = new Set<string>(t["text-box"])
for (const [k, n] of Object.entries(t.size)) { v(`size-${k}`, textBox.has(k) ? rem(n) : px(n)); th(`spacing-${k}`, `var(--tds-size-${k})`) }
for (const [k, n] of Object.entries(t.radius)) { v(`radius-${k}`, k === "pill" ? "9999px" : typeof n === "number" ? px(n) : n); th(`radius-${k}`, `var(--tds-radius-${k})`) }

for (const [k, c] of Object.entries(t.motion.curve)) { v(`ease-${k}`, c); th(`ease-${k}`, `var(--tds-ease-${k})`) }
for (const [k, d] of Object.entries(t.motion.duration)) v(`dur-${k}`, `${d}ms`)
v("press", t.motion.press); v("press-row", t.motion["press-row"]); v("press-tight", t.motion["press-tight"]); v("stagger", `${t.motion.stagger}ms`)
for (const [k, b] of Object.entries(t.motion.blur)) { v(`blur-${k}`, b); th(`blur-${k}`, `var(--tds-blur-${k})`) }
th("blur-over", "var(--tds-over-blur)"); th("blur-veil", "var(--tds-veil-blur)")
for (const [k, z] of Object.entries(t.z)) v(`z-${k}`, z)
for (const [k, s] of Object.entries(t.icon)) v(`icon-${k}`, k === "weight-boost" || k.startsWith("stroke-") ? s : px(s))

th("breakpoint-md", "48rem"); th("breakpoint-lg", "64rem"); th("breakpoint-xl", "80rem")
th("animate-shimmer", "tds-shimmer var(--tds-dur-loop) linear infinite")
th("animate-breathe", "tds-breathe var(--tds-dur-loop) ease-in-out infinite")
th("animate-spin", "tds-spin var(--tds-dur-spin) linear infinite")

const banner = "/* generated by packages/tokens/build.ts from tokens.json, do not edit */\n"
const css = `${banner}:root {\n${lines.join("\n")}\n}\n`
const utilities = Object.keys(t.motion.duration).map((k) => `@utility duration-${k} {\n  transition-duration: var(--tds-dur-${k});\n}`)
// Theme: t3code's (t3/index.css, vendored by t3/sync.ts) and Tailwind's defaults own every name they define. Tock emits
// only names neither defines: the bridge aliases (t3/aliases.ts) for CDS names @tock/ui still uses, Tock's own palettes
// and behaviour scales (durations, z, named control sizes). A collision is dropped here and fails packages/lint/check.ts.
const definedIn = (file: string) => new Set([...readFileSync(new URL(file, import.meta.url), "utf8").matchAll(/(?:^|[\s{;])--([a-z0-9-]+)\s*:/g)].map((m) => m[1]!))
export const owned = new Set([...definedIn("./t3/index.css"), ...definedIn("../../apps/web/node_modules/tailwindcss/theme.css")])
const group = (prefix: string, values: Record<string, string>) => Object.entries(values).map(([k, val]) => [k === "" ? prefix : prefix + "-" + k, val] as const)
const tockTheme = [
  ...group("color", colorAliases), ...group("color", Object.fromEntries(Object.entries(cds.color).filter(([k]) => /^(chart-|code-)/.test(k)))),
  ...group("spacing", cds.spacing), ...group("text", cds.text), ...group("leading", cds.leading), ...group("radius", cds.radius),
  ...group("ease", cds.ease), ...group("duration", cds.duration), ...group("shadow", cds.shadow), ...group("z", cds.z),
].filter(([name]) => !owned.has(name))
const tockNames = new Set(tockTheme.map(([name]) => name))
const legacyTheme = theme.filter((line) => {
  const name = line.trim().split(":")[0]!.slice(2)
  return !owned.has(name) && !tockNames.has(name)
})
const collisions = theme.length - legacyTheme.length
utilities.push(...Object.entries(materialAliases).map(([name, util]) => "@utility material-" + name + " {\n  @apply " + util + ";\n}"))
const legacyColors = ":root {\n" + Object.entries(legacyColorAliases).map(([k, val]) => "  --tds-" + k + ": " + val + ";").join("\n") + "\n}\n"
const themeCss = banner + "@theme inline {\n" + legacyTheme.join("\n") + "\n" + tockTheme.map(([k, val]) => "  --" + k + ": " + val + ";").join("\n") + "\n}\n" + utilities.join("\n") + "\n"
const ts = `${banner.replace("/*", "//").replace(" */", "")}export const tokens = ${JSON.stringify(deref(t), null, 2)} as const\n\nexport type Tokens = typeof tokens\nexport type Duration = keyof Tokens["motion"]["duration"]\nexport type Curve = keyof Tokens["motion"]["curve"]\nexport type Spring = keyof Tokens["motion"]["spring"]\nexport const duration = (name: Duration): number => tokens.motion.duration[name]\nexport const curve = (name: Curve): string => tokens.motion.curve[name]\nexport const spring = (name: Spring) => tokens.motion.spring[name]\nexport const cssVar = (name: string) => \`var(--tds-\${name})\`\n`

await mkdir(new URL("./dist/", import.meta.url), { recursive: true })
await writeFile(new URL("./dist/tokens.css", import.meta.url), css + legacyColors)
await writeFile(new URL("./dist/theme.css", import.meta.url), themeCss)
await writeFile(new URL("./dist/tokens.ts", import.meta.url), ts)
console.log("tokens: t3code theme + " + tockTheme.length + " Tock keys; legacy " + lines.length + " custom properties, " + legacyTheme.length + " theme keys (" + collisions + " owned by t3code/Tailwind)")
