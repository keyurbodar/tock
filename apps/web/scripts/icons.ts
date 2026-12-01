import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

/**
 * Builds the icon sprite from the Tock icons (a Phosphor fork on a 256 box, mostly filled outline paths).
 * Only the shapes listed here ship, vendored in ../icons/tock.json. To add an icon, list it and re-vendor from the
 * full library: `bun scripts/icons.ts --from <tock-icons>/tock-icons-data.js`.
 */

// Chrome: regular weight in currentColor. Symbol id is the bare name.
const line = [
  "chat-circle", "folder-simple", "bell", "keyboard", "gear-six", "magnifying-glass", "note-pencil", "plus", "export", "arrow-up", "arrow-down",
  "stop", "minus", "dots-three", "archive", "trash", "push-pin", "push-pin-slash", "pencil-simple", "circle", "bell-slash", "link-simple", "x",
  "check", "warning-circle", "hand", "arrow-counter-clockwise", "paperclip", "image", "file", "file-pdf", "file-text", "file-audio",
  "download-simple", "copy", "arrow-u-down-left", "arrow-square-out", "prohibit", "wifi-slash",
  "caret-down", "caret-up", "caret-right", "caret-left", "arrow-right", "globe", "terminal-window", "code", "brain", "browser", "cloud", "key",
  "plug", "clock", "lightning", "calendar-check", "sparkle", "arrow-clockwise", "camera", "clipboard-text", "github-logo", "notion-logo",
  "google-drive-logo", "hash", "at", "command", "eye", "question", "play", "pause", "broom", "palette", "airplane-tilt", "chart-line-up",
  "currency-dollar", "git-branch", "plugs-connected", "paper-plane-tilt", "bookmark-simple", "smiley",
  "arrow-bend-up-left", "quotes",
  // t3code's GitHub alert and sidebar status glyphs, from Phosphor regular (@phosphor-icons/core assets).
  "info", "lightbulb", "chat-centered-text", "warning", "warning-octagon", "star", "circle-dashed", "shield",
  // t3code's work log (Tock glyphs for its tool icons).
  "wrench",
  // The Duet chrome set (duet-spec §4).
  "sidebar-simple", "funnel-simple", "envelope-simple", "calendar-blank", "paint-brush", "device-mobile", "megaphone-simple", "list-checks",
  "files", "arrow-elbow-down-left", "microphone", "lock-simple", "check-circle", "chart-bar",
]
// Selected state (the rail) and solid glyphs: `name:fill`.
const fill = ["chat-circle", "folder-simple", "bell", "play"]
// Duet: the regular line (the text stroke, as in Duet) over its filled region; hand-drawn strokes keep their light line, which takes currentColor at reduced opacity. `name:duotone`.
const duet = [
  "chat-circle", "lightning", "sparkle", "file-text", "image", "file-pdf", "file-doc", "file-xls", "file-ppt", "file-zip", "file-code", "file-audio",
  "file-video", "code", "calendar-check", "chart-line-up", "hash", "globe", "broom", "currency-dollar", "airplane-tilt", "palette",
  // Duet channels (duet-spec §2).
  "content", "envelope-simple", "calendar-blank", "paint-brush", "magnifying-glass",
]
// Phosphor names the Tock set lacks, mapped to the closest Tock icon.
const alias: Record<string, string> = {}

type Weight = "thin" | "light" | "regular" | "bold"
type Tock = { w: Record<Weight, string[]>; u: string[]; f: string[] | "bold"; x?: Record<Weight, string> }
/** Ready-to-use symbol markup per part. */
type Shape = { regular?: string; light?: string; fill?: string; region?: string }

const vendored = new URL("../icons/tock.json", import.meta.url)
const from = process.argv.indexOf("--from")
let lib: Record<string, Shape>

if (from > 0) {
  // The library is a browser script that assigns window.TOCK_ICON_DATA.
  const g = globalThis as unknown as { window: unknown; TOCK_ICON_DATA: Record<string, Tock> }
  g.window = g
  // The library is either the full browser script or an ES module exporting the same data (vendor/tock-icons/data.js).
  const mod = (await import(resolve(process.argv[from + 1]!))) as { default?: Record<string, Tock> }
  const data = g.TOCK_ICON_DATA ?? mod.default ?? {}
  const get = (name: string) => {
    const icon = data[alias[name] ?? name]
    if (!icon) throw new Error(`no Tock icon "${name}"; add it to alias`)
    return icon
  }
  const paths = (d: string[], attrs = "") => d.map((p) => `<path${attrs} d="${p}"/>`).join("")
  // A few hand-drawn icons (content) are strokes with their own widths rather than filled outlines.
  const weight = (icon: Tock, w: Weight) =>
    icon.x ? `<g fill="none" stroke="currentColor" stroke-linejoin="round">${icon.x[w]}</g>` : paths(icon.w[w])
  // Shapes already vendored stay; only the ones missing come from the library.
  lib = JSON.parse(await readFile(vendored, "utf8")) as Record<string, Shape>
  for (const n of line) if (!lib[n]?.regular) (lib[n] ??= {}).regular = weight(get(n), "regular")
  for (const n of fill)
    if (!lib[n]?.fill) {
      const icon = get(n)
      ;(lib[n] ??= {}).fill = paths(icon.f === "bold" ? icon.w.bold : icon.f)
    }
  // Document selectors can't reach into <use> clones, but custom properties inherit: set --icon-duet to retune.
  for (const n of duet)
    if (!lib[n]?.region) Object.assign((lib[n] ??= {}), { light: weight(get(n), "light"), region: paths(get(n).u, ' class="d" style="opacity:var(--icon-duet,.3)"') })
  const sorted = Object.fromEntries(Object.keys(lib).sort().map((n) => [n, lib[n]]))
  await writeFile(vendored, `${JSON.stringify({ "//": "Tock icons, forked from Phosphor Icons (MIT). Generated by scripts/icons.ts --from.", ...sorted }, null, 1)}\n`)
} else lib = JSON.parse(await readFile(vendored, "utf8"))

const part = (name: string, key: keyof Shape) => {
  const markup = lib[name]?.[key]
  if (!markup) throw new Error(`"${name}" (${key}) is not vendored; run with --from`)
  return markup
}
const symbol = (id: string, body: string) => `<symbol id="i-${id}" viewBox="0 0 256 256">${body}</symbol>`
const symbols = [
  ...line.map((n) => symbol(n, part(n, "regular"))),
  ...fill.map((n) => symbol(`${n}:fill`, part(n, "fill"))),
  ...duet.map((n) => symbol(`${n}:duotone`, part(n, "region") + (lib[n]?.regular ?? part(n, "light")))),
]
const union = (names: string[]) => names.map((n) => JSON.stringify(n)).join(" | ")
const sprite = `<svg xmlns="http://www.w3.org/2000/svg" style="display:none">${symbols.join("")}</svg>`

const out = `// generated by packages/ui/scripts/icons.ts, do not edit
export const sprite = ${JSON.stringify(sprite)}
export type LineName = ${union(line)}
export type FillName = ${union(fill)}
export type DuetName = ${union(duet)}
export type IconName = LineName | \`\${FillName}:fill\` | \`\${DuetName}:duotone\`
`
await writeFile(new URL("../src/components/ui/icons.gen.ts", import.meta.url), out)
console.log(`icons: ${symbols.length} symbols, sprite ${sprite.length} bytes`)
