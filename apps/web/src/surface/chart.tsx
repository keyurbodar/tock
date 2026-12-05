import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js"
import type { BreakdownItem, ChartSeries, ChartVariant, SurfacePalette } from "@tock/protocol/surface"
import { Button } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { Morph } from "~/components/ui/morph"
import { lazyModule } from "~/lib/lazy"
import type * as EChartsEngine from "./echarts/engine"
import { formatPaletteLabel, nextPaletteName, readSurfaceThemeTokens, useVizThemeTick } from "./rough-svg"

const [engineMod, setEngineMod] = createSignal<typeof EChartsEngine>()
const loadECharts = lazyModule(() => import("./echarts/engine").then((m) => void setEngineMod(() => m)))

const formatVal = (v: number, unit?: string) => {
  const formatted = Number.isInteger(v)
    ? v.toLocaleString()
    : v.toLocaleString(undefined, { maximumFractionDigits: 2 })
  return unit ? `${formatted} ${unit}` : formatted
}

export function SurfaceChart(props: {
  title?: string
  variant: ChartVariant
  labels: readonly string[]
  series: readonly ChartSeries[]
  unit?: string
  palette?: SurfacePalette
}) {
  void loadECharts()
  let host!: HTMLDivElement
  const themeTick = useVizThemeTick()
  const [width, setWidth] = createSignal(480)
  const [paletteOverride, setPaletteOverride] = createSignal<SurfacePalette | undefined>(undefined)
  const activePalette = () => paletteOverride() ?? props.palette
  createEffect(
    () => props.palette,
    () => void setPaletteOverride(undefined),
  )
  let instance: EChartsEngine.EChartsInstance | undefined

  const heightPx = () => {
    switch (props.variant) {
      case "sparkline":
        return 84
      case "pie":
      case "donut":
      case "radar":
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
    if (props.variant === "pie" || props.variant === "donut") {
      return props.labels.map((label, i) => ({ name: label, color: legendColors()[i % legendColors().length]! }))
    }
    return props.series.length > 1
      ? props.series.map((s, i) => ({ name: s.name, color: legendColors()[i % legendColors().length]! }))
      : []
  })

  const sparkLast = createMemo(() => {
    if (props.variant !== "sparkline") return undefined
    const vals = props.series[0]?.values
    if (!vals || vals.length === 0) return undefined
    return vals[vals.length - 1]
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

  onSettled(() => {
    if (!host) return
    const measure = () => {
      const next = Math.round(host.clientWidth)
      if (next > 0) setWidth(next)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(host)
    return () => {
      ro.disconnect()
      instance?.dispose()
      instance = undefined
    }
  })

  createEffect(
    () => [engineMod(), themeTick(), props.variant, props.labels, props.series, props.unit, activePalette(), width()] as const,
    ([mod, , variant, labels, series, unit, palette, w]) => {
      if (!mod || !host) return
      instance ??= mod.initECharts(host)
      const theme = mod.readLiveVizTheme(palette)
      const option = mod.buildChartOption({ variant, labels, series, unit, palette, width: w }, theme)
      instance.setOption(option, { notMerge: true })
    },
  )

  const paletteButton = (corner: boolean) => (
    <Button
      type="button"
      size="xs"
      variant="ghost-muted"
      class={
        corner
          ? "absolute top-1 right-1 z-10 h-6 gap-1 rounded-6 bg-control px-1.5 text-xs opacity-0 transition-opacity duration-(--speed-feedback) ease-out-quint group-hover/chart:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          : "h-6 gap-1 rounded-6 px-1.5 text-xs opacity-0 transition-opacity duration-(--speed-feedback) ease-out-quint group-hover/chart:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
      }
      aria-label={`Palette ${formatPaletteLabel(activePalette())}. Change colors`}
      title="Cycle chart color palette"
      onClick={() => setPaletteOverride(nextPaletteName(untrack(activePalette), untrack(() => props.palette)))}
    >
      <Icon name="palette" class="size-3" />
      <span>{formatPaletteLabel(activePalette())}</span>
    </Button>
  )

  return (
    <div class="group/chart relative flex flex-col gap-2" data-surface-chart={props.variant}>
      <Show when={hasHeader()} fallback={paletteButton(true)}>
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div class="flex items-baseline gap-2">
            <Show when={props.title}>
              <span class="text-sm font-medium text-fg-strong">{props.title}</span>
            </Show>
            <Show when={sparkLast() !== undefined}>
              <span class="font-mono text-xs font-medium text-fg-muted tabular-nums">
                {formatVal(sparkLast()!, props.unit)}
              </span>
            </Show>
          </div>
          <div class="flex flex-wrap items-center gap-2.5 text-fg-muted">
            <Show when={legendItems().length > 0}>
              <div class="flex flex-wrap items-center gap-3">
                <For each={legendItems()}>
                  {(item) => (
                    <span class="inline-flex items-center gap-1.5">
                      <span class="size-2 shrink-0 rounded-2 bg-(--viz)" style={{ "--viz": item.color }} />
                      <span>{item.name}</span>
                    </span>
                  )}
                </For>
              </div>
            </Show>
            {paletteButton(false)}
          </div>
        </div>
      </Show>
      <div
        ref={host}
        role="img"
        aria-label={ariaLabel()}
        class="w-full min-w-0 select-none"
        style={{ height: `${heightPx()}px` }}
      />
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
          <span class="text-sm font-medium text-fg-strong">{props.title}</span>
        </Show>
        <span class="font-mono text-sm font-medium text-fg-strong tabular-nums">
          <Morph text={formatVal(total(), props.unit)} numbers />
        </span>
      </div>

      <div class="flex h-2.5 w-full overflow-hidden rounded-rounded bg-surface-sunken">
        <For each={props.items}>
          {(item, i) => {
            const current = () => valueOf(item)
            const color = () => paletteColors()[i() % paletteColors().length]!
            const pct = () => (total() > 0 ? (Math.max(0, current()) / total()) * 100 : 0)
            return (
              <div
                class="h-full bg-(--viz) transition-[width] duration-(--speed-feedback) ease-out-quint"
                style={{ width: `${pct()}%`, "--viz": color() }}
                title={`${item.label}: ${formatVal(current(), props.unit)}`}
              />
            )
          }}
        </For>
      </div>

      <div class="flex flex-col gap-1.5">
        <For each={props.items}>
          {(item, i) => {
            const current = () => valueOf(item)
            const color = () => paletteColors()[i() % paletteColors().length]!
            const pct = () => (total() > 0 ? Math.round((Math.max(0, current()) / total()) * 100) : 0)
            return (
              <div class="flex items-center justify-between gap-2 rounded-6 bg-wash-faint px-2.5 py-1.5 text-sm">
                <div class="flex min-w-0 items-center gap-2">
                  <span class="size-2 shrink-0 rounded-2 bg-(--viz)" style={{ "--viz": color() }} />
                  <span class="truncate text-fg">{item.label}</span>
                  <Show when={item.note}>
                    <span class="truncate text-xs text-fg-muted">{item.note}</span>
                  </Show>
                </div>
                <div class="flex shrink-0 items-center gap-2 tabular-nums">
                  <span class="font-mono text-xs text-fg-muted">{pct()}%</span>
                  <Show
                    when={item.field && !props.disabled}
                    fallback={<span class="font-mono text-xs font-medium text-fg-strong">{formatVal(current(), props.unit)}</span>}
                  >
                    <BreakdownNumberInput
                      label={item.label}
                      value={current()}
                      onChange={(next) => item.field && props.onChangeValue(item.field, next)}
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
