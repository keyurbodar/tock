/**
 * Vendor t3code's apps/web/src/index.css into apps/web/src/index.css, where t3code keeps it. Two deviations, both
 * mechanical: the layer order gains ui-sdk's layer first (ui-sdk ships its own component layer), and every built-in
 * alternate theme (html[data-theme-id=...]) and every rule for a t3code feature Tock does not ship (prune-t3-css.ts) is
 * dropped. Everything after
 * the TOCK marker is Tock's and survives a resync. Rerun after bumping T3_COMMIT:
 *   bun apps/web/scripts/sync-t3-theme.ts <path-to-t3code-checkout>
 */
import { execSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { prune } from "./prune-t3-css"

export const T3_COMMIT = "f0a25747"
export const TOCK_MARKER = "/* ── TOCK ──"
const repo = process.argv[2]
if (!repo) throw new Error("usage: sync-t3-theme.ts <t3code checkout>")
const target = new URL("../src/index.css", import.meta.url)
const source = execSync("git show " + T3_COMMIT + ":apps/web/src/index.css", { cwd: repo, maxBuffer: 1 << 26 }).toString()
const layer = /^@layer theme, base, clerk, components, utilities;$/m
if (!layer.test(source)) throw new Error("t3code index.css changed its layer order")
let css = source.replace(layer, "@layer ui-sdk, theme, base, clerk, components, utilities;")

function dropThemes(text: string): string {
  let out = ""
  let i = 0
  while (i < text.length) {
    const hit = text.indexOf("data-theme-id", i)
    if (hit < 0) break
    const open = text.indexOf("{", hit)
    const preludeStart = Math.max(text.lastIndexOf("}", hit), text.lastIndexOf("{", hit), text.lastIndexOf(";", hit)) + 1
    if (open < 0 || text.slice(hit, open).includes("}") || text.slice(hit, open).includes(";")) {
      out += text.slice(i, hit + 1)
      i = hit + 1
      continue
    }
    let depth = 0
    let end = open
    for (; end < text.length; end++) {
      if (text[end] === "{") depth++
      else if (text[end] === "}" && --depth === 0) break
    }
    out += text.slice(i, preludeStart)
    i = end + 1
  }
  return out + text.slice(i)
}
css = prune(dropThemes(css))
const existing = existsSync(target) ? readFileSync(target, "utf8") : ""
const tail = existing.includes(TOCK_MARKER) ? existing.slice(existing.indexOf(TOCK_MARKER)) : TOCK_MARKER + " Tock-only rules below; the sync keeps them. ── */\n"
writeFileSync(target, "/* vendored from t3code@" + T3_COMMIT + " apps/web/src/index.css by apps/web/scripts/sync-t3-theme.ts; edit only below the TOCK marker */\n" + css.trimEnd() + "\n\n" + tail)
console.log("t3 theme: " + css.split("\n").length + " lines from t3code@" + T3_COMMIT)
