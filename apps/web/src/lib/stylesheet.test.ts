import { describe, expect, it } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const src = join(import.meta.dir, "..")
const sources = readdirSync(src, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx"))
  .map((file) => readFileSync(join(src, file), "utf8"))
  .join("\n")
const tokens = readFileSync(join(src, "tokens.css"), "utf8")
const stylesheets = readFileSync(join(src, "index.css"), "utf8") + tokens
const unique = (values: Iterable<string>) => [...new Set(values)].sort()

describe("stylesheet coverage", () => {
  it("styles every tk-* class a component renders", () => {
    const used = unique([...sources.matchAll(/(?<!-)\btk-[a-z0-9-]+/g)].map(([name]) => name))
    expect(used.filter((name) => !new RegExp("\\." + name + "(?![\\w-])").test(stylesheets))).toEqual([])
  })

  it("paints only with tokens, properties the component sets, or a fallback", () => {
    const painted = unique([...sources.matchAll(/\b(?:bg|text|border|fill|stroke|ring|outline)-\[var\((--[\w-]+)\)/g)].map(([, name]) => name!))
    expect(painted.filter((name) => !tokens.includes(name + ":") && !sources.includes("[" + name + ":"))).toEqual([])
  })
})
