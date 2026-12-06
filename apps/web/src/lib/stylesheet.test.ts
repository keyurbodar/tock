import { describe, expect, it } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { cn, themeScales } from "./utils"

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

describe("class merging", () => {
  const names = (prefix: string) => unique([...tokens.matchAll(new RegExp("--" + prefix + "-([\\w-]+?)\\s*:", "g"))].map(([, name]) => name!).filter((name) => !name.includes("--")))
  it("groups exactly the scales tokens.css defines", () => {
    expect(unique(themeScales.text)).toEqual(names("text").filter((name) => !name.startsWith("color-")))
    expect(unique(themeScales.radius)).toEqual(names("radius"))
    expect(unique(themeScales.shadow)).toEqual(names("shadow"))
    expect(unique(themeScales.ease)).toEqual(names("ease"))
    expect(unique(themeScales["font-weight"])).toEqual(names("font-weight"))
    expect(unique(themeScales.font)).toEqual(names("font").filter((name) => !name.startsWith("weight")))
  })
  it("lets the later size win and keeps a colour beside it", () => {
    expect(cn("text-caption", "text-body")).toBe("text-body")
    expect(cn("text-footnote", "text-secondary")).toBe("text-footnote text-secondary")
  })
})
