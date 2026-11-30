/**
 * Vendor t3code's theme (apps/web/src/index.css at the pinned commit) into packages/tokens/t3/index.css, verbatim except
 * for the two lines Tock's entry already owns (the layer order and the tailwindcss import). Rerun after bumping T3_COMMIT.
 * Usage: bun packages/tokens/t3/sync.ts <path-to-t3code-checkout>
 */
import { execSync } from "node:child_process"
import { writeFileSync } from "node:fs"

export const T3_COMMIT = "f0a25747"
const repo = process.argv[2]
if (!repo) throw new Error("usage: sync.ts <t3code checkout>")
const source = execSync("git show " + T3_COMMIT + ":apps/web/src/index.css", { cwd: repo, maxBuffer: 1 << 26 }).toString()
const owned = [/^@layer theme, base, clerk, components, utilities;\n/m, /^@import "tailwindcss";\n/m]
let css = source
for (const line of owned) {
  if (!line.test(css)) throw new Error("t3code index.css changed shape: " + line)
  css = css.replace(line, "")
}
writeFileSync(new URL("./index.css", import.meta.url), "/* vendored from t3code@" + T3_COMMIT + " apps/web/src/index.css by packages/tokens/t3/sync.ts; do not edit, rerun the sync */\n" + css)
console.log("t3 theme: " + css.split("\n").length + " lines from t3code@" + T3_COMMIT)
