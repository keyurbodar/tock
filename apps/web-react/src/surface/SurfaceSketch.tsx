import { useEffect, useMemo, useRef, useState } from "react"
import {
  graphicColorOn,
  resolveVizPalette,
  type SketchElement,
  type SurfacePalette,
} from "@tock/protocol/surface"
import { cn } from "~/lib/utils"

type RoughModule = typeof import("roughjs")["default"]

let roughPromise: Promise<RoughModule> | null = null

function loadRough(): Promise<RoughModule> {
  if (!roughPromise) {
    roughPromise = import("roughjs").then((mod) => mod.default)
  }
  return roughPromise
}

const SVG_NS = "http://www.w3.org/2000/svg"

function hashSeed(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 2147483640) + 1
}

let probeCtx: CanvasRenderingContext2D | null | undefined

function cssColorToHex(raw: string, fallback: string): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === "none" || trimmed === "transparent") return fallback
  if (typeof document === "undefined") return fallback
  if (probeCtx === undefined) {
    probeCtx = document.createElement("canvas").getContext("2d")
  }
  const ctx = probeCtx
  if (!ctx) return trimmed
  ctx.fillStyle = fallback
  ctx.fillStyle = trimmed
  const resolved = ctx.fillStyle
  return typeof resolved === "string" && resolved.startsWith("#") && resolved.length === 7 ? resolved : fallback
}

interface SketchThemeTokens {
  readonly ground: string
  readonly fgStrong: string
  readonly fgMuted: string
  readonly accent: string
  readonly fontSans: string
  readonly palette: readonly string[]
}

function readSketchTokens(palette?: SurfacePalette): SketchThemeTokens {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") {
    return {
      ground: "#22211e",
      fgStrong: "#eceae4",
      fgMuted: "#a8a399",
      accent: "#d65d0e",
      fontSans: "system-ui, sans-serif",
      palette: resolveVizPalette(palette, "dark", []),
    }
  }
  const root = document.documentElement
  const css = getComputedStyle(root)
  const isDark = root.classList.contains("dark") || !root.classList.contains("light")
  const scheme: "light" | "dark" = isDark ? "dark" : "light"
  const ground = cssColorToHex(
    css.getPropertyValue("--cds-surface-panel") || css.getPropertyValue("--cds-page-bg"),
    isDark ? "#22211e" : "#f7f5f0",
  )
  const defaults: string[] = []
  for (let i = 1; i <= 8; i += 1) {
    const c = cssColorToHex(css.getPropertyValue(`--cds-chart-categorical-${i}`), "")
    if (c) defaults.push(c)
  }
  return {
    ground,
    fgStrong: cssColorToHex(css.getPropertyValue("--cds-text-primary"), isDark ? "#eceae4" : "#1c1b19"),
    fgMuted: cssColorToHex(css.getPropertyValue("--cds-text-secondary"), isDark ? "#a8a399" : "#66625b"),
    accent: cssColorToHex(css.getPropertyValue("--cds-fill-accent"), "#d65d0e"),
    fontSans: css.getPropertyValue("--font-sans").trim() || "system-ui, sans-serif",
    palette: resolveVizPalette(palette, scheme, defaults, ground.startsWith("#") ? ground : undefined),
  }
}

function resolveSketchInk(color: number | string | undefined, tokens: SketchThemeTokens, fallback: string): string {
  if (color === undefined) return fallback
  if (typeof color === "number") {
    return tokens.palette[Math.abs(color) % tokens.palette.length] ?? fallback
  }
  if (color === "fg") return tokens.fgStrong
  if (color === "muted") return tokens.fgMuted
  if (color === "accent") return tokens.accent
  if (tokens.ground.startsWith("#")) return graphicColorOn(color, tokens.ground)
  return color
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}

function appendLabel(
  svg: SVGSVGElement,
  text: string,
  cx: number,
  cy: number,
  color: string,
  halo: string,
  fontSans: string,
  size = 13,
  weight = "500",
  anchor: "start" | "middle" | "end" = "middle",
): void {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) return
  const lineH = Math.round(size * 1.28)
  const startY = cy - ((lines.length - 1) * lineH) / 2
  const el = svgEl("text", {
    x: cx,
    y: startY,
    fill: color,
    stroke: halo,
    "stroke-width": 4,
    "stroke-linejoin": "round",
    "paint-order": "stroke",
    "font-family": fontSans,
    "font-size": size,
    "font-weight": weight,
    "text-anchor": anchor,
    "dominant-baseline": "central",
  })
  lines.forEach((line, idx) => {
    const tspan = svgEl("tspan", { x: cx, dy: idx === 0 ? 0 : lineH })
    tspan.textContent = line
    el.append(tspan)
  })
  svg.append(el)
}

function softenFill(group: SVGGElement, hasFill: boolean, fillStyle?: string): SVGGElement {
  if (!hasFill || group.children.length < 2) return group
  const alpha = fillStyle === "solid" ? "0.85" : "0.28"
  for (let i = 0; i < group.children.length - 1; i += 1) {
    group.children[i]?.setAttribute("opacity", alpha)
  }
  return group
}

function polygonCentroid(pts: readonly (readonly [number, number])[]): [number, number] {
  let area2 = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < pts.length; i += 1) {
    const [x0, y0] = pts[i]!
    const [x1, y1] = pts[(i + 1) % pts.length]!
    const cross = x0 * y1 - x1 * y0
    area2 += cross
    cx += (x0 + x1) * cross
    cy += (y0 + y1) * cross
  }
  if (Math.abs(area2) > 1) return [cx / (3 * area2), cy / (3 * area2)]
  const mx = pts.reduce((s, [x]) => s + x, 0) / pts.length
  const my = pts.reduce((s, [, y]) => s + y, 0) / pts.length
  return [mx, my]
}

function drawSketch(
  svg: SVGSVGElement,
  rough: RoughModule,
  elements: readonly SketchElement[],
  opts: { roughness: number; bowing: number; seed: number; palette?: SurfacePalette },
): void {
  svg.replaceChildren()
  const tokens = readSketchTokens(opts.palette)
  const rs = rough.svg(svg)

  elements.forEach((item, idx) => {
    const elSeed = opts.seed + idx * 31
    if (item.kind === "text") {
      const ink = resolveSketchInk(item.color, tokens, tokens.fgStrong)
      const weight = item.weight === "bold" ? "600" : item.weight === "medium" ? "500" : "400"
      appendLabel(
        svg,
        item.text,
        item.x,
        item.y,
        ink,
        tokens.ground,
        tokens.fontSans,
        item.size ?? 14,
        weight,
        item.align ?? "start",
      )
      return
    }

    const stroke = resolveSketchInk(item.stroke, tokens, tokens.palette[idx % tokens.palette.length] ?? tokens.fgStrong)
    const fill = item.fill !== undefined ? resolveSketchInk(item.fill, tokens, stroke) : undefined
    const roughOpts = {
      roughness: item.roughness ?? opts.roughness,
      bowing: opts.bowing,
      seed: elSeed,
      stroke,
      strokeWidth: item.strokeWidth ?? 1.8,
      ...(fill ? { fill, fillStyle: item.fillStyle ?? ("hachure" as const), hachureGap: 6, fillWeight: 0.9 } : {}),
    }
    const labelInk =
      fill && item.fillStyle === "solid" && fill.startsWith("#")
        ? graphicColorOn(tokens.fgStrong, fill)
        : tokens.fgStrong
    const labelHalo = fill && item.fillStyle === "solid" ? fill : tokens.ground

    switch (item.kind) {
      case "rect": {
        svg.append(softenFill(rs.rectangle(item.x, item.y, item.w, item.h, roughOpts), Boolean(fill), item.fillStyle))
        if (item.label) {
          appendLabel(svg, item.label, item.x + item.w / 2, item.y + item.h / 2, labelInk, labelHalo, tokens.fontSans)
        }
        break
      }
      case "circle": {
        svg.append(softenFill(rs.circle(item.x, item.y, item.d, roughOpts), Boolean(fill), item.fillStyle))
        if (item.label) {
          appendLabel(svg, item.label, item.x, item.y, labelInk, labelHalo, tokens.fontSans)
        }
        break
      }
      case "ellipse": {
        svg.append(softenFill(rs.ellipse(item.x, item.y, item.w, item.h, roughOpts), Boolean(fill), item.fillStyle))
        if (item.label) {
          appendLabel(svg, item.label, item.x, item.y, labelInk, labelHalo, tokens.fontSans)
        }
        break
      }
      case "line": {
        svg.append(
          rs.line(item.x1, item.y1, item.x2, item.y2, {
            ...roughOpts,
            fill: undefined,
            ...(item.dashed ? { strokeLineDash: [6, 5] } : {}),
          }),
        )
        break
      }
      case "arrow": {
        const lineOpts = {
          ...roughOpts,
          fill: undefined,
          ...(item.dashed ? { strokeLineDash: [6, 5] } : {}),
        }
        svg.append(rs.line(item.x1, item.y1, item.x2, item.y2, lineOpts))
        const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1)
        const head = 11
        const spread = Math.PI / 6
        const lx = item.x2 - head * Math.cos(angle - spread)
        const ly = item.y2 - head * Math.sin(angle - spread)
        const rx = item.x2 - head * Math.cos(angle + spread)
        const ry = item.y2 - head * Math.sin(angle + spread)
        svg.append(
          rs.line(item.x2, item.y2, lx, ly, {
            ...lineOpts,
            strokeLineDash: undefined,
            roughness: Math.min(1, roughOpts.roughness),
          }),
        )
        svg.append(
          rs.line(item.x2, item.y2, rx, ry, {
            ...lineOpts,
            strokeLineDash: undefined,
            roughness: Math.min(1, roughOpts.roughness),
          }),
        )
        if (item.label) {
          const nx = Math.sin(angle)
          const ny = -Math.cos(angle)
          const vertical = Math.abs(Math.cos(angle)) < 0.5
          const mx = (item.x1 + item.x2) / 2 + nx * 13 + (vertical ? 6 : 0)
          const my = (item.y1 + item.y2) / 2 + ny * 13
          appendLabel(
            svg,
            item.label,
            mx,
            my,
            tokens.fgMuted,
            tokens.ground,
            tokens.fontSans,
            12,
            "500",
            vertical ? "start" : "middle",
          )
        }
        break
      }
      case "polygon": {
        const pts = item.points.map(([x, y]): [number, number] => [x, y])
        svg.append(softenFill(rs.polygon(pts, roughOpts), Boolean(fill), item.fillStyle))
        if (item.label && pts.length > 0) {
          const [cx, cy] = polygonCentroid(pts)
          appendLabel(svg, item.label, cx, cy, labelInk, labelHalo, tokens.fontSans)
        }
        break
      }
      case "curve": {
        const pts = item.points.map(([x, y]): [number, number] => [x, y])
        if (item.closed) {
          svg.append(softenFill(rs.polygon(pts, roughOpts), Boolean(fill), item.fillStyle))
        } else {
          svg.append(rs.curve(pts, { ...roughOpts, fill: undefined }))
        }
        break
      }
      case "path": {
        svg.append(softenFill(rs.path(item.d, roughOpts), Boolean(fill), item.fillStyle))
        break
      }
      default: {
        const _exhaustive: never = item
        void _exhaustive
      }
    }
  })
}

export interface SurfaceSketchProps {
  readonly title?: string
  readonly width?: number
  readonly height?: number
  readonly roughness?: number
  readonly bowing?: number
  readonly seed?: number
  readonly palette?: SurfacePalette
  readonly elements?: readonly SketchElement[]
  readonly calloutText?: string
  readonly className?: string
}

export function SurfaceSketch({
  title,
  width = 560,
  height = 240,
  roughness = 1.4,
  bowing = 1,
  seed,
  palette,
  elements = [],
  calloutText,
  className,
}: SurfaceSketchProps) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [roughMod, setRoughMod] = useState<RoughModule | null>(null)
  const [failed, setFailed] = useState(false)
  const [themeTick, setThemeTick] = useState(0)

  const resolvedElements = useMemo<readonly SketchElement[]>(() => {
    if (elements.length > 0) return elements
    if (!calloutText) return []
    const pad = 16
    return [
      {
        kind: "rect",
        x: pad,
        y: pad,
        w: Math.max(120, width - pad * 2),
        h: Math.max(64, height - pad * 2),
        stroke: 0,
        fill: 0,
        fillStyle: "hachure",
        label: calloutText,
      },
    ]
  }, [elements, calloutText, width, height])

  const resolvedSeed = useMemo(
    () => seed ?? hashSeed(`${title ?? ""}:${width}x${height}:${resolvedElements.length}`),
    [seed, title, width, height, resolvedElements.length],
  )

  useEffect(() => {
    let cancelled = false
    void loadRough()
      .then((mod) => {
        if (!cancelled) setRoughMod(() => mod)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return
    const observer = new MutationObserver(() => setThemeTick((t) => t + 1))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg || !roughMod) return
    drawSketch(svg, roughMod, resolvedElements, {
      roughness,
      bowing,
      seed: resolvedSeed,
      palette,
    })
  }, [roughMod, resolvedElements, roughness, bowing, resolvedSeed, palette, themeTick])

  if (failed) {
    return (
      <div className={cn("rounded-lg border border-line bg-surface-1 px-3 py-2.5 text-caption text-secondary", className)}>
        Unable to load hand-drawn sketch.
      </div>
    )
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {title ? <h4 className="px-0.5 text-footnote font-semibold text-primary">{title}</h4> : null}
      <div className="relative overflow-hidden rounded-lg border border-line bg-surface-1/50 p-2">
        {!roughMod ? (
          <div
            aria-hidden="true"
            className="w-full animate-pulse rounded-md bg-fill-control"
            style={{ aspectRatio: `${width} / ${height}` }}
          />
        ) : null}
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className={cn("block h-auto w-full", !roughMod && "hidden")}
          role="img"
          aria-label={title ?? calloutText ?? "Hand-drawn sketch"}
        />
      </div>
    </div>
  )
}
