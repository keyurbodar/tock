/**
 * Modular ECharts 6.1 engine for Tock Surface charts, adapted from EvilCharts
 * (legions-developer/evilcharts: echarts-chart.tsx + echarts-tooltip.tsx) for Solid 2.0.
 *
 * Structure (surface ground, text ink, fonts, glass tooltips, zero borders) stays anchored
 * to Tock's tokens.css; data series colors default to Gruvbox (--cds-chart-categorical-1..8) and accept
 * any named preset or agent-generated hex palette via resolveVizPalette().
 *
 * Every ChartVariant renders natively through the SVG renderer: cartesian bars/lines/areas,
 * polar radial bars, pies, radar, scatter, funnel, gauge, treemap and sparklines. Hover
 * metrics are uniform: one glass-menu tooltip shell, an explicit chart-wide axis pointer and
 * totals for stacked series.
 */
import * as echarts from "echarts/core"
import {
  BarChart,
  FunnelChart,
  GaugeChart,
  LineChart,
  PieChart,
  RadarChart,
  ScatterChart,
  TreemapChart,
} from "echarts/charts"
import {
  AxisPointerComponent,
  GridComponent,
  MarkLineComponent,
  PolarComponent,
  RadarComponent,
  TooltipComponent,
} from "echarts/components"
import { SVGRenderer } from "echarts/renderers"
import type { ECBasicOption } from "echarts/types/dist/shared"
import { resolveVizPalette, type ChartSeries, type ChartVariant, type SurfacePalette } from "@tock/protocol/surface"
import { prefersReducedMotion, speed } from "~/lib/motion"

echarts.use([
  BarChart,
  FunnelChart,
  GaugeChart,
  LineChart,
  PieChart,
  RadarChart,
  ScatterChart,
  TreemapChart,
  AxisPointerComponent,
  GridComponent,
  MarkLineComponent,
  PolarComponent,
  RadarComponent,
  TooltipComponent,
  SVGRenderer,
])

export type EChartsInstance = ReturnType<typeof echarts.init>

const EMPTY_HIDDEN: ReadonlySet<number> = new Set()

let normalizerCtx: CanvasRenderingContext2D | null = null

function colorToRgbaParts(raw: string): readonly [number, number, number, number] {
  const trimmed = raw.trim()
  if (!trimmed || typeof document === "undefined") return [120, 120, 120, 1]
  if (!normalizerCtx) {
    const canvas = document.createElement("canvas")
    canvas.width = 1
    canvas.height = 1
    normalizerCtx = canvas.getContext("2d", { willReadFrequently: true })
  }
  if (!normalizerCtx) return [120, 120, 120, 1]
  normalizerCtx.clearRect(0, 0, 1, 1)
  normalizerCtx.fillStyle = "currentColor"
  normalizerCtx.fillStyle = trimmed
  normalizerCtx.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = normalizerCtx.getImageData(0, 0, 1, 1).data
  return [r ?? 120, g ?? 120, b ?? 120, (a ?? 255) / 255]
}

function toHex(parts: readonly [number, number, number, number]): string {
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")
  return `#${hex(parts[0])}${hex(parts[1])}${hex(parts[2])}`
}

function formatAlphaColor(raw: string, alpha: number): string {
  const [r, g, b, a] = colorToRgbaParts(raw)
  const nextAlpha = Math.max(0, Math.min(1, a * alpha)).toFixed(3)
  return ["rgba", "(", r, ",", g, ",", b, ",", nextAlpha, ")"].join("")
}

function relativeLuminance(color: string): number {
  const [r, g, b] = colorToRgbaParts(color)
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrastRatio(a: number, b: number): number {
  const hi = Math.max(a, b)
  const lo = Math.min(a, b)
  return (hi + 0.05) / (lo + 0.05)
}

/** Dark or light ink for a filled mark, picked from the live theme's own two inks by higher WCAG contrast. */
function inkOn(fill: string, theme: LiveVizTheme): string {
  const lFill = relativeLuminance(fill)
  const lFg = relativeLuminance(theme.fg)
  const lGround = relativeLuminance(theme.groundHex)
  return contrastRatio(lFill, lFg) >= contrastRatio(lFill, lGround) ? theme.fg : theme.groundHex
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function safeCssColor(color: string | undefined): string | undefined {
  if (!color) return undefined
  const trimmed = color.trim()
  if (/^#[0-9a-f]{3,8}$/i.test(trimmed)) return trimmed
  if (/^rgba?\(\s*[\d.,\s%]+\)$/i.test(trimmed)) return trimmed
  return undefined
}

export function formatChartValue(v: number, unit?: string): string {
  if (!Number.isFinite(v)) return "—"
  const formatted = Number.isInteger(v)
    ? v.toLocaleString()
    : v.toLocaleString(undefined, { maximumFractionDigits: 2 })
  return unit ? `${formatted} ${unit}` : formatted
}

export interface LiveVizTheme {
  readonly scheme: "light" | "dark"
  readonly groundHex: string
  readonly fg: string
  readonly fgMuted: string
  readonly gridLine: string
  readonly fontSans: string
  readonly fontMono: string
  readonly colors: readonly string[]
}

export function readLiveVizTheme(palette?: SurfacePalette): LiveVizTheme {
  const root = document.documentElement
  const css = getComputedStyle(root)
  const scheme: "light" | "dark" = root.classList.contains("dark") ? "dark" : "light"
  const readVar = (name: string) => css.getPropertyValue(name).trim()
  const groundHex = toHex(colorToRgbaParts(readVar("--cds-surface-panel")))
  const fg = toHex(colorToRgbaParts(readVar("--cds-text-primary")))
  const fgMuted = toHex(colorToRgbaParts(readVar("--cds-text-secondary")))
  const gridLine = formatAlphaColor(readVar("--cds-border-line"), 0.55)
  const fontSans = readVar("--font-sans") || "system-ui, sans-serif"
  const fontMono = readVar("--font-mono") || "ui-monospace, monospace"
  const cssViz: string[] = []
  for (let i = 1; i <= 8; i += 1) {
    const val = readVar(`--cds-chart-categorical-${i}`)
    if (val) cssViz.push(toHex(colorToRgbaParts(val)))
  }
  const colors = resolveVizPalette(palette, scheme, cssViz, groundHex)
  return { scheme, groundHex, fg, fgMuted, gridLine, fontSans, fontMono, colors }
}

interface TooltipRow {
  readonly color?: string
  readonly label: string
  readonly value: string
  readonly total?: boolean
}

function tooltipShellHtml(title: string, rows: readonly TooltipRow[]): string {
  const body = rows
    .map((row) => {
      const safeColor = safeCssColor(row.color)
      const dot = safeColor
        ? `<span class="size-2 shrink-0 rounded-xs" style="background:${safeColor}"></span>`
        : `<span class="size-2 shrink-0"></span>`
      const labelClass = row.total ? "font-medium text-primary" : "text-secondary"
      return (
        `<div class="flex w-full items-center gap-2">` +
        dot +
        `<div class="flex flex-1 items-center justify-between gap-4 leading-none">` +
        `<span class="${labelClass}">${escapeHtml(row.label)}</span>` +
        `<span class="font-mono font-medium text-primary tabular-nums">${escapeHtml(row.value)}</span>` +
        `</div></div>`
      )
    })
    .join("")
  return (
    `<div class="glass-menu grid min-w-32 gap-1.5 rounded-lg px-2.5 py-2 text-caption shadow-lg">` +
    (title ? `<div class="font-medium text-primary">${escapeHtml(title)}</div>` : "") +
    `<div class="grid gap-1.5">${body}</div></div>`
  )
}

function emptyGraphic(theme: LiveVizTheme, text: string) {
  return [
    {
      type: "text",
      left: "center",
      top: "middle",
      style: {
        text,
        fill: theme.fgMuted,
        font: `400 12px ${theme.fontSans}`,
        textAlign: "center",
      },
    },
  ]
}

interface AxisTooltipParam {
  readonly axisValueLabel?: string
  readonly axisValue?: string | number
  readonly seriesName?: string
  readonly value?: unknown
  readonly dataIndex?: number
}

export interface ChartBuildInput {
  readonly variant: ChartVariant
  readonly labels: readonly string[]
  readonly series: readonly ChartSeries[]
  readonly unit?: string
  readonly palette?: SurfacePalette
  readonly width: number
  /** Series (or slice) indices hidden by the legend pills. */
  readonly hiddenIndices?: ReadonlySet<number>
  /** Active cross-filter label selected via chart click / `$state`. */
  readonly selectedLabel?: string
  /** Optional goal / threshold reference line value for cartesian charts. */
  readonly target?: number
  /** Optional caption for the target reference line. */
  readonly targetLabel?: string
}

const finiteOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const nonNegative = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0)
const safeMax = (nums: readonly (number | null)[]): number =>
  nums.reduce<number>((m, v) => (v !== null && v > m ? v : m), 1)

export function buildChartOption(input: ChartBuildInput, theme: LiveVizTheme): ECBasicOption {
  const { variant, unit, width } = input
  const labels = input.labels.map((l) => String(l ?? ""))
  const selectedLabel = input.selectedLabel?.trim() || undefined
  const targetValue = typeof input.target === "number" && Number.isFinite(input.target) ? input.target : undefined
  const targetText = input.targetLabel?.trim() || (targetValue !== undefined ? formatChartValue(targetValue, unit) : undefined)
  const series = input.series.map((s, i) => ({
    name: String(s.name ?? `Series ${i + 1}`),
    values: Array.isArray(s.values) ? s.values.map(finiteOrNull) : [],
  }))
  const hidden = input.hiddenIndices ?? EMPTY_HIDDEN
  const colorAt = (idx: number) => theme.colors[idx % theme.colors.length]!
  const animate = !prefersReducedMotion()
  const animDuration = animate ? speed("snap") : 0

  const visible = series
    .map((item, index) => ({ item, index }))
    .filter(({ index }) => !hidden.has(index))

  const common = {
    animation: animate,
    animationDuration: animDuration,
    animationDurationUpdate: animDuration,
    animationEasingUpdate: "cubicOut" as const,
    textStyle: { fontFamily: theme.fontSans, color: theme.fg },
    color: [...theme.colors],
  }

  const baseTooltip = {
    show: true,
    triggerOn: "mousemove|click",
    alwaysShowContent: false,
    confine: true,
    appendToBody: true,
    transitionDuration: 0,
    backgroundColor: "transparent",
    borderWidth: 0,
    padding: 0,
    extraCssText: "box-shadow:none;z-index:9999;pointer-events:none;",
  }

  if (variant === "pie" || variant === "donut") {
    const primary = series[0]
    const sliceCount = Math.max(labels.length, primary?.values.length ?? 0)
    const allItems = Array.from({ length: sliceCount }, (_, idx) => ({
      idx,
      name: labels[idx] || `Item ${idx + 1}`,
      value: nonNegative(primary?.values[idx]),
      color: colorAt(idx),
    }))
    const items = allItems.filter((item) => !hidden.has(item.idx))
    const total = items.reduce((sum, item) => sum + item.value, 0)
    const colorByIdx = new Map(items.map((item, pos) => [pos, item.color]))
    return {
      ...common,
      tooltip: {
        ...baseTooltip,
        show: items.length > 0,
        trigger: "item",
        formatter: (raw: unknown) => {
          const item = raw as { name?: string; value?: number; percent?: number; color?: string; dataIndex?: number }
          const name = String(item.name ?? "")
          const val = typeof item.value === "number" ? formatChartValue(item.value, unit) : "—"
          const pct = typeof item.percent === "number" && Number.isFinite(item.percent) ? ` (${Math.round(item.percent)}%)` : ""
          const dot = typeof item.dataIndex === "number" ? colorByIdx.get(item.dataIndex) : undefined
          return tooltipShellHtml("", [
            { color: dot ?? item.color ?? colorAt(0), label: name, value: `${val}${pct}` },
          ])
        },
      },
      series: [
        {
          type: "pie",
          radius: variant === "donut" ? ["52%", "78%"] : ["0%", "78%"],
          center: ["50%", "50%"],
          padAngle: 2,
          itemStyle: { borderRadius: 6 },
          label: {
            show: width >= 360 && items.length <= 7,
            color: theme.fg,
            fontFamily: theme.fontSans,
            fontSize: 11,
            formatter: "{b}",
          },
          labelLine: {
            lineStyle: { color: theme.gridLine },
          },
          emphasis: { scaleSize: 4 },
          data: items.map((item) => {
            const hasSelection = Boolean(selectedLabel && items.some((entry) => entry.name.trim() === selectedLabel))
            const isSelected = hasSelection && item.name.trim() === selectedLabel
            return {
              name: item.name,
              value: item.value,
              itemStyle: {
                color: item.color,
                ...(hasSelection ? { opacity: isSelected ? 1 : 0.38 } : {}),
              },
            }
          }),
        },
      ],
      ...(variant === "donut" && items.length > 0
        ? {
            graphic: [
              {
                type: "text",
                left: "center",
                top: "center",
                style: {
                  text: formatChartValue(total, unit),
                  fill: theme.fg,
                  font: `500 14px ${theme.fontMono}`,
                  textAlign: "center",
                },
              },
            ],
          }
        : items.length === 0
          ? { graphic: emptyGraphic(theme, "No series shown") }
          : {}),
    }
  }

  if (variant === "radar") {
    const allVals = visible.flatMap(({ item }) => item.values)
    const maxVal = safeMax(allVals) * 1.15
    return {
      ...common,
      tooltip: {
        ...baseTooltip,
        show: visible.length > 0,
        trigger: "item",
        formatter: (raw: unknown) => {
          const item = raw as { name?: string; value?: readonly (number | null)[]; color?: string; dataIndex?: number }
          const vals = Array.isArray(item.value) ? item.value : []
          const entry = typeof item.dataIndex === "number" ? visible[item.dataIndex] : undefined
          const dot = entry ? colorAt(entry.index) : (item.color ?? colorAt(0))
          const rows = labels.map((label, idx) => {
            const v = vals[idx]
            return {
              color: dot,
              label,
              value: typeof v === "number" && Number.isFinite(v) ? formatChartValue(v, unit) : "—",
            }
          })
          return tooltipShellHtml(String(item.name ?? ""), rows)
        },
      },
      radar: {
        show: visible.length > 0,
        radius: "66%",
        indicator: labels.map((name) => ({ name, max: maxVal })),
        axisName: { color: theme.fgMuted, fontFamily: theme.fontSans, fontSize: 11, width: 76, overflow: "truncate" },
        splitLine: { lineStyle: { color: theme.gridLine } },
        axisLine: { lineStyle: { color: theme.gridLine } },
        splitArea: { show: false },
      },
      series: [
        {
          type: "radar",
          symbolSize: 5,
          data: visible.map(({ item, index }) => ({
            name: item.name,
            value: labels.map((_, i) => item.values[i] ?? 0),
            lineStyle: { width: 2, color: colorAt(index) },
            itemStyle: { color: colorAt(index) },
            areaStyle: { color: formatAlphaColor(colorAt(index), 0.18) },
          })),
        },
      ],
      ...(visible.length === 0
        ? { graphic: emptyGraphic(theme, "No series shown") }
        : { graphic: [] }),
    }
  }

  if (variant === "radial-bar") {
    const single = series.length === 1
    const singlePrimary = series[0]
    const singleSlices = single
      ? Array.from({ length: Math.max(labels.length, singlePrimary?.values.length ?? 0) }, (_, idx) => ({
          idx,
          name: labels[idx] || `Item ${idx + 1}`,
          value: nonNegative(singlePrimary?.values[idx]),
          color: colorAt(idx),
        })).filter((entry) => !hidden.has(entry.idx))
      : []
    const hasData = single ? singleSlices.length > 0 : visible.length > 0
    return {
      ...common,
      tooltip: {
        ...baseTooltip,
        show: hasData,
        trigger: "item",
        formatter: (raw: unknown) => {
          const item = raw as { name?: string; seriesName?: string; value?: number; color?: string }
          const val = typeof item.value === "number" && Number.isFinite(item.value) ? formatChartValue(item.value, unit) : "—"
          return tooltipShellHtml(String(item.seriesName ?? ""), [
            { color: item.color ?? colorAt(0), label: String(item.name ?? ""), value: val },
          ])
        },
      },
      polar: { radius: ["16%", "78%"], center: ["50%", "50%"] },
      angleAxis: {
        show: hasData,
        type: "category",
        data: single ? singleSlices.map((s) => s.name) : [...labels],
        startAngle: 90,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: theme.fgMuted,
          fontFamily: theme.fontMono,
          fontSize: 10,
          hideOverlap: true,
          margin: 6,
        },
      },
      radiusAxis: {
        show: hasData,
        type: "value",
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: theme.gridLine, type: [3, 3] } },
        axisLabel: {
          color: theme.fgMuted,
          fontFamily: theme.fontMono,
          fontSize: 10,
          formatter: (v: number) => formatChartValue(v),
        },
      },
      series: single
        ? [
            {
              name: singlePrimary?.name ?? "Value",
              type: "bar",
              coordinateSystem: "polar",
              roundCap: true,
              data: singleSlices.map((entry) => ({
                name: entry.name,
                value: entry.value,
                itemStyle: { color: entry.color },
              })),
              itemStyle: { color: colorAt(0) },
              emphasis: { focus: "series" },
            },
          ]
        : visible.map(({ item, index }) => ({
            name: item.name,
            type: "bar",
            coordinateSystem: "polar",
            roundCap: true,
            stack: "total",
            data: labels.map((label, i) => ({
              name: label,
              value: item.values[i] ?? null,
              itemStyle: { color: colorAt(index) },
            })),
            itemStyle: { color: colorAt(index) },
            emphasis: { focus: "series" },
          })),
      ...(!hasData ? { graphic: emptyGraphic(theme, "No series shown") } : { graphic: [] }),
    }
  }

  if (variant === "scatter") {
    return {
      ...common,
      grid: { top: 12, right: 12, bottom: 4, left: 8, containLabel: true },
      tooltip: {
        ...baseTooltip,
        show: visible.length > 0,
        trigger: "item",
        formatter: (raw: unknown) => {
          const item = raw as { name?: string; seriesName?: string; seriesIndex?: number; value?: unknown; color?: string }
          const pair = Array.isArray(item.value) ? item.value : []
          const category = String(item.name || pair[0] || "")
          const val = Number(pair[1])
          const entry = typeof item.seriesIndex === "number" ? visible[item.seriesIndex] : undefined
          const dot = entry ? colorAt(entry.index) : (item.color ?? colorAt(0))
          return tooltipShellHtml(category, [
            {
              color: dot,
              label: String(item.seriesName ?? ""),
              value: Number.isFinite(val) ? formatChartValue(val, unit) : "—",
            },
          ])
        },
      },
      xAxis: {
        show: visible.length > 0,
        type: "category",
        data: [...labels],
        boundaryGap: true,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: theme.fgMuted,
          fontFamily: theme.fontMono,
          fontSize: 11,
          hideOverlap: true,
          margin: 10,
        },
      },
      yAxis: {
        show: visible.length > 0,
        type: "value",
        splitNumber: 3,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: theme.gridLine, type: [3, 3] } },
        axisLabel: {
          color: theme.fgMuted,
          fontFamily: theme.fontMono,
          fontSize: 11,
          formatter: (v: number) => formatChartValue(v),
        },
      },
      series: visible.map(({ item, index }) => ({
        name: item.name,
        type: "scatter",
        data: labels.flatMap((label, i) => {
          const v = item.values[i]
          return v !== null && v !== undefined ? [[label, v]] : []
        }),
        symbolSize: 10,
        itemStyle: { color: formatAlphaColor(colorAt(index), 0.9) },
        emphasis: { focus: "series", scale: 1.4 },
      })),
      ...(visible.length === 0 ? { graphic: emptyGraphic(theme, "No series shown") } : {}),
    }
  }

  if (variant === "funnel") {
    const primary = series[0]
    const sliceCount = Math.max(labels.length, primary?.values.length ?? 0)
    const allItems = Array.from({ length: sliceCount }, (_, idx) => ({
      idx,
      name: labels[idx] || `Item ${idx + 1}`,
      value: nonNegative(primary?.values[idx]),
      color: colorAt(idx),
    }))
    const items = allItems.filter((item) => !hidden.has(item.idx))
    const colorByIdx = new Map(items.map((item, pos) => [pos, item.color]))
    return {
      ...common,
      tooltip: {
        ...baseTooltip,
        show: items.length > 0,
        trigger: "item",
        formatter: (raw: unknown) => {
          const item = raw as { name?: string; value?: number; percent?: number; color?: string; dataIndex?: number }
          const name = String(item.name ?? "")
          const val = typeof item.value === "number" ? formatChartValue(item.value, unit) : "—"
          const pct = typeof item.percent === "number" && Number.isFinite(item.percent) ? ` (${Math.round(item.percent)}%)` : ""
          const dot = typeof item.dataIndex === "number" ? colorByIdx.get(item.dataIndex) : undefined
          return tooltipShellHtml("", [
            { color: dot ?? item.color ?? colorAt(0), label: name, value: `${val}${pct}` },
          ])
        },
      },
      series: [
        {
          type: "funnel",
          left: "6%",
          right: "6%",
          top: 8,
          bottom: 8,
          minSize: "24%",
          maxSize: "96%",
          sort: "none",
          gap: 2,
          label: {
            show: true,
            position: "inside",
            color: theme.fg,
            fontFamily: theme.fontSans,
            fontSize: 11,
            formatter: "{b}",
          },
          emphasis: { label: { fontSize: 12 } },
          itemStyle: { borderColor: theme.groundHex, borderWidth: 1 },
          data: items.map((item) => ({
            name: item.name,
            value: item.value,
            itemStyle: { color: item.color },
            label: { color: inkOn(item.color, theme) },
          })),
        },
      ],
      ...(items.length === 0 ? { graphic: emptyGraphic(theme, "No series shown") } : {}),
    }
  }

  if (variant === "gauge") {
    const primary = series[0]
    const shown = primary && !hidden.has(0)
    const vals = shown ? primary.values : []
    const lastFinite = [...vals].reverse().find((v): v is number => v !== null)
    const value = lastFinite ?? 0
    const max = Math.max(value, safeMax(vals)) * 1.1
    return {
      ...common,
      tooltip: {
        ...baseTooltip,
        show: Boolean(shown),
        trigger: "item",
        formatter: (raw: unknown) => {
          const item = raw as { name?: string; value?: number; color?: string }
          return tooltipShellHtml("", [
            {
              color: item.color ?? colorAt(0),
              label: String(item.name ?? primary?.name ?? ""),
              value: formatChartValue(typeof item.value === "number" ? item.value : value, unit),
            },
          ])
        },
      },
      series: shown
        ? [
            {
              type: "gauge",
              startAngle: 220,
              endAngle: -40,
              min: 0,
              max,
              radius: "80%",
              center: ["50%", "56%"],
              progress: {
                show: true,
                width: 12,
                roundCap: true,
                itemStyle: { color: colorAt(0) },
              },
              axisLine: {
                lineStyle: { width: 12, color: [[1, formatAlphaColor(theme.fg, 0.08)]] },
              },
              pointer: { show: false },
              axisTick: { show: false },
              splitLine: { show: false },
              axisLabel: { show: false },
              anchor: { show: false },
              title: {
                show: true,
                offsetCenter: [0, "34%"],
                color: theme.fgMuted,
                fontFamily: theme.fontSans,
                fontSize: 11,
              },
              detail: {
                valueAnimation: animate,
                offsetCenter: [0, "4%"],
                color: theme.fg,
                fontFamily: theme.fontMono,
                fontSize: 20,
                fontWeight: 500,
                formatter: () => formatChartValue(value, unit),
              },
              data: [{ name: primary.name, value }],
            },
          ]
        : [],
      ...(!shown ? { graphic: emptyGraphic(theme, "No series shown") } : {}),
    }
  }

  if (variant === "treemap") {
    const primary = series[0]
    const sliceCount = Math.max(labels.length, primary?.values.length ?? 0)
    const allItems = Array.from({ length: sliceCount }, (_, idx) => ({
      idx,
      name: labels[idx] || `Item ${idx + 1}`,
      value: nonNegative(primary?.values[idx]),
      color: colorAt(idx),
    }))
    const items = allItems.filter((item) => !hidden.has(item.idx))
    const colorByIdx = new Map(items.map((item, pos) => [pos, item.color]))
    return {
      ...common,
      tooltip: {
        ...baseTooltip,
        show: items.length > 0,
        trigger: "item",
        formatter: (raw: unknown) => {
          const item = raw as { name?: string; value?: number; color?: string; dataIndex?: number }
          const name = String(item.name ?? "")
          const dot = typeof item.dataIndex === "number" ? colorByIdx.get(item.dataIndex) : undefined
          return tooltipShellHtml("", [
            {
              color: dot ?? item.color ?? colorAt(0),
              label: name,
              value: formatChartValue(typeof item.value === "number" ? item.value : 0, unit),
            },
          ])
        },
      },
      series: [
        {
          type: "treemap",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          upperLabel: { show: false },
          label: {
            show: true,
            fontFamily: theme.fontSans,
            fontSize: 11,
            formatter: "{b}",
          },
          itemStyle: { borderColor: theme.groundHex, borderWidth: 2, gapWidth: 2, borderRadius: 5 },
          data: items.map((item) => ({
            name: item.name,
            value: item.value,
            itemStyle: { color: item.color },
            label: { color: inkOn(item.color, theme) },
          })),
        },
      ],
      ...(items.length === 0 ? { graphic: emptyGraphic(theme, "No series shown") } : {}),
    }
  }

  // Cartesian lanes: bar, stacked-bar, horizontal-bar, line, area, stacked-area, sparkline.
  const isSpark = variant === "sparkline"
  const horizontal = variant === "horizontal-bar"
  const stacked = variant === "stacked-bar" || variant === "stacked-area"
  const barLike = variant === "bar" || variant === "stacked-bar" || horizontal
  const areaLike = variant === "area" || variant === "stacked-area" || isSpark
  const singleCategoryBars = barLike && !stacked && visible.length === 1 && labels.length <= 6

  const axisFormatter = (raw: unknown) => {
    const list = (Array.isArray(raw) ? raw : [raw]) as (AxisTooltipParam & { seriesIndex?: number })[]
    const rows: TooltipRow[] = []
    for (const item of list) {
      const entry = typeof item.seriesIndex === "number" ? visible[item.seriesIndex] : undefined
      const name = entry?.item.name ?? item.seriesName ?? ""
      if (!name) continue
      const val = item.value === null || item.value === undefined ? Number.NaN : Number(item.value)
      const dotColor = singleCategoryBars
        ? colorAt(typeof item.dataIndex === "number" ? item.dataIndex : 0)
        : entry
          ? colorAt(entry.index)
          : colorAt(0)
      rows.push({
        color: dotColor,
        label: name,
        value: Number.isFinite(val) ? formatChartValue(val, unit) : "—",
      })
    }
    if (stacked && visible.length > 1 && list.length > 0) {
      const dataIndex = list[0]?.dataIndex
      if (typeof dataIndex === "number") {
        let hasFinite = false
        const total = visible.reduce((sum, { item }) => {
          const value = item.values[dataIndex]
          if (typeof value === "number" && Number.isFinite(value)) {
            hasFinite = true
            return sum + value
          }
          return sum
        }, 0)
        if (hasFinite) rows.push({ label: "Total", value: formatChartValue(total, unit), total: true })
      }
    }
    if (rows.length === 0) return ""
    return tooltipShellHtml(String(list[0]?.axisValueLabel ?? list[0]?.axisValue ?? ""), rows)
  }

  const categoryAxis = {
    type: "category",
    data: [...labels],
    boundaryGap: barLike,
    show: visible.length > 0,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      show: !isSpark,
      color: theme.fgMuted,
      fontFamily: theme.fontSans,
      fontSize: 12,
      hideOverlap: true,
      margin: 10,
      ...(horizontal ? { width: Math.max(56, Math.min(120, Math.round(width * 0.34))), overflow: "truncate" } : {}),
    },
  }
  const niceTargetBound = (val: number, dir: "max" | "min"): number => {
    if (val === 0) return dir === "max" ? 1 : -1
    const abs = Math.abs(val)
    const mag = 10 ** Math.floor(Math.log10(abs))
    const step = mag / 2
    if (dir === "max") {
      return val > 0 ? Math.ceil((val * 1.08) / step) * step : Math.ceil((val * 0.92) / step) * step
    }
    return val < 0 ? -Math.ceil((abs * 1.08) / step) * step : Math.floor((val * 0.92) / step) * step
  }
  const valueAxis = {
    type: "value",
    show: visible.length > 0,
    splitNumber: 3,
    ...(targetValue !== undefined
      ? {
          max: (ext: { max: number }) => (ext.max <= targetValue ? niceTargetBound(targetValue, "max") : undefined),
          min: (ext: { min: number }) => (targetValue < Math.min(ext.min, 0) ? niceTargetBound(targetValue, "min") : undefined),
        }
      : {}),
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { show: !isSpark, lineStyle: { color: theme.gridLine, type: [3, 3] } },
    axisLabel: {
      show: !isSpark,
      color: theme.fgMuted,
      fontFamily: theme.fontMono,
      fontSize: 11,
      formatter: (v: number) => formatChartValue(v),
    },
  }

  return {
    ...common,
    grid: isSpark
      ? { top: 6, right: 4, bottom: 6, left: 4, containLabel: false }
      : { top: singleCategoryBars && !horizontal ? 26 : 12, right: singleCategoryBars && horizontal ? 56 : 12, bottom: 4, left: 8, containLabel: true },
    tooltip: {
      ...baseTooltip,
      show: visible.length > 0,
      trigger: "axis",
      axisPointer: barLike
        ? {
            show: true,
            type: "shadow",
            shadowStyle: { color: formatAlphaColor(theme.fg, 0.06) },
            lineStyle: { color: theme.gridLine, width: 1, type: [3, 3] },
          }
        : {
            show: true,
            type: "line",
            lineStyle: { color: theme.gridLine, width: 1, type: [3, 3] },
            crossStyle: { color: theme.gridLine, width: 1, type: [3, 3] },
            shadowStyle: { color: formatAlphaColor(theme.fg, 0.04) },
          },
      formatter: axisFormatter,
    },
    ...(horizontal ? { xAxis: valueAxis, yAxis: categoryAxis } : { xAxis: categoryAxis, yAxis: valueAxis }),
    series: visible.map(({ item, index }, visibleIdx) => {
      const color = colorAt(index)
      const hasBarSelection = Boolean(selectedLabel && labels.some((l) => l.trim() === selectedLabel))
      const markLine =
        visibleIdx === 0 && !isSpark && targetValue !== undefined
          ? {
              silent: true,
              symbol: ["none", "none"],
              lineStyle: { color: theme.fgMuted, width: 1.25, type: "dashed" as const, opacity: 0.8 },
              label: {
                show: true,
                position: "insideEndTop" as const,
                formatter: () => targetText ?? "",
                color: theme.fgMuted,
                fontFamily: theme.fontSans,
                fontSize: 11,
                fontWeight: 500,
                distance: 4,
              },
              data: [horizontal ? { xAxis: targetValue } : { yAxis: targetValue }],
            }
          : undefined
      if (barLike) {
        const makeBarFill = (hex: string) =>
          new echarts.graphic.LinearGradient(
            0,
            0,
            horizontal ? 1 : 0,
            horizontal ? 0 : 1,
            [
              { offset: 0, color: formatAlphaColor(hex, 0.96) },
              { offset: 1, color: formatAlphaColor(hex, 0.72) },
            ],
          )
        return {
          name: item.name,
          type: "bar",
          data:
            singleCategoryBars || hasBarSelection
              ? item.values.map((v, idx) => {
                  const baseHex = singleCategoryBars ? colorAt(idx) : color
                  const dimmed = hasBarSelection && labels[idx]?.trim() !== selectedLabel
                  return {
                    value: v,
                    itemStyle: {
                      color: makeBarFill(baseHex),
                      ...(dimmed ? { opacity: 0.36 } : { opacity: 1 }),
                    },
                  }
                })
              : [...item.values],
          ...(stacked ? { stack: "total" } : {}),
          barMaxWidth: horizontal ? 28 : singleCategoryBars ? 48 : 34,
          barGap: "18%",
          itemStyle: {
            color: makeBarFill(color),
            borderRadius: horizontal ? [0, 6, 6, 0] : [6, 6, 2, 2],
          },
          ...(singleCategoryBars
            ? {
                label: {
                  show: true,
                  position: horizontal ? "right" : "top",
                  distance: 6,
                  color: theme.fgMuted,
                  fontFamily: theme.fontSans,
                  fontSize: 11,
                  fontWeight: 500,
                  formatter: (p: { value?: unknown }) => {
                    if (p.value === null || p.value === undefined || p.value === "") return ""
                    const n = typeof p.value === "number" ? p.value : Number(p.value)
                    return Number.isFinite(n) ? formatChartValue(n, unit) : ""
                  },
                },
              }
            : {}),
          ...(markLine ? { markLine } : {}),
          emphasis: { focus: "series" },
        }
      }
      return {
        name: item.name,
        type: "line",
        data: [...item.values],
        smooth: 0.28,
        ...(variant === "stacked-area" ? { stack: "total" } : {}),
        showSymbol: item.values.length <= 32,
        symbol: "circle",
        symbolSize: isSpark ? 4 : 5,
        lineStyle: { width: isSpark ? 1.8 : 2.2, color },
        itemStyle: { color },
        emphasis: {
          focus: "series",
          scale: true,
          itemStyle: { color, borderColor: theme.groundHex, borderWidth: 1.5 },
        },
        ...(markLine ? { markLine } : {}),
        ...(areaLike
          ? {
              areaStyle: {
                color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                  { offset: 0, color: formatAlphaColor(color, isSpark ? 0.22 : 0.28) },
                  { offset: 1, color: formatAlphaColor(color, 0.01) },
                ]),
              },
            }
          : {}),
      }
    }),
    ...(visible.length === 0 ? { graphic: emptyGraphic(theme, "No series shown") } : {}),
  }
}

export function initECharts(el: HTMLDivElement): EChartsInstance {
  return echarts.init(el, undefined, { renderer: "svg" })
}
