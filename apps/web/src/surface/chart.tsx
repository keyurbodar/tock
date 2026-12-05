import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js"
import { resolveVizPalette, type BreakdownItem, type ChartSeries, type ChartVariant, type SurfacePalette } from "@tock/protocol/surface"
import { Input } from "~/components/ui/field"
import { Morph } from "~/components/ui/morph"
import { lazyModule } from "~/lib/lazy"
import type * as EChartsEngine from "./echarts/engine"

const [engineMod, setEngineMod] = createSignal<typeof EChartsEngine>()
const loadECharts = lazyModule(() => import("./echarts/engine").then((m) => void setEngineMod(() => m)))

const formatVal = (v: number, unit?: string) => {
  const formatted = Number.isInteger(v)
    ? v.toLocaleString()
    : v.toLocaleString(undefined, { maximumFractionDigits: 2 })
  return unit ? `${formatted} ${unit}` : formatted
}

function useThemeTick() {
  const [tick, setTick] = createSignal(0)
  if (typeof MutationObserver !== "undefined") {
    const mo = new MutationObserver(() => setTick((t) => t + 1))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-viz-theme"] })
    onCleanup(() => mo.disconnect())
  }
  return tick
}

function readDefaultVizColors(): { readonly scheme: "light" | "dark"; readonly colors: readonly string[] } {
  const root = document.documentElement
  const css = getComputedStyle(root)
  const scheme: "light" | "dark" = root.classList.contains("dark") ? "dark" : "light"
  const colors: string[] = []
  for (let i = 1; i <= 8; i += 1) {
    const val = css.getPropertyValue(`--color-viz-${i}`).trim()
    if (val) colors.push(val)
  }
  return { scheme, colors }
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
  const themeTick = useThemeTick()
  const [width, setWidth] = createSignal(480)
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
    const mod = engineMod()
    if (mod) return mod.readLiveVizTheme(props.palette).colors
    const { scheme, colors } = readDefaultVizColors()
    return resolveVizPalette(props.palette, scheme, colors)
  })

  const legendItems = createMemo(() => {
    if (props.variant === "pie" || props.variant === "donut") {
      return props.labels.map((label, i) => ({ name: label, color: legendColors()[i % legendColors().length]! }))
    }
    return props.series.length > 1
      ? props.series.map((s, i) => ({ name: s.name, color: legendColors()[i % legendColors().length]! }))
      : []
  })

  onSettled(() => {
    if (!host) return
    const measure = () => {
      const next = Math.round(host.clientWidth)
      if (next > 0) {
        setWidth(next)
        instance?.resize()
      }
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
    () => [engineMod(), themeTick(), props.variant, props.labels, props.series, props.unit, props.palette, width()] as const,
    ([mod, , variant, labels, series, unit, palette, w]) => {
      if (!mod || !host) return
      instance ??= mod.initECharts(host)
      const theme = mod.readLiveVizTheme(palette)
      const option = mod.buildChartOption({ variant, labels, series, unit, palette, width: w }, theme)
      instance.setOption(option, { notMerge: true })
    },
  )

  return (
    <div class="flex flex-col gap-2">
      <Show when={props.title || legendItems().length > 0}>
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <Show when={props.title}>
            <span class="font-medium text-fg-strong">{props.title}</span>
          </Show>
          <Show when={legendItems().length > 0}>
            <div class="flex flex-wrap items-center gap-3 text-fg-muted">
              <For each={legendItems()}>
                {(item) => (
                  <span class="inline-flex items-center gap-1.5">
                    <span class="size-2 shrink-0 rounded-2" style={{ background: item.color }} />
                    <span>{item.name}</span>
                  </span>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
      <div
        ref={host}
        role="img"
        aria-label={props.title ?? "Chart"}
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
      class="w-22 text-right font-mono tabular-nums"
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
  const themeTick = useThemeTick()
  const paletteColors = createMemo(() => {
    void themeTick()
    const mod = engineMod()
    if (mod) return mod.readLiveVizTheme(props.palette).colors
    const { scheme, colors } = readDefaultVizColors()
    return resolveVizPalette(props.palette, scheme, colors)
  })

  const resolved = createMemo(() => {
    const colors = paletteColors()
    return props.items.map((item, i) => ({
      ...item,
      color: colors[i % colors.length]!,
      current: item.field ? props.readValue(item.field, item.value) : item.value,
    }))
  })

  const total = createMemo(() => resolved().reduce((sum, item) => sum + Math.max(0, item.current), 0))

  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex items-baseline justify-between gap-2">
        <Show when={props.title}>
          <span class="text-xs font-medium text-fg-strong">{props.title}</span>
        </Show>
        <span class="font-mono text-sm font-medium text-fg-strong tabular-nums">
          <Morph text={formatVal(total(), props.unit)} numbers />
        </span>
      </div>

      <div class="flex h-2.5 w-full overflow-hidden rounded-rounded bg-surface-sunken">
        <For each={resolved()}>
          {(item) => {
            const pct = () => (total() > 0 ? (Math.max(0, item.current) / total()) * 100 : 0)
            return (
              <div
                class="h-full transition-[width] duration-(--speed-feedback) ease-out-quint"
                style={{ width: `${pct()}%`, background: item.color }}
                title={`${item.label}: ${formatVal(item.current, props.unit)}`}
              />
            )
          }}
        </For>
      </div>

      <div class="flex flex-col gap-1.5">
        <For each={resolved()}>
          {(item) => {
            const pct = () => (total() > 0 ? Math.round((Math.max(0, item.current) / total()) * 100) : 0)
            return (
              <div class="flex items-center justify-between gap-2 rounded-6 bg-wash-faint px-2.5 py-1.5 text-sm">
                <div class="flex min-w-0 items-center gap-2">
                  <span class="size-2 shrink-0 rounded-2" style={{ background: item.color }} />
                  <span class="truncate text-fg">{item.label}</span>
                  <Show when={item.note}>
                    <span class="truncate text-xs text-fg-muted">{item.note}</span>
                  </Show>
                </div>
                <div class="flex shrink-0 items-center gap-2 tabular-nums">
                  <span class="font-mono text-xs text-fg-muted">{pct()}%</span>
                  <Show
                    when={item.field && !props.disabled}
                    fallback={<span class="font-mono text-xs font-medium text-fg-strong">{formatVal(item.current, props.unit)}</span>}
                  >
                    <BreakdownNumberInput
                      label={item.label}
                      value={item.current}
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
