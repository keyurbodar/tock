import { createMemo, createSignal, For, Show } from "solid-js"
import type { ElementNode } from "@tock/protocol/openui"
import type { SurfacePalette } from "@tock/protocol/surface"
import worldTopologyRaw from "world-atlas/countries-110m.json"
import { Button, IconButton } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { cn } from "~/lib/utils"
import { readSurfaceThemeTokens, useVizThemeTick } from "~/surface/rough-svg"
import { asElements, asNumber, asString, type OpenUIRenderContext } from "./context"

// ── Minimal zero-dependency TopoJSON decoder + Natural Earth I projection ──

interface TopoArcs {
  readonly type: "Topology"
  readonly transform?: {
    readonly scale: readonly [number, number]
    readonly translate: readonly [number, number]
  }
  readonly arcs: ReadonlyArray<ReadonlyArray<readonly [number, number]>>
  readonly objects: {
    readonly countries: {
      readonly geometries: ReadonlyArray<{
        readonly id?: string | number
        readonly type: "Polygon" | "MultiPolygon"
        readonly arcs: unknown
        readonly properties?: { readonly name?: string }
      }>
    }
  }
}

interface CountryPath {
  readonly id: string
  readonly name: string
  readonly normalizedName: string
  readonly d: string
  readonly cx: number
  readonly cy: number
}

const WORLD_W = 960
const WORLD_H = 500
const PROJ_SCALE = 174
const PROJ_CX = WORLD_W / 2
const PROJ_CY = WORLD_H * 0.54

/** Natural Earth I forward projection (degrees -> SVG viewBox coordinates). */
function project(lonDeg: number, latDeg: number): readonly [number, number] {
  const clampedLat = Math.max(-85, Math.min(85, latDeg))
  const lon = (lonDeg * Math.PI) / 180
  const phi = (clampedLat * Math.PI) / 180
  const phi2 = phi * phi
  const phi4 = phi2 * phi2
  const l = 0.8707 - 0.131979 * phi2 - 0.013791 * phi4 + 0.003971 * phi4 * phi2 - 0.001529 * phi4 * phi4
  const d = phi * (1.007226 + phi2 * (0.015085 + phi4 * (-0.044475 + 0.028874 * phi2 - 0.005916 * phi4)))
  return [PROJ_CX + lon * l * PROJ_SCALE, PROJ_CY - d * PROJ_SCALE] as const
}

function normalizeCountryKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  us: "united states of america",
  usa: "united states of america",
  "united states": "united states of america",
  uk: "united kingdom",
  gb: "united kingdom",
  britain: "united kingdom",
  pt: "portugal",
  es: "spain",
  fr: "france",
  de: "germany",
  it: "italy",
  nl: "netherlands",
  be: "belgium",
  ch: "switzerland",
  at: "austria",
  se: "sweden",
  no: "norway",
  dk: "denmark",
  fi: "finland",
  ie: "ireland",
  pl: "poland",
  cz: "czechia",
  "czech republic": "czechia",
  gr: "greece",
  tr: "turkey",
  ua: "ukraine",
  ru: "russia",
  ca: "canada",
  mx: "mexico",
  br: "brazil",
  ar: "argentina",
  cl: "chile",
  co: "colombia",
  pe: "peru",
  jp: "japan",
  cn: "china",
  in: "india",
  kr: "south korea",
  "korea": "south korea",
  vn: "vietnam",
  th: "thailand",
  id: "indonesia",
  my: "malaysia",
  ph: "philippines",
  au: "australia",
  nz: "new zealand",
  ae: "united arab emirates",
  uae: "united arab emirates",
  sa: "saudi arabia",
  il: "israel",
  eg: "egypt",
  za: "south africa",
  ng: "nigeria",
  ke: "kenya",
  ma: "morocco",
  tw: "taiwan",
}

function resolveCountryLookup(input: string): string {
  const norm = normalizeCountryKey(input)
  return COUNTRY_ALIASES[norm] ?? norm
}

let cachedCountries: readonly CountryPath[] | undefined

function getCountries(): readonly CountryPath[] {
  if (cachedCountries) return cachedCountries
  const topo = worldTopologyRaw as unknown as TopoArcs
  const scaleX = topo.transform?.scale[0] ?? 1
  const scaleY = topo.transform?.scale[1] ?? 1
  const transX = topo.transform?.translate[0] ?? 0
  const transY = topo.transform?.translate[1] ?? 0

  const decodedArcs: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = topo.arcs.map((arc) => {
    let x = 0
    let y = 0
    const pts: Array<readonly [number, number]> = []
    for (const [dx, dy] of arc) {
      x += dx
      y += dy
      pts.push([x * scaleX + transX, y * scaleY + transY])
    }
    return pts
  })

  const buildRing = (arcIndices: readonly number[]): { seg: string; minX: number; maxX: number; minY: number; maxY: number } => {
    const parts: string[] = []
    let prevLon: number | null = null
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity

    for (const idx of arcIndices) {
      const reversed = idx < 0
      const arc = decodedArcs[reversed ? ~idx : idx]
      if (!arc || arc.length === 0) continue
      const len = arc.length
      for (let i = 0; i < len; i++) {
        // Avoid duplicating shared arc junction vertices
        if (parts.length > 0 && i === 0) continue
        const [lon, lat] = arc[reversed ? len - 1 - i : i]!
        const [px, py] = project(lon, lat)
        if (px < minX) minX = px
        if (px > maxX) maxX = px
        if (py < minY) minY = py
        if (py > maxY) maxY = py
        const jump = prevLon !== null && Math.abs(lon - prevLon) > 170
        parts.push(`${parts.length === 0 || jump ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`)
        prevLon = lon
      }
    }
    return { seg: parts.length > 2 ? `${parts.join("")}Z` : "", minX, maxX, minY, maxY }
  }

  const out: CountryPath[] = []
  for (const geom of topo.objects.countries.geometries) {
    const name = geom.properties?.name ?? ""
    // Omit Antarctica for a crisp editorial framing
    if (name === "Antarctica" || String(geom.id) === "010") continue
    const polygons: readonly (readonly (readonly number[])[])[] =
      geom.type === "Polygon"
        ? [geom.arcs as readonly (readonly number[])[]]
        : (geom.arcs as readonly (readonly (readonly number[])[])[])

    const segs: string[] = []
    let bestArea = -1
    let cx = WORLD_W / 2
    let cy = WORLD_H / 2

    for (const poly of polygons) {
      for (let r = 0; r < poly.length; r++) {
        const ring = buildRing(poly[r]!)
        if (!ring.seg) continue
        segs.push(ring.seg)
        if (r === 0) {
          const area = Math.max(0, (ring.maxX - ring.minX) * (ring.maxY - ring.minY))
          if (area > bestArea) {
            bestArea = area
            cx = (ring.minX + ring.maxX) / 2
            cy = (ring.minY + ring.maxY) / 2
          }
        }
      }
    }
    if (segs.length === 0) continue
    out.push({
      id: String(geom.id ?? name),
      name,
      normalizedName: normalizeCountryKey(name),
      d: segs.join(" "),
      cx,
      cy,
    })
  }
  cachedCountries = out
  return out
}

interface ViewBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const REGION_BOXES: Readonly<Record<string, ViewBox>> = {
  world: { x: 18, y: 24, w: 924, h: 438 },
  europe: { x: 424, y: 48, w: 170, h: 122 },
  americas: { x: 86, y: 40, w: 324, h: 398 },
  "north-america": { x: 90, y: 46, w: 282, h: 196 },
  "south-america": { x: 224, y: 218, w: 196, h: 222 },
  asia: { x: 540, y: 58, w: 344, h: 256 },
  africa: { x: 408, y: 158, w: 214, h: 246 },
  oceania: { x: 678, y: 256, w: 230, h: 174 },
}

function clampBox(box: ViewBox): ViewBox {
  const minW = 120
  const maxW = WORLD_W
  const w = Math.max(minW, Math.min(maxW, box.w))
  const h = w * (WORLD_H / WORLD_W)
  const x = Math.max(0, Math.min(WORLD_W - w, box.x))
  const y = Math.max(0, Math.min(WORLD_H - h, box.y))
  return { x, y, w, h }
}

interface ParsedMarker {
  readonly lat: number
  readonly lon: number
  readonly x: number
  readonly y: number
  readonly label: string
  readonly value: string
  readonly detail: string
  readonly tone: string
  readonly pulse: boolean
  readonly action: unknown
}

interface ParsedRoute {
  readonly fromX: number
  readonly fromY: number
  readonly toX: number
  readonly toY: number
  readonly path: string
  readonly midX: number
  readonly midY: number
  readonly label: string
  readonly tone: string
  readonly dashed: boolean
}

interface ParsedHighlight {
  readonly lookup: string
  readonly label: string
  readonly value: string
  readonly tone: string
}

interface TooltipState {
  readonly x: number
  readonly y: number
  readonly title: string
  readonly value?: string
  readonly detail?: string
  readonly tone?: string
}

function resolveToneColor(tone: string, swatches: readonly string[], index: number): string {
  switch (tone) {
    case "good":
      return "var(--color-success)"
    case "warn":
      return "var(--color-warning)"
    case "bad":
      return "var(--color-danger)"
    case "accent":
      return swatches[0] ?? "var(--color-accent)"
    default:
      return swatches[index % Math.max(1, swatches.length)] ?? "var(--color-accent)"
  }
}

export function OpenUIMapView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const themeTick = useVizThemeTick()
  const countries = getCountries()

  const title = () => asString(props.node.props.title)
  const subtitle = () => asString(props.node.props.subtitle)
  const region = () => asString(props.node.props.region, "auto").toLowerCase()
  const palette = () => (props.node.props.palette as SurfacePalette | undefined) ?? props.ctx.palette()

  const swatches = createMemo(() => {
    void themeTick()
    return readSurfaceThemeTokens(palette()).palette
  })

  const markers = createMemo<readonly ParsedMarker[]>(() => {
    const out: ParsedMarker[] = []
    for (const item of asElements(props.node.props.markers)) {
      const lat = asNumber(item.props.lat)
      const lon = asNumber(item.props.lon)
      if (lat === undefined || lon === undefined) continue
      const [x, y] = project(lon, lat)
      out.push({
        lat,
        lon,
        x,
        y,
        label: asString(item.props.label),
        value: asString(item.props.value),
        detail: asString(item.props.detail),
        tone: asString(item.props.tone),
        pulse: Boolean(item.props.pulse),
        action: item.props.action,
      })
    }
    return out
  })

  const routes = createMemo<readonly ParsedRoute[]>(() => {
    const out: ParsedRoute[] = []
    for (const item of asElements(props.node.props.routes)) {
      const fromLat = asNumber(item.props.fromLat)
      const fromLon = asNumber(item.props.fromLon)
      const toLat = asNumber(item.props.toLat)
      const toLon = asNumber(item.props.toLon)
      if (fromLat === undefined || fromLon === undefined || toLat === undefined || toLon === undefined) continue
      const [x1, y1] = project(fromLon, fromLat)
      const [x2, y2] = project(toLon, toLat)
      const dx = x2 - x1
      const dy = y2 - y1
      const dist = Math.hypot(dx, dy)
      const lift = Math.min(72, Math.max(14, dist * 0.22))
      const mx = (x1 + x2) / 2
      const my = (y1 + y2) / 2 - lift
      // Quadratic midpoint at t = 0.5
      const midX = 0.25 * x1 + 0.5 * mx + 0.25 * x2
      const midY = 0.25 * y1 + 0.5 * my + 0.25 * y2
      out.push({
        fromX: x1,
        fromY: y1,
        toX: x2,
        toY: y2,
        path: `M${x1.toFixed(1)},${y1.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`,
        midX,
        midY,
        label: asString(item.props.label),
        tone: asString(item.props.tone),
        dashed: Boolean(item.props.dashed),
      })
    }
    return out
  })

  const highlightByCountry = createMemo(() => {
    const map = new Map<string, ParsedHighlight>()
    for (const item of asElements(props.node.props.highlights)) {
      const country = asString(item.props.country)
      if (!country) continue
      const lookup = resolveCountryLookup(country)
      map.set(lookup, {
        lookup,
        label: asString(item.props.label) || country,
        value: asString(item.props.value),
        tone: asString(item.props.tone, "accent"),
      })
    }
    return map
  })

  const baseBox = createMemo<ViewBox>(() => {
    const reg = region()
    if (reg !== "auto" && REGION_BOXES[reg]) return REGION_BOXES[reg]!

    const pts: Array<readonly [number, number]> = []
    for (const m of markers()) pts.push([m.x, m.y])
    for (const r of routes()) {
      pts.push([r.fromX, r.fromY], [r.toX, r.toY], [r.midX, r.midY])
    }
    const hl = highlightByCountry()
    if (pts.length === 0 && hl.size > 0) {
      for (const c of countries) {
        if (hl.has(c.normalizedName)) pts.push([c.cx, c.cy])
      }
    }
    if (pts.length === 0) return REGION_BOXES.world!

    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const [x, y] of pts) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    const spanX = maxX - minX
    const spanY = maxY - minY
    const padX = Math.max(64, spanX * 0.34)
    const padY = Math.max(44, spanY * 0.42)
    let w = Math.max(240, spanX + padX * 2)
    let h = Math.max(130, spanY + padY * 2)
    const targetRatio = WORLD_W / WORLD_H
    if (w / h < targetRatio) w = h * targetRatio
    else h = w / targetRatio
    if (w > WORLD_W * 0.85) return REGION_BOXES.world!
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    return clampBox({ x: cx - w / 2, y: cy - h / 2, w, h })
  })

  const [customBox, setCustomBox] = createSignal<ViewBox | null>(null)
  const viewBox = () => customBox() ?? baseBox()
  const isZoomed = () => customBox() !== null

  const [tooltip, setTooltip] = createSignal<TooltipState | null>(null)
  const [dragging, setDragging] = createSignal(false)
  let svgEl: SVGSVGElement | undefined
  let dragStart: { px: number; py: number; box: ViewBox } | null = null

  const zoomBy = (factor: number) => {
    const cur = viewBox()
    const nextW = cur.w * factor
    const nextH = nextW * (WORLD_H / WORLD_W)
    const cx = cur.x + cur.w / 2
    const cy = cur.y + cur.h / 2
    setCustomBox(clampBox({ x: cx - nextW / 2, y: cy - nextH / 2, w: nextW, h: nextH }))
  }

  const handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !svgEl) return
    if ((e.target as HTMLElement | null)?.closest("[data-map-interactive]")) return
    dragStart = { px: e.clientX, py: e.clientY, box: viewBox() }
    setDragging(true)
    svgEl.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: PointerEvent) => {
    if (!dragStart || !svgEl) return
    const rect = svgEl.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    // Match SVG's default preserveAspectRatio="xMidYMid meet" uniform content scale so panning tracks the pointer 1:1.
    let contentW = rect.width
    const contentH = (rect.width * dragStart.box.h) / dragStart.box.w
    if (contentH > rect.height) {
      contentW = (rect.height * dragStart.box.w) / dragStart.box.h
    }
    const scale = dragStart.box.w / Math.max(1, contentW)
    const dx = (e.clientX - dragStart.px) * scale
    const dy = (e.clientY - dragStart.py) * scale
    setCustomBox(
      clampBox({
        x: dragStart.box.x - dx,
        y: dragStart.box.y - dy,
        w: dragStart.box.w,
        h: dragStart.box.h,
      }),
    )
  }

  const handlePointerUp = (e: PointerEvent) => {
    if (!dragStart || !svgEl) return
    dragStart = null
    setDragging(false)
    if (svgEl.hasPointerCapture(e.pointerId)) svgEl.releasePointerCapture(e.pointerId)
  }

  const handleWheel = (e: WheelEvent) => {
    // Only zoom when user explicitly holds Ctrl/Meta so normal chat scrolling is never hijacked.
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    zoomBy(e.deltaY > 0 ? 1.25 : 0.8)
  }

  const pinScale = () => Math.max(0.32, Math.min(1.15, viewBox().w / WORLD_W))
  const showInlineLabels = () => markers().length <= 10

  // Convert SVG coordinates into % inside the visible viewBox for crisp HTML glass tooltips.
  const tooltipPos = createMemo(() => {
    const t = tooltip()
    if (!t) return null
    const vb = viewBox()
    const leftPct = Math.max(8, Math.min(92, ((t.x - vb.x) / vb.w) * 100))
    const topPct = Math.max(12, Math.min(86, ((t.y - vb.y) / vb.h) * 100))
    return { leftPct, topPct }
  })

  return (
    <div
      data-openui-map=""
      class="flex flex-col gap-2 rounded-16 bg-surface-raised p-3.5 shadow-xs"
    >
      <Show when={title() || subtitle()}>
        <div class="flex items-baseline justify-between gap-3 px-0.5">
          <div class="min-w-0">
            <Show when={title()}>
              <h4 class="truncate text-sm font-semibold text-fg-strong">{title()}</h4>
            </Show>
            <Show when={subtitle()}>
              <p class="truncate text-xs text-fg-muted">{subtitle()}</p>
            </Show>
          </div>
          <span class="shrink-0 rounded-6 bg-wash px-1.5 py-0.5 text-2xs font-medium capitalize text-fg-muted">
            {region() === "auto" ? "auto fit" : region().replace("-", " ")}
          </span>
        </div>
      </Show>

      <div class="relative overflow-hidden rounded-12 bg-surface-sunken">
        <svg
          ref={(el) => (svgEl = el)}
          viewBox={`${viewBox().x.toFixed(1)} ${viewBox().y.toFixed(1)} ${viewBox().w.toFixed(1)} ${viewBox().h.toFixed(1)}`}
          class={cn(
            "block aspect-16/9 w-full select-none touch-none",
            dragging() ? "cursor-grabbing" : "cursor-grab",
          )}
          role="img"
          aria-label={title() || "Interactive map"}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          onPointerLeave={() => setTooltip(null)}
        >
          {/* Subtle graticule lines */}
          <g stroke="var(--color-wash)" stroke-width={0.7 * pinScale()} fill="none">
            <line x1="0" y1={project(0, 0)[1]} x2={WORLD_W} y2={project(0, 0)[1]} stroke-dasharray={`${4 * pinScale()} ${4 * pinScale()}`} />
            <line x1="0" y1={project(0, 30)[1]} x2={WORLD_W} y2={project(0, 30)[1]} />
            <line x1="0" y1={project(0, -30)[1]} x2={WORLD_W} y2={project(0, -30)[1]} />
            <line x1="0" y1={project(0, 60)[1]} x2={WORLD_W} y2={project(0, 60)[1]} />
          </g>

          {/* Natural Earth 110m countries */}
          <g>
            <For each={countries}>
              {(country) => {
                const hl = () => highlightByCountry().get(country.normalizedName)
                const fill = () => {
                  const match = hl()
                  if (!match) return "var(--color-surface-raised)"
                  return resolveToneColor(match.tone, swatches(), 0)
                }
                return (
                  <path
                    d={country.d}
                    fill={fill()}
                    fill-opacity={hl() ? 0.34 : 1}
                    stroke={hl() ? fill() : "var(--color-surface-sunken)"}
                    stroke-width={(hl() ? 1.15 : 0.75) * pinScale()}
                    class="transition-opacity duration-(--speed-feedback)"
                    onPointerEnter={() => {
                      const match = hl()
                      if (match) {
                        setTooltip({
                          x: country.cx,
                          y: country.cy,
                          title: match.label,
                          value: match.value || undefined,
                          tone: match.tone,
                        })
                      }
                    }}
                  />
                )
              }}
            </For>
          </g>

          {/* Curved geodesic routes */}
          <g fill="none">
            <For each={routes()}>
              {(route, idx) => {
                const color = () => resolveToneColor(route.tone, swatches(), idx())
                return (
                  <g
                    data-map-interactive=""
                    class="cursor-pointer"
                    onPointerEnter={() => {
                      if (route.label) {
                        setTooltip({ x: route.midX, y: route.midY, title: route.label, tone: route.tone })
                      }
                    }}
                  >
                    <path
                      d={route.path}
                      stroke={color()}
                      stroke-width={2.1 * pinScale()}
                      stroke-linecap="round"
                      stroke-opacity="0.82"
                      stroke-dasharray={route.dashed ? `${5 * pinScale()} ${4 * pinScale()}` : undefined}
                    />
                    <path
                      d={route.path}
                      stroke="transparent"
                      stroke-width={12 * pinScale()}
                    />
                  </g>
                )
              }}
            </For>
          </g>

          {/* Interactive location markers */}
          <g>
            <For each={markers()}>
              {(marker, idx) => {
                const color = () => resolveToneColor(marker.tone, swatches(), idx())
                const clickable = () => Boolean(marker.action)
                const r = () => 5.5 * pinScale()
                return (
                  <g
                    data-map-interactive=""
                    data-map-marker={marker.label}
                    class={cn(clickable() ? "cursor-pointer" : "cursor-default")}
                    onPointerEnter={() =>
                      setTooltip({
                        x: marker.x,
                        y: marker.y,
                        title: marker.label,
                        value: marker.value || undefined,
                        detail: marker.detail || undefined,
                        tone: marker.tone,
                      })
                    }
                    onClick={() => {
                      setTooltip({
                        x: marker.x,
                        y: marker.y,
                        title: marker.label,
                        value: marker.value || undefined,
                        detail: marker.detail || undefined,
                        tone: marker.tone,
                      })
                      if (marker.action) {
                        props.ctx.runAction(marker.action, `map:${marker.label}`)
                      }
                    }}
                  >
                    <Show when={marker.pulse}>
                      <circle
                        cx={marker.x}
                        cy={marker.y}
                        r={r() * 2.4}
                        fill={color()}
                        fill-opacity="0.16"
                        class="animate-pulse"
                      />
                    </Show>
                    <circle
                      cx={marker.x}
                      cy={marker.y}
                      r={r() * 1.55}
                      fill={color()}
                      fill-opacity="0.22"
                    />
                    <circle
                      cx={marker.x}
                      cy={marker.y}
                      r={r()}
                      fill={color()}
                      stroke="var(--color-surface-sunken)"
                      stroke-width={1.5 * pinScale()}
                    />
                    <Show when={showInlineLabels() && marker.label}>
                      <text
                        x={marker.x + r() * 1.75}
                        y={marker.y + r() * 0.55}
                        font-size={String(11 * pinScale())}
                        font-weight="500"
                        fill="var(--color-fg-strong)"
                        paint-order="stroke"
                        stroke="var(--color-surface-sunken)"
                        stroke-width={3.2 * pinScale()}
                        stroke-linejoin="round"
                      >
                        {marker.label}
                      </text>
                    </Show>
                  </g>
                )
              }}
            </For>
          </g>
        </svg>

        {/* Quiet zoom/reset controls */}
        <div class="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-10 bg-surface-raised p-1 shadow-sm">
          <IconButton
            label="Zoom in"
            size="icon-xs"
            onClick={() => zoomBy(0.72)}
          >
            <Icon name="plus" class="size-3.5" />
          </IconButton>
          <IconButton
            label="Zoom out"
            size="icon-xs"
            onClick={() => zoomBy(1.38)}
          >
            <Icon name="minus" class="size-3.5" />
          </IconButton>
          <Show when={isZoomed()}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCustomBox(null)}
            >
              Reset
            </Button>
          </Show>
        </div>

        {/* Frosted glass hover/tap tooltip */}
        <Show when={tooltipPos()}>
          {(pos) => {
            const t = () => tooltip()
            return (
              <Show when={t()}>
                {(tip) => (
                  <div
                    class="glass pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-10 px-2.5 py-1.5 shadow-high"
                    style={{
                      left: `${pos().leftPct}%`,
                      top: `${Math.max(14, pos().topPct - 3)}%`,
                    }}
                  >
                    <div class="flex items-baseline gap-2 whitespace-nowrap">
                      <span class="text-xs font-semibold text-fg-strong">{tip().title}</span>
                      <Show when={tip().value}>
                        <span class="font-mono text-xs font-semibold tabular-nums text-accent">{tip().value}</span>
                      </Show>
                    </div>
                    <Show when={tip().detail}>
                      <p class="mt-0.5 max-w-48 text-2xs text-fg-muted">{tip().detail}</p>
                    </Show>
                  </div>
                )}
              </Show>
            )
          }}
        </Show>
      </div>
    </div>
  )
}
