import { createSignal, onCleanup } from "solid-js"
import { graphicColorOn, resolveVizPalette, VIZ_PALETTE_PRESETS, type SurfacePalette } from "@tock/protocol/surface"
import { lazyModule } from "~/lib/lazy"

export type RoughModule = typeof import("roughjs")["default"]

export const loadRough = lazyModule(() => import("roughjs").then((mod) => mod.default))

const PALETTE_CYCLE = Object.keys(VIZ_PALETTE_PRESETS) as readonly string[]

const [sharedThemeTick, setSharedThemeTick] = createSignal(0)
let themeObserver: MutationObserver | null = null
let themeObserverRefs = 0

/** Shared module-level signal that bumps whenever light/dark class toggles on <html>. */
export function useVizThemeTick(): () => number {
  if (typeof MutationObserver !== "undefined") {
    themeObserverRefs += 1
    if (!themeObserver) {
      themeObserver = new MutationObserver(() => setSharedThemeTick((t) => t + 1))
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    }
    onCleanup(() => {
      themeObserverRefs = Math.max(0, themeObserverRefs - 1)
      if (themeObserverRefs === 0 && themeObserver) {
        themeObserver.disconnect()
        themeObserver = null
      }
    })
  }
  return sharedThemeTick
}

export function nextPaletteName(
  current: SurfacePalette | undefined,
  original?: SurfacePalette,
): SurfacePalette {
  if (Array.isArray(current)) return PALETTE_CYCLE[0] ?? "gruvbox"
  const active = typeof current === "string" && current.trim() ? current.trim().toLowerCase() : "gruvbox"
  const idx = PALETTE_CYCLE.indexOf(active)
  const nextIdx = idx + 1
  if (nextIdx >= PALETTE_CYCLE.length && Array.isArray(original)) return original
  return PALETTE_CYCLE[nextIdx % PALETTE_CYCLE.length] ?? "gruvbox"
}

export function formatPaletteLabel(palette: SurfacePalette | undefined): string {
  if (Array.isArray(palette)) return "Custom"
  const slug = typeof palette === "string" && palette.trim() ? palette.trim().toLowerCase() : "gruvbox"
  return slug
    .split("-")
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ""))
    .join(" ")
}

/** Deterministic positive 32-bit FNV-1a seed so hand-drawn strokes never jitter across re-renders. */
export function hashSeed(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 2147483640) + 1
}

let colorProbeCtx: CanvasRenderingContext2D | null | undefined

/** Normalizes any CSS color (oklch, color-mix, var, etc.) to a 6-digit hex or empty string via a 1x1 canvas. */
function cssColorToHex(value: string): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed === "none" || trimmed === "transparent") return ""
  if (colorProbeCtx === undefined) {
    colorProbeCtx = document.createElement("canvas").getContext("2d")
  }
  const ctx = colorProbeCtx
  if (!ctx) return trimmed
  ctx.fillStyle = "transparent"
  ctx.fillStyle = trimmed
  const resolved = ctx.fillStyle
  return typeof resolved === "string" && resolved.startsWith("#") && resolved.length === 7 ? resolved : trimmed
}

export interface SurfaceThemeTokens {
  readonly scheme: "light" | "dark"
  readonly ground: string
  readonly fg: string
  readonly fgStrong: string
  readonly fgMuted: string
  readonly accent: string
  readonly border: string
  readonly fontSans: string
  readonly fontMono: string
  readonly palette: readonly string[]
}

export function readSurfaceThemeTokens(palette?: SurfacePalette): SurfaceThemeTokens {
  const root = document.documentElement
  const css = getComputedStyle(root)
  const scheme: "light" | "dark" = root.classList.contains("dark") ? "dark" : "light"
  const read = (name: string) => cssColorToHex(css.getPropertyValue(name))
  const ground = read("--cds-surface-panel") || read("--cds-page-bg")
  const defaults: string[] = []
  for (let i = 1; i <= 8; i += 1) {
    const c = read(`--cds-chart-categorical-${i}`)
    if (c) defaults.push(c)
  }
  const resolved = resolveVizPalette(palette, scheme, defaults, ground.startsWith("#") ? ground : undefined)
  return {
    scheme,
    ground,
    fg: read("--cds-text-primary"),
    fgStrong: read("--cds-text-primary") || read("--cds-text-primary"),
    fgMuted: read("--cds-text-secondary"),
    accent: read("--cds-fill-accent"),
    border: read("--cds-border-strong") || read("--cds-border-line"),
    fontSans: css.getPropertyValue("--font-sans").trim() || "system-ui, sans-serif",
    fontMono: css.getPropertyValue("--font-mono").trim() || "monospace",
    palette: resolved,
  }
}

export function resolveSketchInk(
  color: number | string | undefined,
  tokens: SurfaceThemeTokens,
  fallback: string,
): string {
  if (color === undefined) return fallback
  if (typeof color === "number") {
    const c = tokens.palette[Math.abs(color) % tokens.palette.length]
    return c ?? fallback
  }
  if (color === "fg") return tokens.fgStrong
  if (color === "muted") return tokens.fgMuted
  if (color === "accent") return tokens.accent
  if (tokens.ground.startsWith("#")) return graphicColorOn(color, tokens.ground)
  return color
}

function isUsablePaint(paint: string | null): boolean {
  if (!paint) return false
  const p = paint.trim().toLowerCase()
  return p !== "" && p !== "none" && p !== "transparent" && !p.endsWith(", 0)") && !p.endsWith(",0)")
}

function parsePointsAttr(raw: string): [number, number][] {
  const nums = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number)
    .filter(Number.isFinite)
  const out: [number, number][] = []
  for (let i = 0; i + 1 < nums.length; i += 2) {
    out.push([nums[i]!, nums[i + 1]!])
  }
  return out
}

function roundedRectPath(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h / 2)
  return [
    `M ${x + r} ${y}`,
    `H ${x + w - r}`,
    `A ${r} ${r} 0 0 1 ${x + w} ${y + r}`,
    `V ${y + h - r}`,
    `A ${r} ${r} 0 0 1 ${x + w - r} ${y + h}`,
    `H ${x + r}`,
    `A ${r} ${r} 0 0 1 ${x} ${y + h - r}`,
    `V ${y + r}`,
    `A ${r} ${r} 0 0 1 ${x + r} ${y}`,
    "Z",
  ].join(" ")
}

/** Remove any previously generated Rough.js overlay nodes and restore Pele's crisp SVG primitives. */
export function unroughifySvg(svg: SVGSVGElement): void {
  for (const gen of svg.querySelectorAll("[data-rough-gen]")) gen.remove()
  for (const orig of svg.querySelectorAll<SVGElement>("[data-rough-orig]")) {
    const prev = orig.getAttribute("data-rough-orig") ?? ""
    if (prev) orig.style.display = prev
    else orig.style.removeProperty("display")
    orig.removeAttribute("data-rough-orig")
  }
}

/**
 * Post-process a rendered Pele Mermaid SVG in place with Rough.js so any diagram can flip
 * cleanly between crisp vector and Excalidraw-grade hand-drawn sketch without re-running layout.
 */
export function roughifySvg(svg: SVGSVGElement, rough: RoughModule, seedKey: string): void {
  unroughifySvg(svg)
  const rs = rough.svg(svg)
  const baseSeed = hashSeed(seedKey)
  const candidates = [...svg.querySelectorAll<SVGElement>("rect, circle, ellipse, polygon, line, path")]
  let index = 0

  for (const el of candidates) {
    if (el.closest("defs, marker, clipPath, mask, pattern, .pele-edge-labels, [data-rough-gen]")) continue
    const cs = getComputedStyle(el)
    if (cs.display === "none" || cs.visibility === "hidden") continue

    const tag = el.tagName.toLowerCase()
    if ((tag === "path" || tag === "polygon") && el instanceof SVGGraphicsElement) {
      try {
        const box = el.getBBox()
        if (Math.max(box.width, box.height) <= 18) continue
      } catch {
        // Detached or unmeasurable elements fall back to attribute checks below.
      }
    }

    const rawFill = isUsablePaint(cs.fill) ? cssColorToHex(cs.fill) || cs.fill : ""
    const rawStroke = isUsablePaint(cs.stroke) ? cssColorToHex(cs.stroke) || cs.stroke : ""
    if (!rawFill && !rawStroke) continue

    const strokeWidth = Number.parseFloat(cs.strokeWidth) || 1.5
    const dashArray = cs.strokeDasharray && cs.strokeDasharray !== "none"
      ? cs.strokeDasharray
          .split(/[\s,]+/)
          .map(Number)
          .filter((n) => Number.isFinite(n) && n > 0)
      : undefined
    const opts = {
      roughness: 1.15,
      bowing: 0.9,
      seed: baseSeed + ++index * 17,
      stroke: rawStroke || "none",
      strokeWidth,
      ...(rawFill ? { fill: rawFill, fillStyle: "hachure" as const, hachureGap: 8, fillWeight: 0.8 } : {}),
      ...(dashArray?.length ? { strokeLineDash: dashArray } : {}),
    }

    let generated: SVGGElement | null = null
    try {
      if (tag === "rect") {
        const x = Number.parseFloat(el.getAttribute("x") ?? "0") || 0
        const y = Number.parseFloat(el.getAttribute("y") ?? "0") || 0
        const w = Number.parseFloat(el.getAttribute("width") ?? "0") || 0
        const h = Number.parseFloat(el.getAttribute("height") ?? "0") || 0
        if (w > 18 || h > 18) {
          const rx = Number.parseFloat(cs.rx) || Number.parseFloat(el.getAttribute("rx") ?? "0") || 0
          generated = rx > 1 ? rs.path(roundedRectPath(x, y, w, h, rx), opts) : rs.rectangle(x, y, w, h, opts)
        }
      } else if (tag === "circle") {
        const cx = Number.parseFloat(el.getAttribute("cx") ?? "0") || 0
        const cy = Number.parseFloat(el.getAttribute("cy") ?? "0") || 0
        const r = Number.parseFloat(el.getAttribute("r") ?? "0") || 0
        if (r > 9) generated = rs.circle(cx, cy, r * 2, opts)
      } else if (tag === "ellipse") {
        const cx = Number.parseFloat(el.getAttribute("cx") ?? "0") || 0
        const cy = Number.parseFloat(el.getAttribute("cy") ?? "0") || 0
        const rx = Number.parseFloat(el.getAttribute("rx") ?? "0") || 0
        const ry = Number.parseFloat(el.getAttribute("ry") ?? "0") || 0
        if (rx > 9 || ry > 9) generated = rs.ellipse(cx, cy, rx * 2, ry * 2, opts)
      } else if (tag === "line") {
        const x1 = Number.parseFloat(el.getAttribute("x1") ?? "0") || 0
        const y1 = Number.parseFloat(el.getAttribute("y1") ?? "0") || 0
        const x2 = Number.parseFloat(el.getAttribute("x2") ?? "0") || 0
        const y2 = Number.parseFloat(el.getAttribute("y2") ?? "0") || 0
        if (Math.hypot(x2 - x1, y2 - y1) > 12) generated = rs.line(x1, y1, x2, y2, { ...opts, fill: undefined })
      } else if (tag === "polygon") {
        const pts = parsePointsAttr(el.getAttribute("points") ?? "")
        if (pts.length >= 3) generated = rs.polygon(pts, opts)
      } else if (tag === "path") {
        const d = el.getAttribute("d")?.trim()
        if (d && d.length >= 12) {
          const isEdge = !rawFill && Boolean(rawStroke)
          generated = rs.path(d, isEdge ? { ...opts, roughness: 0.95, bowing: 0.7 } : opts)
        }
      }
    } catch {
      generated = null
    }

    if (!generated) continue
    generated.setAttribute("data-rough-gen", "")
    if (rawFill) {
      for (const child of generated.children) {
        if (child.getAttribute("fill") === "none" && child.getAttribute("stroke") === rawFill) {
          child.setAttribute("opacity", "0.34")
        }
      }
    }
    const transform = el.getAttribute("transform")
    if (transform) generated.setAttribute("transform", transform)
    const opacity = el.getAttribute("opacity") ?? (cs.opacity !== "1" ? cs.opacity : null)
    if (opacity) generated.setAttribute("opacity", opacity)
    el.setAttribute("data-rough-orig", el.style.display || "")
    el.style.display = "none"
    el.parentNode?.insertBefore(generated, el.nextSibling)
  }
}

export interface SerializeSvgOptions {
  readonly cssVarNames?: readonly string[]
  readonly size?: { readonly width: number; readonly height: number }
  readonly roughHalo?: boolean
}

/** Serialize an SVG element with explicit dimensions, background, CSS variables, and optional sketch text halos. */
export function serializeSvgMarkup(svg: SVGSVGElement, opts: SerializeSvgOptions = {}): string {
  const clone = svg.cloneNode(true) as SVGSVGElement
  const computed = getComputedStyle(svg)
  for (const name of opts.cssVarNames ?? []) {
    const val = computed.getPropertyValue(name).trim()
    if (val) clone.style.setProperty(name, val)
  }
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--cds-surface-panel").trim()
  if (bg) {
    clone.style.backgroundColor = bg
    if (opts.roughHalo) {
      for (const text of clone.querySelectorAll("text")) {
        text.setAttribute("paint-order", "stroke")
        text.setAttribute("stroke", bg)
        text.setAttribute("stroke-width", "2.5")
        text.setAttribute("stroke-linejoin", "round")
      }
    }
  }
  const vb = svg.viewBox?.baseVal
  const attrW = Number.parseFloat(svg.getAttribute("width") ?? "0") || 0
  const attrH = Number.parseFloat(svg.getAttribute("height") ?? "0") || 0
  const rect = svg.getBoundingClientRect()
  const w = Math.round(
    opts.size?.width ?? (vb && vb.width > 0 ? vb.width : attrW > 0 ? attrW : rect.width > 0 ? rect.width : 0),
  )
  const h = Math.round(
    opts.size?.height ?? (vb && vb.height > 0 ? vb.height : attrH > 0 ? attrH : rect.height > 0 ? rect.height : 0),
  )
  if (w > 0 && h > 0) {
    clone.setAttribute("width", String(w))
    clone.setAttribute("height", String(h))
  }
  clone.style.maxWidth = "none"
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  return new XMLSerializer().serializeToString(clone)
}

/** Build an SVG object URL suitable for Lightbox expansion; caller owns revoking the returned URL on replace/unmount. */
export function svgToLightboxUrl(svg: SVGSVGElement, opts: SerializeSvgOptions = {}): string {
  return URL.createObjectURL(new Blob([serializeSvgMarkup(svg, opts)], { type: "image/svg+xml" }))
}
