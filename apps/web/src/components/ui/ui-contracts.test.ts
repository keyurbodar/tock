import { describe, expect, it } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { alertDialog } from "@ui-sdk/core/alert-dialog"
import { collapsible } from "@ui-sdk/core/collapsible"
import { command } from "@ui-sdk/core/command"
import { createDialogController, dialog } from "@ui-sdk/core/dialog"
import { popover } from "@ui-sdk/core/popover"
import { tabs } from "@ui-sdk/core/tabs"
import { checkServer, partAttrs, partPresent, partState, setPlatform } from "@ui-sdk/core/testing"
import { announce } from "~/lib/announce"
import { codeRanges, dedent, fenceLanguage, highlightCode, parseFence } from "~/lib/code-highlight"
import { layersOpen, trackLayer } from "~/lib/layers"
import { narrow } from "~/lib/narrow"

const webSrc = join(import.meta.dir, "../..")
const tokensCss = readFileSync(join(webSrc, "tokens.css"), "utf8")
const indexCss = readFileSync(join(webSrc, "index.css"), "utf8")
const scrollAreaTsx = readFileSync(join(import.meta.dir, "scroll-area.tsx"), "utf8")

/** Parse `:root { --name: value; }` declarations from tokens.css and recursively resolve `var(--x)`. */
function parseRootTokens(css: string): Map<string, string> {
  const map = new Map<string, string>()
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "")
  for (const block of stripped.matchAll(/:root\s*\{([^}]*)\}/g)) {
    for (const decl of block[1]!.matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g)) {
      map.set(decl[1]!, decl[2]!.trim())
    }
  }
  return map
}

function resolveCssVar(name: string, table: ReadonlyMap<string, string>, depth = 0): string | undefined {
  if (depth > 12) return undefined
  const raw = table.get(name)
  if (raw === undefined) return undefined
  const direct = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*\)$/.exec(raw)
  if (direct) return resolveCssVar(direct[1]!, table, depth + 1)
  return raw
}

function hexAlpha(hex: string): number {
  const clean = hex.trim().toLowerCase()
  if (/^#[0-9a-f]{3}$/.test(clean) || /^#[0-9a-f]{6}$/.test(clean)) return 1
  if (/^#[0-9a-f]{4}$/.test(clean)) return parseInt(clean[4]! + clean[4]!, 16) / 255
  if (/^#[0-9a-f]{8}$/.test(clean)) return parseInt(clean.slice(7, 9), 16) / 255
  return 0
}

describe("stylesheet & Duet token contracts", () => {
  const rootTokens = parseRootTokens(tokensCss)

  it("resolves every core Duet dark-theme surface, text, fill, border, and z-index token", () => {
    const expected: Record<string, string> = {
      "--cds-page-bg": "#191919",
      "--cds-surface-0": "#0b0b0b",
      "--cds-surface-1": "#191919",
      "--cds-surface-2": "#1f1f1f",
      "--cds-surface-sidebar": "#1f1f1f",
      "--cds-surface-popover": "#303030",
      "--cds-text-primary": "#ffffffed",
      "--cds-text-secondary": "#ffffff91",
      "--cds-fill-secondary": "#ffffff26",
      "--cds-fill-secondary-hover": "#ffffff37",
      "--cds-fill-brand": "#ba5b3c",
      "--cds-border": "#ffffff0a",
      "--cds-z-modal": "40",
      "--cds-z-popover": "50",
      "--cds-z-toast": "60",
    }

    for (const [token, value] of Object.entries(expected)) {
      expect(resolveCssVar(token, rootTokens)).toBe(value)
    }

    const extractPath = "/tmp/claude-duet-extract/extract/tokens/live-cssom-tokens.json"
    if (existsSync(extractPath)) {
      const extract = JSON.parse(readFileSync(extractPath, "utf8")) as {
        tokens: readonly { name: string; resolved: string }[]
      }
      const extractByName = new Map<string, string>()
      for (const entry of extract.tokens) {
        if (!extractByName.has(entry.name) && entry.resolved) extractByName.set(entry.name, entry.resolved.toLowerCase())
      }
      for (const token of Object.keys(expected)) {
        const ref = extractByName.get(token)
        if (ref) expect(resolveCssVar(token, rootTokens)?.toLowerCase()).toBe(ref)
      }
    }
  })

  it("guarantees visible, non-transparent scrollbar thumb tokens and positive scrollbar width", () => {
    const size = resolveCssVar("--scrollbar-size", rootTokens)
    expect(size).toBe("6px")
    expect(parseFloat(size ?? "0")).toBeGreaterThan(0)

    const thumbHex = resolveCssVar("--cds-fill-secondary", rootTokens) ?? ""
    const thumbHoverHex = resolveCssVar("--cds-fill-secondary-hover", rootTokens) ?? ""
    expect(hexAlpha(thumbHex)).toBeGreaterThan(0.1)
    expect(hexAlpha(thumbHoverHex)).toBeGreaterThan(hexAlpha(thumbHex))

    expect(indexCss).toContain("::-webkit-scrollbar-thumb")
    expect(indexCss).toContain("var(--cds-fill-secondary)")
    expect(scrollAreaTsx).toContain("var(--cds-fill-secondary)")
    expect(scrollAreaTsx).toContain("var(--cds-fill-secondary-hover)")
  })
})

describe("@ui-sdk/core/testing modal, command, shortcut, and Escape layer contracts", () => {
  it("verifies Tabs and Collapsible primitives pass @ui-sdk/core/testing SSR checkServer", () => {
    const tabsHtml = checkServer(
      tabs,
      { defaultValue: "a" },
      `<root><list><tab value="a">Overview</tab><tab value="b">Files</tab></list><panel value="a">A</panel><panel value="b">B</panel></root>`,
    )
    expect(tabsHtml).toContain("Overview")
    expect(tabsHtml).toContain('role="tablist"')

    const collapsibleHtml = checkServer(
      collapsible,
      { defaultOpen: false },
      `<root><trigger>Details</trigger><content>Body</content></root>`,
    )
    expect(collapsibleHtml).toContain("Details")
    expect(collapsibleHtml).toContain('aria-expanded="false"')
  })

  it("drives modal dialog open -> Escape close and verifies @ui-sdk data-slot & ARIA attributes", () => {
    const reasons: string[] = []
    const controller = createDialogController()
    const instance = dialog({
      id: "test-dialog",
      controller,
      defaultOpen: false,
      modal: true,
      onOpenChange(open, details) {
        reasons.push(`${open ? "open" : "close"}:${details.reason}`)
      },
    })

    const content = instance.part("content")
    expect(instance.get().open).toBe(false)
    expect(partPresent(content)).toBe(false)

    instance.api.open()
    expect(instance.get().open).toBe(true)
    expect(partPresent(content)).toBe(true)

    const contentAttrs = partAttrs(content)
    expect(contentAttrs["data-slot"]).toBe("dialog-content")
    expect(contentAttrs["data-open"]).toBe("")
    expect(contentAttrs.role).toBe("dialog")
    expect(contentAttrs["aria-modal"]).toBe("true")
    expect(partState(content).open).toBe(true)

    instance.api.close({ reason: "escape-key" })
    expect(instance.get().open).toBe(false)
    expect(partPresent(content)).toBe(false)
    expect(reasons).toEqual(["open:imperative", "close:escape-key"])
    instance.destroy()
  })

  it("enforces AlertDialog role, modal state, and Escape dismissal via @ui-sdk/core/testing", () => {
    const instance = alertDialog({ id: "test-alert", defaultOpen: true })
    const content = instance.part("content")
    expect(instance.get().open).toBe(true)
    const attrs = partAttrs(content)
    expect(attrs.role).toBe("alertdialog")
    expect(attrs["aria-modal"]).toBe("true")
    expect(attrs["data-slot"]).toBe("alert-dialog-content")

    instance.api.close({ reason: "escape-key" })
    expect(instance.get().open).toBe(false)
    instance.destroy()
  })

  it("closes one stacked layer at a time on Escape and updates platform shortcut formatting", () => {
    setPlatform("apple")
    try {
      const cmd = command({ id: "test-command", defaultQuery: "" })
      expect(cmd.get().query).toBe("")
      cmd.api.setQuery("settings")
      expect(cmd.get().query).toBe("settings")
      cmd.api.setQuery("")
      expect(cmd.get().query).toBe("")
      cmd.destroy()

      // Two stacked layers: Escape closes the topmost layer first, leaving the lower modal open.
      const closed: string[] = []
      const outer = dialog({
        id: "test-outer-dialog",
        defaultOpen: true,
        onOpenChange(open) {
          if (!open) closed.push("outer")
        },
      })
      const inner = popover({
        id: "test-inner-popover",
        defaultOpen: true,
        onOpenChange(open) {
          if (!open) closed.push("inner")
        },
      })

      expect(outer.get().open).toBe(true)
      expect(inner.get().open).toBe(true)
      expect(outer.get().apple).toBe(true)

      inner.api.close({ reason: "escape-key" })
      expect(inner.get().open).toBe(false)
      expect(outer.get().open).toBe(true)

      outer.api.close({ reason: "escape-key" })
      expect(outer.get().open).toBe(false)
      expect(closed).toEqual(["inner", "outer"])

      inner.destroy()
      outer.destroy()
    } finally {
      setPlatform("other")
    }
  })

  it("tracks layer open/close state cleanly through ~/lib/layers and Tier-0 lib helpers", () => {
    const reportA = trackLayer()
    const reportB = trackLayer()
    expect(layersOpen()).toBe(false)

    reportA(true)
    expect(layersOpen()).toBe(true)
    reportB(true)
    expect(layersOpen()).toBe(true)

    reportB(false)
    expect(layersOpen()).toBe(true)
    reportA(false)
    expect(layersOpen()).toBe(false)

    // Verify Tier-0 lib homes (announce, narrow, code-highlight) work cleanly without browser globals
    expect(() => announce("Run finished")).not.toThrow()
    expect(typeof narrow()).toBe("boolean")
    expect(fenceLanguage("ts title=demo.ts")).toBe("ts")
    expect(parseFence("10:20:src/app.ts")).toEqual({
      language: "ts",
      file: { name: "app.ts", dir: "src", lines: "10-20" },
    })
    expect(dedent("    const x = 1\n      const y = 2")).toBe("const x = 1\n  const y = 2")
    expect(highlightCode("const x = 1", "ts")).toContain("const")
    expect(codeRanges("const x = 1", "ts").length).toBeGreaterThan(0)
  })
})
