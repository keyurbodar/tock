import { createEffect, createMemo, createSignal, onSettled, Show, untrack } from "solid-js"
import { graphicColorOn, type SketchElement, type SurfacePalette } from "@tock/protocol/surface"
import { Button } from "~/components/ui/button"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { Skeleton } from "~/components/ui/skeleton"
import { isLightboxOpen, openLightbox } from "~/chat/lightbox-state"
import { behavior } from "~/lib/behavior"
import { cn } from "~/lib/utils"
import {
  formatPaletteLabel,
  hashSeed,
  loadRough,
  nextPaletteName,
  readSurfaceThemeTokens,
  resolveSketchInk,
  serializeSvgMarkup,
  svgToLightboxUrl,
  useVizThemeTick,
  type RoughModule,
} from "./rough-svg"
import {
  cacheHash,
  isTimelineScrolling,
  observeNearViewport,
  readCachedSvg,
  writeCachedSvg,
} from "./viz-cache"

const SVG_NS = "http://www.w3.org/2000/svg"

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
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
) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) return
  const lineH = Math.round(size * 1.28)
  const startY = cy - ((lines.length - 1) * lineH) / 2
  const el = svgEl("text", {
    x: cx,
    y: startY,
    fill: color,
    stroke: halo,
    "stroke-width": 4.5,
    "stroke-linejoin": "round",
    "paint-order": "stroke",
    "font-family": fontSans,
    "font-size": size,
    "font-weight": weight,
    "text-anchor": anchor,
    "dominant-baseline": "central",
  })
  lines.forEach((line, i) => {
    const tspan = svgEl("tspan", { x: cx, dy: i === 0 ? 0 : lineH })
    tspan.textContent = line
    el.append(tspan)
  })
  svg.append(el)
}

function softenRoughFill(node: SVGGElement, hasFill: boolean, fillStyle?: string): SVGGElement {
  if (!hasFill || node.children.length < 2) return node
  const alpha = fillStyle === "solid" ? "0.85" : "0.28"
  for (let i = 0; i < node.children.length - 1; i += 1) {
    node.children[i]?.setAttribute("opacity", alpha)
  }
  return node
}

/** Shoelace area-weighted centroid for concave polygons, falling back to vertex mean when degenerate. */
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
  if (Math.abs(area2) > 1) {
    return [cx / (3 * area2), cy / (3 * area2)]
  }
  const mx = pts.reduce((sum, [x]) => sum + x, 0) / pts.length
  const my = pts.reduce((sum, [, y]) => sum + y, 0) / pts.length
  return [mx, my]
}

function renderSketchElements(
  svg: SVGSVGElement,
  rough: RoughModule,
  elements: readonly SketchElement[],
  opts: { roughness: number; bowing: number; seed: number; palette?: SurfacePalette; textScale: number },
) {
  svg.replaceChildren()
  const tokens = readSurfaceThemeTokens(opts.palette)
  const rs = rough.svg(svg)
  const scaled = (base: number) => Math.max(base, Math.round(base * opts.textScale))

  elements.forEach((item, idx) => {
    const elSeed = opts.seed + idx * 31
    if (item.kind === "text") {
      const ink = resolveSketchInk(item.color, tokens, tokens.fgStrong)
      const weight = item.weight === "bold" ? "600" : item.weight === "medium" ? "500" : "400"
      const size = scaled(item.size ?? 14)
      const lines = item.text.split("\n")
      const lineH = Math.round(size * 1.3)
      const el = svgEl("text", {
        x: item.x,
        y: item.y,
        fill: ink,
        stroke: tokens.ground,
        "stroke-width": 4.5,
        "stroke-linejoin": "round",
        "paint-order": "stroke",
        "font-family": tokens.fontSans,
        "font-size": size,
        "font-weight": weight,
        "text-anchor": item.align ?? "start",
        "dominant-baseline": "central",
      })
      lines.forEach((line, i) => {
        const tspan = svgEl("tspan", { x: item.x, dy: i === 0 ? 0 : lineH })
        tspan.textContent = line
        el.append(tspan)
      })
      svg.append(el)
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
    const labelSize = scaled(13)

    switch (item.kind) {
      case "rect": {
        svg.append(softenRoughFill(rs.rectangle(item.x, item.y, item.w, item.h, roughOpts), Boolean(fill), item.fillStyle))
        if (item.label) {
          appendLabel(svg, item.label, item.x + item.w / 2, item.y + item.h / 2, labelInk, labelHalo, tokens.fontSans, labelSize)
        }
        break
      }
      case "circle": {
        svg.append(softenRoughFill(rs.circle(item.x, item.y, item.d, roughOpts), Boolean(fill), item.fillStyle))
        if (item.label) {
          appendLabel(svg, item.label, item.x, item.y, labelInk, labelHalo, tokens.fontSans, labelSize)
        }
        break
      }
      case "ellipse": {
        svg.append(softenRoughFill(rs.ellipse(item.x, item.y, item.w, item.h, roughOpts), Boolean(fill), item.fillStyle))
        if (item.label) {
          appendLabel(svg, item.label, item.x, item.y, labelInk, labelHalo, tokens.fontSans, labelSize)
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
        svg.append(rs.line(item.x2, item.y2, lx, ly, { ...lineOpts, strokeLineDash: undefined, roughness: Math.min(1, roughOpts.roughness) }))
        svg.append(rs.line(item.x2, item.y2, rx, ry, { ...lineOpts, strokeLineDash: undefined, roughness: Math.min(1, roughOpts.roughness) }))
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
            scaled(12),
            "500",
            vertical ? "start" : "middle",
          )
        }
        break
      }
      case "polygon": {
        const pts = item.points.map(([x, y]) => [x, y] as [number, number])
        svg.append(softenRoughFill(rs.polygon(pts, roughOpts), Boolean(fill), item.fillStyle))
        if (item.label && pts.length > 0) {
          const [cx, cy] = polygonCentroid(pts)
          appendLabel(svg, item.label, cx, cy, labelInk, labelHalo, tokens.fontSans, labelSize)
        }
        break
      }
      case "curve": {
        const pts = item.points.map(([x, y]) => [x, y] as [number, number])
        if (item.closed) {
          svg.append(softenRoughFill(rs.polygon(pts, roughOpts), Boolean(fill), item.fillStyle))
        } else {
          svg.append(rs.curve(pts, { ...roughOpts, fill: undefined }))
        }
        break
      }
      case "path": {
        svg.append(softenRoughFill(rs.path(item.d, roughOpts), Boolean(fill), item.fillStyle))
        break
      }
    }
  })
}

/**
 * Direct Rough.js hand-drawn SVG whiteboard component for generative Surface `Sketch` nodes.
 * Uses LRU SVG caching (< 0.5ms scroll-back restore), viewport-aware lazy hydration,
 * shaped skullet skeletons, live dark/light & palette switching, copy SVG, and Lightbox expand.
 */
export function SurfaceSketch(props: {
  id: string
  title?: string
  width?: number
  height?: number
  roughness?: number
  bowing?: number
  seed?: number
  palette?: SurfacePalette
  elements: readonly SketchElement[]
}) {
  const [paletteOverride, setPaletteOverride] = createSignal<SurfacePalette | undefined>(undefined)
  const [roughMod, setRoughMod] = createSignal<RoughModule | undefined>(undefined)
  const [measuredWidth, setMeasuredWidth] = createSignal(680)
  const [near, setNear] = createSignal(false)
  const [painted, setPainted] = createSignal(false)
  const themeTick = useVizThemeTick()

  const activePalette = () => paletteOverride() ?? props.palette
  const width = () => props.width ?? 680
  const height = () => props.height ?? 360
  const textScale = () => {
    const rendered = measuredWidth()
    if (rendered <= 0 || rendered >= width()) return 1
    return Math.min(2, width() / rendered)
  }

  const elementsHash = createMemo(() => cacheHash(JSON.stringify(props.elements)))
  const cacheKey = createMemo(() => {
    void themeTick()
    const scheme = typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "d" : "l"
    const scaleBucket = Math.round(textScale() * 10)
    return `sketch:${props.id}:${elementsHash()}:${JSON.stringify(activePalette() ?? "")}:${props.roughness ?? 1.35}:${props.bowing ?? 1}:${props.seed ?? ""}:${scheme}:${scaleBucket}`
  })

  createEffect(
    () => props.palette,
    () => void setPaletteOverride(undefined),
  )

  let hostRef: HTMLDivElement | undefined
  let svgRef: SVGSVGElement | undefined
  let paintedKey = ""

  onSettled(() => {
    if (!hostRef) return
    const measure = () => {
      const next = Math.round(hostRef?.clientWidth ?? 0)
      if (next > 0) setMeasuredWidth(next)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(hostRef)
    const stopObserve = observeNearViewport(hostRef, (isNear) => {
      if (isNear) {
        setNear(true)
        void loadRough().then(
          (mod) => void setRoughMod(() => mod),
          () => undefined,
        )
      }
    })
    return () => {
      ro.disconnect()
      stopObserve()
    }
  })

  // Fast path: restore cached SVG inner markup synchronously on mount/scroll-back; no-op if already painted for this key.
  createEffect(
    () => [cacheKey(), roughMod(), near(), isTimelineScrolling(), props.id, props.elements, activePalette(), props.roughness, props.bowing, props.seed, textScale()] as const,
    ([key, rough, isNear, scrolling, id, elements, palette, roughness, bowing, seed, scale]) => {
      if (!svgRef) return
      if (paintedKey === key && untrack(painted)) return
      const cached = readCachedSvg(key)
      if (cached) {
        svgRef.innerHTML = cached.markup
        paintedKey = key
        setPainted(true)
        return
      }
      if (!isNear || !rough || scrolling) return
      renderSketchElements(svgRef, rough, elements, {
        roughness: roughness ?? 1.35,
        bowing: bowing ?? 1.0,
        seed: seed ?? hashSeed(id),
        palette,
        textScale: scale,
      })
      paintedKey = key
      setPainted(true)
      const h = svgRef.getBoundingClientRect().height || height()
      writeCachedSvg(key, { markup: svgRef.innerHTML, height: h })
    },
  )

  const copySvg = createCopy({
    timeout: behavior.ackMs,
    target: {
      target: "the sketch SVG",
      unavailable: "Copying needs a secure page (https) or a newer browser.",
      failure: "Couldn't copy SVG.",
    },
  })

  const expand = (trigger: HTMLElement) => {
    if (isLightboxOpen() || !svgRef || !untrack(painted)) return
    const nextUrl = svgToLightboxUrl(svgRef, { size: { width: width() + 28, height: height() + 28 } })
    if (!openLightbox([{ id: `sketch-${props.id}`, name: `${props.title || "Sketch"}.svg`, src: nextUrl, revokeOnClose: true }], 0, trigger)) {
      URL.revokeObjectURL(nextUrl)
    }
  }

  return (
    <div class="group/sketch flex flex-col gap-2 [contain:layout_style]" data-surface-sketch={props.id}>
      <div class="flex min-h-6 items-center justify-between gap-2">
        <Show when={props.title} fallback={<span class="text-xs font-medium text-fg-faint">Sketch</span>}>
          {(title) => <span class="truncate text-sm font-medium text-fg-strong">{title()}</span>}
        </Show>
        <div class="flex items-center gap-0.5 rounded-8 bg-control p-0.5 opacity-0 transition-opacity duration-(--speed-feedback) ease-out-quint group-hover/sketch:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            class="h-6 gap-1 px-2 text-xs"
            aria-label={`Palette ${formatPaletteLabel(activePalette())}. Change colors`}
            title="Cycle sketch palette"
            onClick={() => setPaletteOverride(nextPaletteName(untrack(activePalette), untrack(() => props.palette)))}
          >
            <Icon name="palette" class="size-3" />
            <span>{formatPaletteLabel(activePalette())}</span>
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            class="size-6"
            aria-label={copySvg.copied() ? "Copied SVG" : "Copy SVG"}
            title={copySvg.copied() ? "Copied SVG" : "Copy SVG"}
            onClick={() => {
              if (!svgRef || !untrack(painted)) return
              copySvg.copy(serializeSvgMarkup(svgRef, { size: { width: width() + 28, height: height() + 28 } }))
            }}
          >
            <Icon name={copySvg.copied() ? "check" : "copy"} class="size-3" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            class="size-6"
            aria-label="Expand sketch"
            title="Expand sketch"
            onClick={(e) => expand(e.currentTarget)}
          >
            <Icon name="arrow-square-out" class="size-3" />
          </Button>
        </div>
      </div>
      <div
        ref={(el) => (hostRef = el)}
        class="relative w-full cursor-zoom-in"
        style={{ "aspect-ratio": `${width() + 28} / ${height() + 28}` }}
        onClick={(e) => expand(e.currentTarget)}
      >
        <Show when={!painted()}>
          <div class="absolute inset-0">
            <Skeleton loading id={`sketch-skel:${props.id}`} label="Drawing sketch" class="h-full w-full" contentClass="flex h-full w-full items-center justify-around gap-4 p-4">
              <div class="h-20 w-28 rounded-8" skullet-block="" />
              <div class="h-2 w-12 rounded-4" skullet-block="" />
              <div class="h-20 w-28 rounded-8" skullet-block="" />
              <div class="h-2 w-12 rounded-4" skullet-block="" />
              <div class="h-20 w-28 rounded-8" skullet-block="" />
            </Skeleton>
          </div>
        </Show>
        <svg
          ref={(el) => (svgRef = el)}
          viewBox={`-14 -14 ${width() + 28} ${height() + 28}`}
          role="img"
          aria-label={props.title ?? "Hand-drawn sketch"}
          class={cn(
            "h-full w-full select-none transition-opacity duration-(--speed-feedback) ease-out-quint",
            painted() ? "opacity-100" : "opacity-0",
          )}
        />
      </div>
    </div>
  )
}
