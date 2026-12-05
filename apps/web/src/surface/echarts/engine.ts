/**
 * Modular ECharts 6.1 engine for Tock Surface charts, adapted from EvilCharts
 * (legions-developer/evilcharts: echarts-chart.tsx + echarts-tooltip.tsx) for Solid 2.0.
 *
 * Structure (surface ground, text ink, fonts, glass tooltips, zero borders) stays anchored
 * to Tock's tokens.css; data series colors default to Gruvbox (--color-viz-1..8) and accept
 * any named preset or agent-generated hex palette via resolveVizPalette().
 */
import * as echarts from "echarts/core"
import { BarChart, LineChart, PieChart, RadarChart } from "echarts/charts"
import { GridComponent, RadarComponent, TooltipComponent } from "echarts/components"
import { SVGRenderer } from "echarts/renderers"
import type { ECBasicOption } from "echarts/types/dist/shared"
import { resolveVizPalette, type ChartSeries, type ChartVariant, type SurfacePalette } from "@tock/protocol/surface"
import { prefersReducedMotion, speed } from "~/lib/motion"

echarts.use([BarChart, LineChart, PieChart, RadarChart, GridComponent, RadarComponent, TooltipComponent, SVGRenderer])

export type EChartsInstance = ReturnType<typeof echarts.init>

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

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

export function formatChartValue(v: number, unit?: string): string {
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
  const groundHex = toHex(colorToRgbaParts(readVar("--color-surface-raised")))
  const fg = toHex(colorToRgbaParts(readVar("--color-fg")))
  const fgMuted = toHex(colorToRgbaParts(readVar("--color-fg-muted")))
  const gridLine = formatAlphaColor(readVar("--color-border"), 0.55)
  const fontSans = readVar("--font-sans") || "system-ui, sans-serif"
  const fontMono = readVar("--font-mono") || "ui-monospace, monospace"
  const cssViz: string[] = []
  for (let i = 1; i <= 8; i += 1) {
    const val = readVar(`--color-viz-${i}`)
    if (val) cssViz.push(toHex(colorToRgbaParts(val)))
  }
  const colors = resolveVizPalette(palette, scheme, cssViz, groundHex)
  return { scheme, groundHex, fg, fgMuted, gridLine, fontSans, fontMono, colors }
}

function tooltipShellHtml(title: string, rows: readonly { color: string; label: string; value: string }[]): string {
  const body = rows
    .map(
      (row) =>
        `<div class="flex w-full items-center gap-2">` +
        `<span class="size-2 shrink-0 rounded-2" style="background:${escapeHtml(row.color)}"></span>` +
        `<div class="flex flex-1 items-center justify-between gap-4 leading-none">` +
        `<span class="text-fg-muted">${escapeHtml(row.label)}</span>` +
        `<span class="font-mono font-medium text-fg-strong tabular-nums">${escapeHtml(row.value)}</span>` +
        `</div></div>`,
    )
    .join("")
  return (
    `<div class="glass-menu grid min-w-32 gap-1.5 rounded-8 px-2.5 py-2 text-xs shadow-high">` +
    (title ? `<div class="font-medium text-fg-strong">${escapeHtml(title)}</div>` : "") +
    `<div class="grid gap-1.5">${body}</div></div>`
  )
}

export interface ChartBuildInput {
  readonly variant: ChartVariant
  readonly labels: readonly string[]
  readonly series: readonly ChartSeries[]
  readonly unit?: string
  readonly palette?: SurfacePalette
  readonly width: number
}

export function buildChartOption(input: ChartBuildInput, theme: LiveVizTheme): ECBasicOption {
  const { variant, labels, series, unit, width } = input
  const colorAt = (idx: number) => theme.colors[idx % theme.colors.length]!
  const animate = !prefersReducedMotion()
  const animDuration = animate ? speed("feedback") : 0

  const baseTooltip = {
    confine: true,
    displayTransition: false,
    backgroundColor: "transparent",
    borderWidth: 0,
    padding: 0,
    extraCssText: "box-shadow:none;",
  }

  if (variant === "pie" || variant === "donut") {
    const primary = series[0]
    const items = (primary?.values ?? []).map((value, idx) => ({
      name: labels[idx] ?? `Item ${idx + 1}`,
      value,
      itemStyle: { color: colorAt(idx) },
    }))
    const total = items.reduce((sum, item) => sum + Math.max(0, item.value), 0)
    return {
      animation: animate,
      animationDuration: animDuration,
      color: [...theme.colors],
      tooltip: {
        ...baseTooltip,
        trigger: "item",
        formatter: (raw: unknown) => {
          const item = raw as { name?: string; value?: number; percent?: number; color?: string }
          const val = typeof item.value === "number" ? formatChartValue(item.value, unit) : ""
          const pct = typeof item.percent === "number" ? ` (${Math.round(item.percent)}%)` : ""
          return tooltipShellHtml("", [
            { color: typeof item.color === "string" ? item.color : colorAt(0), label: item.name ?? "", value: `${val}${pct}` },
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
            color: theme.fgMuted,
            fontFamily: theme.fontSans,
            fontSize: 11,
            formatter: "{b}",
          },
          labelLine: {
            lineStyle: { color: theme.gridLine },
          },
          emphasis: { scaleSize: 4 },
          data: items,
        },
      ],
      ...(variant === "donut"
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
        : {}),
    }
  }

  if (variant === "radar") {
    const allVals = series.flatMap((s) => s.values)
    const maxVal = Math.max(1, ...allVals) * 1.15
    return {
      animation: animate,
      animationDuration: animDuration,
      color: [...theme.colors],
      tooltip: {
        ...baseTooltip,
        trigger: "item",
        formatter: (raw: unknown) => {
          const item = raw as { name?: string; value?: readonly number[]; color?: string }
          const vals = Array.isArray(item.value) ? item.value : []
          const rows = labels.map((label, idx) => ({
            color: typeof item.color === "string" ? item.color : colorAt(0),
            label,
            value: formatChartValue(vals[idx] ?? 0, unit),
          }))
          return tooltipShellHtml(item.name ?? "", rows)
        },
      },
      radar: {
        radius: "66%",
        indicator: labels.map((name) => ({ name, max: maxVal })),
        axisName: { color: theme.fgMuted, fontFamily: theme.fontSans, fontSize: 11 },
        splitLine: { lineStyle: { color: theme.gridLine } },
        axisLine: { lineStyle: { color: theme.gridLine } },
        splitArea: { show: false },
      },
      series: [
        {
          type: "radar",
          symbolSize: 5,
          data: series.map((s, si) => ({
            name: s.name,
            value: [...s.values],
            lineStyle: { width: 2, color: colorAt(si) },
            itemStyle: { color: colorAt(si) },
            areaStyle: { color: formatAlphaColor(colorAt(si), 0.18) },
          })),
        },
      ],
    }
  }

  const isSpark = variant === "sparkline"
  const isBar = variant === "bar"
  const isArea = variant === "area" || isSpark

  const axisFormatter = (raw: unknown) => {
    const list = (Array.isArray(raw) ? raw : [raw]) as Array<{
      axisValueLabel?: string
      seriesName?: string
      value?: number
      seriesIndex?: number
    }>
    const title = list[0]?.axisValueLabel ?? ""
    const rows = list.map((item) => ({
      color: colorAt(item.seriesIndex ?? 0),
      label: item.seriesName ?? "",
      value: formatChartValue(typeof item.value === "number" ? item.value : 0, unit),
    }))
    return tooltipShellHtml(title, rows)
  }

  return {
    animation: animate,
    animationDuration: animDuration,
    color: [...theme.colors],
    grid: isSpark
      ? { top: 6, right: 4, bottom: 6, left: 4, containLabel: false }
      : { top: 12, right: 10, bottom: 4, left: 8, containLabel: true },
    tooltip: {
      ...baseTooltip,
      trigger: "axis",
      axisPointer: {
        type: isBar ? "shadow" : "line",
        lineStyle: { color: theme.gridLine, width: 1, type: [3, 3] },
        shadowStyle: { color: formatAlphaColor(theme.fg, 0.05) },
      },
      formatter: axisFormatter,
    },
    xAxis: {
      type: "category",
      data: [...labels],
      boundaryGap: isBar,
      show: !isSpark,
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
      type: "value",
      show: !isSpark,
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
    series: series.map((s, si) => {
      const color = colorAt(si)
      if (isBar) {
        return {
          name: s.name,
          type: "bar",
          data: [...s.values],
          barMaxWidth: 34,
          barGap: "18%",
          itemStyle: {
            color,
            borderRadius: [5, 5, 2, 2],
          },
          emphasis: { focus: "series" },
        }
      }
      return {
        name: s.name,
        type: "line",
        data: [...s.values],
        smooth: 0.28,
        showSymbol: !isSpark && s.values.length <= 14,
        symbol: "circle",
        symbolSize: 5,
        lineStyle: { width: isSpark ? 1.8 : 2.2, color },
        itemStyle: { color },
        emphasis: { focus: "series", scale: true },
        ...(isArea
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
  }
}

export function initECharts(el: HTMLDivElement): EChartsInstance {
  return echarts.init(el, undefined, { renderer: "svg" })
}
