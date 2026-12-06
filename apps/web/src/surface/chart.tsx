import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js"
import type { BreakdownItem, ChartSeries, ChartVariant, SurfacePalette } from "@tock/protocol/surface"
import { isLightboxOpen, openLightbox } from "~/chat/lightbox-state"
import { Button } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { Skeleton } from "~/components/ui/skeleton"
import { lazyModule } from "~/lib/lazy"
import { prefersReducedMotion, speed } from "~/lib/motion"
import type * as EChartsEngine from "./echarts/engine"
import {
  formatPaletteLabel,
  nextPaletteName,
  readSurfaceThemeTokens,
  serializeSvgMarkup,
  svgToLightboxUrl,
  useVizThemeTick,
} from "./rough-svg"
import { cacheHash, isTimelineScrolling, observeNearViewport, readCachedSvg, writeCachedSvg } from "./viz-cache"

const [engineMod, setEngineMod] = createSignal<typeof EChartsEngine>()
const loadECharts = lazyModule(() => import("./echarts/engine").then((m) => void setEngineMod(() => m)))

const formatVal = (v: number, unit?: string) => {
  const formatted = Number.isInteger(v)
    ? v.toLocaleString()
    : v.toLocaleString(undefined, { maximumFractionDigits: 2 })
  return unit ? `${formatted} ${unit}` : formatted
}

const SLICE_VARIANTS: ReadonlySet<ChartVariant> = new Set(["pie", "donut", "funnel", "treemap"])

/** How long a resize must pause before the chart takes the new width. */
const RESIZE_SETTLE_MS = 80

export function SurfaceChart(props: {
  title?: string
  variant: ChartVariant
  labels: readonly string[]
  series: readonly ChartSeries[]
  unit?: string
  palette?: SurfacePalette
  hidePalettePill?: boolean
  selectedLabel?: string
  onSelectLabel?: (label: string) => void
  target?: number
  targetLabel?: string
}) {
  void loadECharts()
  let host!: HTMLDivElement
  let previewEl: HTMLDivElement | undefined
  const themeTick = useVizThemeTick()
  const [width, setWidth] = createSignal(0)
  const [nearViewport, setNearViewport] = createSignal(false)
  const [liveReady, setLiveReady] = createSignal(false)
  const [cachedSnapshot, setCachedSnapshot] = createSignal<{ readonly key: string; readonly markup: string }>()
  const [hiddenIndices, setHiddenIndices] = createSignal<ReadonlySet<number>>(new Set())
  const [paletteOverride, setPaletteOverride] = createSignal<SurfacePalette | undefined>(undefined)
  const activePalette = () => paletteOverride() ?? props.palette
  createEffect(
    () => props.palette,
    () => void setPaletteOverride(undefined),
  )

  let instance: EChartsEngine.EChartsInstance | undefined
  let snapshotFrame: number | undefined
  let snapshotTimer: ReturnType<typeof setTimeout> | undefined
  let snapshotOff: (() => void) | undefined
  let renderedSignature = ""
  let renderedWidth = -1
  let renderedVariant: ChartVariant | undefined

  const heightPx = () => {
    switch (props.variant) {
      case "sparkline":
        return 84
      case "pie":
      case "donut":
      case "radar":
      case "radial-bar":
      case "funnel":
      case "gauge":
      case "treemap":
        return 240
      default:
        return 220
    }
  }

  const legendColors = createMemo(() => {
    void themeTick()
    const pal = activePalette()
    const mod = engineMod()
    if (mod) return mod.readLiveVizTheme(pal).colors
    return readSurfaceThemeTokens(pal).palette
  })

  const legendItems = createMemo(() => {
    const colors = legendColors()
    const paletteAt = (i: number) => colors[i % colors.length]!
    if (SLICE_VARIANTS.has(props.variant) || (props.variant === "radial-bar" && props.series.length === 1)) {
      const count = Math.max(props.labels.length, props.series[0]?.values.length ?? 0)
      return Array.from({ length: count }, (_, i) => ({
        index: i,
        name: props.labels[i] || `Item ${i + 1}`,
        color: paletteAt(i),
      }))
    }
    if (props.variant === "gauge") return []
    return props.series.length > 1
      ? props.series.map((s, i) => ({ index: i, name: String(s.name ?? `Series ${i + 1}`), color: paletteAt(i) }))
      : []
  })

  // Reset legend selection only when the chart variant changes; prune out-of-range indices on streaming data updates.
  createEffect(
    () => props.variant,
    () => {
      if (untrack(hiddenIndices).size > 0) setHiddenIndices(new Set<number>())
    },
  )
  createEffect(
    () => legendItems().length,
    (count) => {
      const cur = untrack(hiddenIndices)
      if (cur.size === 0) return
      let changed = false
      const next = new Set<number>()
      for (const idx of cur) {
        if (idx >= 0 && idx < count) next.add(idx)
        else changed = true
      }
      if (changed) setHiddenIndices(next)
    },
  )

  const sparkLast = createMemo(() => {
    if (props.variant !== "sparkline") return undefined
    const vals = props.series[0]?.values
    if (!vals || vals.length === 0) return undefined
    return vals[vals.length - 1]
  })

  const sparkDelta = createMemo(() => {
    if (props.variant !== "sparkline") return undefined
    const vals = props.series[0]?.values
    if (!vals || vals.length < 2) return undefined
    const last = vals[vals.length - 1]!
    const prev = vals[vals.length - 2]!
    if (!Number.isFinite(last) || !Number.isFinite(prev) || prev === 0) return undefined
    return ((last - prev) / Math.abs(prev)) * 100
  })

  const ariaLabel = createMemo(() => {
    const head = props.title ?? `${props.variant} chart`
    const summary = props.series
      .slice(0, 3)
      .map((s) => `${s.name}: ${s.values.slice(0, 8).map((v) => formatVal(v, props.unit)).join(", ")}`)
      .join("; ")
    return summary ? `${head}. ${summary}` : head
  })

  const hasHeader = () => Boolean(props.title) || legendItems().length > 0 || sparkLast() !== undefined

  const cacheKey = createMemo(() => {
    const palette = activePalette()
    const paletteKey = Array.isArray(palette) ? palette.join(",") : (palette ?? "")
    const hidden = [...hiddenIndices()].sort((a, b) => a - b).join("\u0001")
    return cacheHash(
      [
        "surface-chart",
        props.variant,
        props.labels.join("\u0001"),
        props.series.map((s) => `${s.name}\u0002${s.values.join(",")}`).join("\u0003"),
        props.unit ?? "",
        paletteKey,
        props.selectedLabel ?? "",
        props.target !== undefined ? String(props.target) : "",
        props.targetLabel ?? "",
        String(themeTick()),
        hidden,
        String(width()),
      ].join("|"),
    )
  })

  const activeCachedMarkup = createMemo(() => {
    if (liveReady()) return undefined
    const snap = cachedSnapshot()
    return snap && snap.key === cacheKey() ? snap.markup : undefined
  })

  const toggleSeries = (index: number) => {
    setHiddenIndices((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  const clearSnapshotTimers = () => {
    snapshotOff?.()
    snapshotOff = undefined
    if (snapshotFrame !== undefined) {
      cancelAnimationFrame(snapshotFrame)
      snapshotFrame = undefined
    }
    if (snapshotTimer !== undefined) {
      clearTimeout(snapshotTimer)
      snapshotTimer = undefined
    }
  }

  const captureSnapshot = (key: string) => {
    if (!instance || !host) return
    clearSnapshotTimers()
    let captured = false
    const capture = () => {
      if (captured) return
      captured = true
      clearSnapshotTimers()
      const svg = host.querySelector("svg")
      if (!svg) return
      const w = width()
      const height = heightPx()
      if (w <= 0) return
      const markup = serializeSvgMarkup(svg as SVGSVGElement, { size: { width: w, height } })
      writeCachedSvg(key, { markup, height })
      setCachedSnapshot(undefined)
    }
    if (prefersReducedMotion()) {
      snapshotFrame = requestAnimationFrame(capture)
    } else {
      instance.on("finished", capture)
      snapshotOff = () => instance?.off("finished", capture)
      snapshotTimer = setTimeout(capture, speed("snap") * 3)
    }
  }

  onSettled(() => {
    if (!host) return
    const measure = () => {
      const next = Math.round(host.clientWidth)
      setWidth(next)
    }
    measure()
    // A resize drag reports a new width every frame, and each one re-lays the chart out: the last width wins, once the
    // drag has paused for a moment.
    let resizeTimer: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => {
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(measure, RESIZE_SETTLE_MS)
    })
    ro.observe(host)
    const unobserve = observeNearViewport(host, setNearViewport)
    return () => {
      clearTimeout(resizeTimer)
      ro.disconnect()
      unobserve()
      clearSnapshotTimers()
      instance?.dispatchAction({ type: "hideTip" })
      instance?.dispose()
      instance = undefined
    }
  })

  createEffect(
    () => cacheKey(),
    (key) => {
      if (liveReady()) return
      const cached = readCachedSvg(key)
      setCachedSnapshot(cached ? { key, markup: cached.markup } : undefined)
    },
  )

  createEffect(
    () => isTimelineScrolling(),
    (scrolling) => {
      if (scrolling) instance?.dispatchAction({ type: "hideTip" })
    },
  )

  createEffect(
    () =>
      [
        engineMod(),
        themeTick(),
        props.variant,
        props.labels,
        props.series,
        props.unit,
        activePalette(),
        props.selectedLabel,
        props.target,
        props.targetLabel,
        width(),
        hiddenIndices(),
        nearViewport(),
        isTimelineScrolling(),
      ] as const,
    ([mod, , variant, labels, series, unit, palette, selectedLabel, target, targetLabel, w, hidden, near, scrolling]) => {
      if (!mod || !host || w <= 0 || !near || scrolling) return
      const signature = cacheKey()
      if (instance && signature === renderedSignature && w === renderedWidth) return
      if (!instance) {
        instance = mod.initECharts(host)
        instance.on("click", "series", (params: { name?: unknown; dataIndex?: unknown; value?: unknown }) => {
          const cb = props.onSelectLabel
          if (!cb) return
          const nameLabel = typeof params.name === "string" ? params.name.trim() : ""
          const scatterLabel =
            props.variant === "scatter" && Array.isArray(params.value) && typeof params.value[0] === "string"
              ? params.value[0].trim()
              : ""
          const allowIndexFallback = props.variant !== "scatter" && props.variant !== "pie" && props.variant !== "donut"
          const indexLabel =
            allowIndexFallback && typeof params.dataIndex === "number"
              ? (props.labels[params.dataIndex] ?? "").trim()
              : ""
          const label = nameLabel || scatterLabel || indexLabel
          if (label) cb(label)
        })
      }
      instance.dispatchAction({ type: "hideTip" })
      // Keep ZRender's SVG pointer coordinate space in lockstep with the laid-out container before every paint.
      instance.resize({ width: w, height: heightPx() })
      const theme = mod.readLiveVizTheme(palette)
      const option = mod.buildChartOption(
        { variant, labels, series, unit, palette, width: w, hiddenIndices: hidden, selectedLabel, target, targetLabel },
        theme,
      )
      const sameVariantUpdate = renderedVariant === variant
      instance.setOption(
        option,
        sameVariantUpdate
          ? { notMerge: false, replaceMerge: ["series", "xAxis", "yAxis", "polar", "angleAxis", "radiusAxis", "radar", "graphic"] }
          : { notMerge: true },
      )
      renderedSignature = signature
      renderedWidth = w
      renderedVariant = variant
      if (!liveReady()) setLiveReady(true)
      captureSnapshot(signature)
    },
  )

  const expandChart = (trigger: HTMLElement) => {
    if (isLightboxOpen()) return
    const svg = host?.querySelector("svg") ?? previewEl?.querySelector("svg")
    if (!svg) return
    const w = width() || Math.round(svg.getBoundingClientRect().width) || 640
    const nextUrl = svgToLightboxUrl(svg as SVGSVGElement, { size: { width: w, height: heightPx() } })
    const opened = openLightbox(
      [{ id: `chart-${cacheKey()}`, name: `${props.title || "Chart"}.svg`, src: nextUrl, revokeOnClose: true }],
      0,
      trigger,
    )
    if (!opened) URL.revokeObjectURL(nextUrl)
  }

  const toolbar = () => (
    <div class="flex items-center gap-0.5 rounded-lg bg-fill-control p-0.5 opacity-0 transition-opacity duration-snap ease-out group-hover/chart:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
      <Show when={!props.hidePalettePill}>
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          class="h-6 gap-1 rounded-md px-1.5 text-caption"
          aria-label={`Palette ${formatPaletteLabel(activePalette())}. Change colors`}
          title="Cycle chart color palette"
          onClick={() => setPaletteOverride(nextPaletteName(untrack(activePalette), untrack(() => props.palette)))}
        >
          <Icon name="palette" class="size-3" />
          <span>{formatPaletteLabel(activePalette())}</span>
        </Button>
      </Show>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost-muted"
        class="size-6 rounded-md"
        aria-label="Expand chart"
        title="Expand chart"
        onClick={(e) => expandChart(e.currentTarget)}
      >
        <Icon name="arrow-square-out" class="size-3" />
      </Button>
    </div>
  )

  const legend = () => (
    <div class="flex flex-wrap items-center gap-1 text-secondary">
      <For each={legendItems()} keyed={false}>
        {(item) => {
          const hidden = () => hiddenIndices().has(item().index)
          return (
            <Button
              type="button"
              size="xs"
              variant="ghost-muted"
              class="h-5 gap-1.5 rounded-md px-1 text-caption font-normal"
              aria-pressed={hidden() ? "false" : "true"}
              aria-label={`${item().name}. ${hidden() ? "Show" : "Hide"}`}
              onClick={() => toggleSeries(item().index)}
            >
              <span class="size-2 shrink-0 rounded-xs bg-(--viz)" style={{ "--viz": item().color }} />
              <span class={hidden() ? "opacity-40" : undefined}>{item().name}</span>
            </Button>
          )
        }}
      </For>
    </div>
  )

  return (
    <div class="group/chart relative flex flex-col gap-2" data-surface-chart={props.variant}>
      <Show
        when={hasHeader()}
        fallback={<div class="absolute top-0 right-0 z-10">{toolbar()}</div>}
      >
        <div class="flex min-h-6 flex-wrap items-center justify-between gap-2 text-caption">
          <div class="flex min-w-0 items-baseline gap-2">
            <Show when={props.title}>
              <span class="truncate text-body font-medium text-primary">{props.title}</span>
            </Show>
            <Show when={sparkLast() !== undefined}>
              <span class="font-mono text-caption font-medium text-secondary tabular-nums">
                {formatVal(sparkLast()!, props.unit)}
              </span>
            </Show>
            <Show when={sparkDelta() !== undefined}>
              <span
                class={
                  "rounded-sm bg-neutral px-1.5 py-0.5 font-mono text-caption font-medium tabular-nums " +
                  (sparkDelta()! >= 0 ? "text-success" : "text-danger")
                }
              >
                {sparkDelta()! >= 0 ? "+" : ""}
                {sparkDelta()!.toFixed(1)}%
              </span>
            </Show>
          </div>
          <div class="flex flex-wrap items-center gap-2.5">
            <Show when={legendItems().length > 0}>{legend()}</Show>
            {toolbar()}
          </div>
        </div>
      </Show>
      <div class="relative w-full min-w-0" style={{ height: `${heightPx()}px` }}>
        <div
          ref={host}
          role="img"
          aria-label={ariaLabel()}
          class={props.onSelectLabel ? "h-full w-full cursor-pointer select-none" : "h-full w-full select-none"}
        />
        <Show when={!liveReady() && !activeCachedMarkup()}>
          <div class="absolute inset-0">
            <Skeleton
              loading
              id={`surface-chart-${props.variant}-${heightPx()}`}
              label="Loading chart"
              class="h-full"
              contentClass="h-full"
            >
              <div class="h-full w-full rounded-lg bg-neutral" />
            </Skeleton>
          </div>
        </Show>
        <Show when={activeCachedMarkup()}>
          {(markup) => (
            <div
              ref={(el) => {
                previewEl = el
              }}
              class="pointer-events-none absolute inset-0 overflow-hidden rounded-lg [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
              aria-hidden="true"
              innerHTML={markup()}
            />
          )}
        </Show>
      </div>
    </div>
  )
}

function BreakdownNumberInput(props: {
  label: string
  value: number
  onChange: (next: number) => void
}) {
  const [text, setText] = createSignal(String(props.value))
  const [focused, setFocused] = createSignal(false)

  createEffect(
    () => props.value,
    (v) => {
      if (!focused()) setText(String(v))
    },
  )

  return (
    <Input
      type="text"
      inputmode="decimal"
      value={text()}
      aria-label={props.label}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false)
        const parsed = Number(text().trim())
        if (text().trim() === "" || !Number.isFinite(parsed) || parsed < 0) {
          setText(String(props.value))
        } else {
          setText(String(parsed))
          props.onChange(parsed)
        }
      }}
      onInput={(e) => {
        const raw = e.currentTarget.value
        setText(raw)
        if (raw.trim() === "") return
        const next = Number(raw)
        if (Number.isFinite(next) && next >= 0) props.onChange(next)
      }}
      class="min-w-24 w-28 text-right font-mono tabular-nums"
    />
  )
}

export function SurfaceBreakdown(props: {
  title?: string
  unit?: string
  palette?: SurfacePalette
  items: readonly BreakdownItem[]
  disabled?: boolean
  readValue: (field: string, fallback: number) => number
  onChangeValue: (field: string, value: number) => void
}) {
  const themeTick = useVizThemeTick()
  const paletteColors = createMemo(() => {
    void themeTick()
    const mod = engineMod()
    if (mod) return mod.readLiveVizTheme(props.palette).colors
    return readSurfaceThemeTokens(props.palette).palette
  })

  const valueOf = (item: BreakdownItem) => (item.field ? props.readValue(item.field, item.value) : item.value)
  const total = createMemo(() => props.items.reduce((sum, item) => sum + Math.max(0, valueOf(item)), 0))

  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex items-baseline justify-between gap-2">
        <Show when={props.title}>
          <span class="text-body font-medium text-primary">{props.title}</span>
        </Show>
        <span class="font-mono text-body font-medium text-primary tabular-nums">
          {formatVal(total(), props.unit)}
        </span>
      </div>

      <div class="flex h-2.5 w-full overflow-hidden rounded-full bg-neutral">
        <For each={props.items} keyed={false}>
          {(item, i) => {
            const current = () => valueOf(item())
            const color = () => paletteColors()[i % paletteColors().length]!
            const pct = () => (total() > 0 ? (Math.max(0, current()) / total()) * 100 : 0)
            return (
              <div
                class="h-full bg-(--viz) transition-[width] duration-snap ease-out"
                style={{ width: `${pct()}%`, "--viz": color() }}
                title={`${item().label}: ${formatVal(current(), props.unit)}`}
              />
            )
          }}
        </For>
      </div>

      <div class="flex flex-col gap-1.5">
        <For each={props.items} keyed={false}>
          {(item, i) => {
            const current = () => valueOf(item())
            const color = () => paletteColors()[i % paletteColors().length]!
            const pct = () => (total() > 0 ? Math.round((Math.max(0, current()) / total()) * 100) : 0)
            return (
              <div class="flex items-center justify-between gap-2 rounded-md bg-neutral px-2.5 py-1.5 text-body">
                <div class="flex min-w-0 items-center gap-2">
                  <span class="size-2 shrink-0 rounded-xs bg-(--viz)" style={{ "--viz": color() }} />
                  <span class="truncate text-primary">{item().label}</span>
                  <Show when={item().note}>
                    <span class="truncate text-caption text-secondary">{item().note}</span>
                  </Show>
                </div>
                <div class="flex shrink-0 items-center gap-2 tabular-nums">
                  <span class="font-mono text-caption text-secondary">{pct()}%</span>
                  <Show
                    when={item().field && !props.disabled}
                    fallback={<span class="font-mono text-caption font-medium text-primary">{formatVal(current(), props.unit)}</span>}
                  >
                    <BreakdownNumberInput
                      label={item().label}
                      value={current()}
                      onChange={(next) => {
                        const field = item().field
                        if (field) props.onChangeValue(field, next)
                      }}
                    />
                  </Show>
                </div>
              </div>
            )
          }}
        </For>
      </div>
    </div>
  )
}
