/**
 * Decompose harvested frames into data: render each frame's HTML in headless Chromium at its own size and record every
 * element's slot, data attributes, classes, own text, box and computed style (deduped into a style table per frame).
 * Usage: bun packages/frames/extract.ts <frames-dir> [page-prefix...]   writes <id>.els.json beside each frame.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright-core"

const [root = "", ...only] = process.argv.slice(2)
if (!root) throw new Error("usage: extract.ts <frames-dir> [page...]")
const SHELL = process.env.CHROMIUM ?? join(process.env.HOME ?? "", ".cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell")

/** The computed properties a surface spec compares; everything else follows from these or from the classes. */
export const PROPS = [
  "display", "position", "top", "right", "bottom", "left", "z-index", "flex-direction", "flex-wrap", "align-items", "justify-content",
  "gap", "row-gap", "column-gap", "flex-grow", "flex-shrink", "flex-basis", "grid-template-columns",
  "padding-top", "padding-right", "padding-bottom", "padding-left", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "width", "height", "min-width", "max-width", "min-height", "max-height", "box-sizing", "overflow-x", "overflow-y",
  "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "text-align", "text-transform",
  "text-decoration-line", "text-overflow", "white-space", "font-variant-numeric", "color", "background-color", "background-image",
  "border-top-width", "border-top-style", "border-top-color", "border-right-width", "border-bottom-width", "border-bottom-color",
  "border-left-width", "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius",
  "box-shadow", "outline-style", "outline-color", "outline-width", "outline-offset", "opacity", "visibility", "backdrop-filter", "filter",
  "transform", "translate", "scale", "transition-property", "transition-duration", "transition-timing-function", "transition-delay",
  "animation-name", "animation-duration", "animation-timing-function", "cursor", "pointer-events", "user-select", "mask-image",
] as const

const pages = readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory() && /^\d\d$/.test(d) && (only.length === 0 || only.includes(d)))
const browser = await chromium.launch({ executablePath: SHELL, args: ["--no-sandbox", "--font-render-hinting=none"] })
let done = 0
for (const page of pages) {
  const dir = join(root, page)
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".html"))) {
    const id = file.slice(0, -5)
    const out = join(dir, id + ".els.json")
    if (existsSync(out) && statSync(out).mtimeMs > statSync(join(dir, file)).mtimeMs) continue
    const meta = JSON.parse(readFileSync(join(dir, id + ".json"), "utf8")) as { width: number; height: number; name: string }
    const tab = await browser.newPage({ viewport: { width: meta.width, height: meta.height }, deviceScaleFactor: 1, colorScheme: "dark" })
    await tab.setContent(readFileSync(join(dir, file), "utf8"), { waitUntil: "load", timeout: 60_000 }).catch(() => {})
    await tab.evaluate(() => document.fonts.ready)
    const data = await tab.evaluate((props) => {
      const styles: Record<string, string>[] = []
      const keyOf = new Map<string, number>()
      const els: unknown[] = []
      const index = new Map<Element, number>()
      for (const el of document.body.querySelectorAll("*")) {
        if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue
        const cs = getComputedStyle(el)
        const st: Record<string, string> = {}
        for (const p of props) st[p] = cs.getPropertyValue(p)
        const k = JSON.stringify(st)
        let si = keyOf.get(k)
        if (si === undefined) { si = styles.length; styles.push(st); keyOf.set(k, si) }
        const r = el.getBoundingClientRect()
        const data: Record<string, string> = {}
        for (const a of el.attributes) if (a.name.startsWith("data-") || a.name === "role" || a.name.startsWith("aria-")) data[a.name] = a.value
        let text = ""
        for (const n of el.childNodes) if (n.nodeType === 3) text += n.textContent
        index.set(el, els.length)
        els.push({
          i: els.length, p: el.parentElement ? (index.get(el.parentElement) ?? -1) : -1, tag: el.tagName.toLowerCase(),
          cls: el.getAttribute("class") ?? "", data, text: text.replace(/\s+/g, " ").trim(),
          box: [Math.round(r.x * 100) / 100, Math.round(r.y * 100) / 100, Math.round(r.width * 100) / 100, Math.round(r.height * 100) / 100], s: si,
        })
      }
      const vars: Record<string, string> = {}
      const rootStyle = getComputedStyle(document.querySelector(".cds-root") ?? document.documentElement)
      for (const sheet of document.styleSheets) {
        try { for (const rule of sheet.cssRules) if (rule instanceof CSSStyleRule) for (const p of rule.style) if (p.startsWith("--") && !(p in vars)) vars[p] = rootStyle.getPropertyValue(p).trim() } catch {}
      }
      return { styles, els, vars }
    }, [...PROPS])
    writeFileSync(out, JSON.stringify({ id, name: meta.name, width: meta.width, height: meta.height, ...data }))
    await tab.close()
    done++
    if (done % 10 === 0) console.log("extracted", done)
  }
}
await browser.close()
console.log("extracted total", done)
