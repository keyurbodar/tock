import { expect, test } from "bun:test"
import source from "./tokens.json" with { type: "json" }
import { color, material } from "./cds"

/** Each CDS slot pinned to the Tock token it took its value from (tokens.json as of 2b01d8a, before the CDS move). */
const from: Record<string, string> = {
  background: "duet.bg", chrome: "duet.bg", panel: "duet.card-top", card: "duet.raised", "card-hover": "duet.select", popover: "material.over.fill",
  "popover-hover": "overlay.item-on", input: "duet.raised", button: "duet.raised", "button-hover": "duet.select", secondary: "overlay.chip",
  "secondary-hover": "overlay.fill-10", section: "overlay.hover", muted: "surface.raise", "composer-ground": "duet.raised", foreground: "duet.t1",
  "muted-foreground-1": "duet.t-row", "muted-foreground-2": "duet.t3", "muted-foreground-3": "duet.edge-lit", "tab-inactive-foreground": "duet.t2",
  "tab-hover-foreground": "duet.t-hover", "segmented-foreground": "duet.t2", "icon-muted": "duet.t3", "text-link": "duet.link", "border-1": "overlay.hairline",
  "border-2": "duet.edge-focus", "border-3": "overlay.fill-14", inverse: "duet.t1", "inverse-hover": "duet.t-hover", "inverse-text": "duet.bg",
  overlay: "material.backdrop.scrim", "overlay-media": "material.backdrop.scrim-media", primary: "duet.accent", "primary-ink": "duet.accent",
  "primary-soft": "wash.rose", "primary-soft-hover": "accent.rose-22", "primary-foreground": "text.on-rose", ring: "material.focus.outline", "shader-ink": "duet.link",
  destructive: "status.failed", "destructive-soft": "wash.failed", "destructive-soft-hover": "wash.failed-16", warning: "status.needs", "warning-fg": "status.needs",
  "warning-subtle": "wash.needs-10", success: "status.done", info: "status.working", complete: "status.thinking", attention: "status.needs", progress: "status.working",
  purple: "hue.violet", pink: "hue.pink", orange: "hue.sand", lime: "hue.sage", "diff-add": "status.done", "diff-del": "status.failed", "diff-add-wash": "wash.diff-add",
  "diff-del-wash": "wash.diff-del", "diff-add-emphasis": "wash.done-16", "diff-del-emphasis": "wash.failed-16", "chart-other": "duet.edge-lit",
  "muted-foreground": "duet.t2", "title-foreground": "duet.t-hover", "foreground-soft": "text.tx2", placeholder: "duet.sys", "border-soft": "duet.edge",
  "row-hover": "duet.hover", select: "duet.select", "primary-ground": "duet.mine", "primary-ground-foreground": "duet.mine-text",
  "peek-line": "overlay.fill-8", "peek-line-me": "accent.me-peek",
}

const tree = source as unknown as { color: Record<string, Record<string, string>>; material: Record<string, Record<string, string>> }
function resolve(path: string): string {
  const [group, ...rest] = path.split(".")
  const raw = group === "material" ? tree.material[rest[0]!]![rest[1]!]! : tree.color[group!]![rest.join(".")]!
  const ref = /^\{(\w+)\.([\w-]+)\}$/.exec(raw)
  return ref ? resolve(ref[1] + "." + ref[2]) : raw
}

test("every CDS colour slot holds Tock's old value", () => {
  for (const [slot, path] of Object.entries(from)) expect([slot, color[slot as keyof typeof color]]).toEqual([slot, resolve(path)])
})

test("no colour slot is left unpinned except Tock's own palettes", () => {
  const free = /^(white|black|overlay-fg|destructive-foreground|card-hairline|highlight-top|chart-\d|code-)/
  expect(Object.keys(color).filter((k) => !(k in from) && !free.test(k))).toEqual([])
})

test("materials are Tock's", () => {
  expect(material.over.fill).toBe(resolve("material.over.fill"))
  expect(material.over.blur).toBe(resolve("material.over.blur"))
  expect(material.over.saturate).toBe(resolve("material.over.saturate"))
  expect(material.over.shadow).toBe(resolve("material.over.shadow"))
  expect(material.backdrop.fill).toBe(resolve("material.backdrop.scrim"))
  expect(material.backdrop.blur).toBe(resolve("material.backdrop.blur"))
  expect(material.tip.fill).toBe(resolve("material.tip.fill"))
  expect(material.glass.fill).toBe(resolve("material.glass.fill"))
})
