/**
 * Build the frame inventory and the recipe catalog from extracted frames (<id>.els.json).
 * Every element is attributed to the Capy file that rendered it (nearest data-track-owner, self or ancestor) and so to a
 * Tock surface. A recipe is one distinct element shape inside a surface: tag + data-slot + class string. Each recipe
 * keeps its count, the frames it appears in, its computed style and sample text, so a component is ported from data.
 * Usage: bun packages/frames/catalog.ts <frames-dir>   writes <frames-dir>/catalog/{inventory.md,<surface>.json}
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { surfaceOf, surfaces } from "./surfaces"

type El = { i: number; p: number; tag: string; cls: string; data: Record<string, string>; text: string; box: [number, number, number, number]; s: number }
type Extract = { id: string; name: string; width: number; height: number; styles: Record<string, string>[]; els: El[] }
type Recipe = { key: string; tag: string; slot?: string; cls: string; count: number; frames: string[]; style: Record<string, string>; boxes: [number, number][]; texts: string[]; owners: string[] }

const root = process.argv[2]
if (!root) throw new Error("usage: catalog.ts <frames-dir>")
const out = join(root, "catalog")
mkdirSync(out, { recursive: true })

const recipes = new Map<string, Map<string, Recipe>>()
const inventory: string[] = []
const pageDirs = readdirSync(root).filter((d) => /^\d\d$/.test(d) && statSync(join(root, d)).isDirectory()).sort()
for (const page of pageDirs) {
  inventory.push("", "## Page " + page, "", "| frame | id | surfaces (elements) | verdict |", "|---|---|---|---|")
  const rows: string[] = []
  for (const file of readdirSync(join(root, page)).filter((f) => f.endsWith(".els.json"))) {
    const x = JSON.parse(readFileSync(join(root, page, file), "utf8")) as Extract
    const owner: (string | undefined)[] = []
    const hidden: boolean[] = []
    const perSurface = new Map<string, number>()
    for (const e of x.els) {
      const own = e.data["data-track-owner"]?.split("#")[0]
      owner[e.i] = own ?? (e.p >= 0 ? owner[e.p] : undefined)
      hidden[e.i] = (e.p >= 0 && hidden[e.p]) || x.styles[e.s]!["display"] === "none"
      if (hidden[e.i] || !owner[e.i]) continue
      const surface = surfaceOf(owner[e.i]!)?.id ?? "unmapped:" + owner[e.i]
      perSurface.set(surface, (perSurface.get(surface) ?? 0) + 1)
      if (surface === "out" || surface.startsWith("unmapped")) continue
      const slot = e.data["data-slot"]
      const key = e.tag + (slot ? "[" + slot + "]" : "") + " " + e.cls
      const bucket = recipes.get(surface) ?? new Map<string, Recipe>()
      recipes.set(surface, bucket)
      const r = bucket.get(key) ?? { key, tag: e.tag, slot, cls: e.cls, count: 0, frames: [], style: x.styles[e.s]!, boxes: [], texts: [], owners: [] }
      r.count++
      if (!r.frames.includes(x.id)) r.frames.push(x.id)
      if (r.boxes.length < 6) r.boxes.push([e.box[2], e.box[3]])
      if (e.text && r.texts.length < 4 && !r.texts.includes(e.text)) r.texts.push(e.text.slice(0, 80))
      if (!r.owners.includes(owner[e.i]!)) r.owners.push(owner[e.i]!)
      bucket.set(key, r)
    }
    const inScope = [...perSurface.keys()].filter((s) => s !== "out" && !s.startsWith("unmapped"))
    const verdict = inScope.some((s) => surfaces.find((d) => d.id === s)?.scope === "match") ? "match" : inScope.length ? "keep-layout" : "out of scope"
    const list = [...perSurface.entries()].sort((a, b) => b[1] - a[1]).map(([s, n]) => s + " " + n).join(", ")
    rows.push("| " + x.name.replace(/\|/g, "/") + " | " + x.id + " | " + list + " | " + verdict + " |")
  }
  inventory.push(...rows.sort())
}
writeFileSync(join(out, "inventory.md"), "# Frame inventory\n\nEach frame, the Tock surfaces its elements belong to (by Capy's data-track-owner), and whether Tock must match it." + inventory.join("\n") + "\n")
const summary: string[] = ["# Recipe catalog", "", "| surface | recipes | elements | frames |", "|---|---|---|---|"]
for (const [surface, bucket] of [...recipes.entries()].sort()) {
  const list = [...bucket.values()].sort((a, b) => b.count - a.count)
  writeFileSync(join(out, surface + ".json"), JSON.stringify(list, null, 1))
  const frames = new Set(list.flatMap((r) => r.frames))
  summary.push("| " + surface + " | " + list.length + " | " + list.reduce((n, r) => n + r.count, 0) + " | " + frames.size + " |")
}
writeFileSync(join(out, "README.md"), summary.join("\n") + "\n")
console.log(summary.join("\n"))
