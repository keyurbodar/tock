import { useEffect, useRef, useState } from "react"
import type * as ECharts from "echarts"
import { resolveVizPalette, type ChartSeries, type ChartVariant, type SurfacePalette } from "@tock/protocol/surface"
import { cn } from "~/lib/utils"

type EChartsModule = typeof ECharts

let echartsPromise: Promise<EChartsModule> | null = null

function loadECharts(): Promise<EChartsModule> {
  if (!echartsPromise) {
    echartsPromise = import("echarts")
  }
  return echartsPromise
}

interface ChartTheme {
  readonly scheme: "light" | "dark"
  readonly textPrimary: string
  readonly textSecondary: string
  readonly gridLine: string
  readonly tooltipBg: string
  readonly tooltipBorder: string
  readonly fontSans: string
  readonly colors: readonly string[]
}

let probeCanvasCtx: CanvasRenderingContext2D | null | undefined

function cssToHex(raw: string, fallback: string): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === "none" || trimmed === "transparent") return fallback
  if (typeof document === "undefined") return fallback
  if (probeCanvasCtx === undefined) {
    probeCanvasCtx = document.createElement("canvas").getContext("2d")
  }
  const ctx = probeCanvasCtx
  if (!ctx) return trimmed
  ctx.fillStyle = fallback
  ctx.fillStyle = trimmed
  return typeof ctx.fillStyle === "string" && ctx.fillStyle.length > 0 ? ctx.fillStyle : fallback
}

function readChartTheme(palette?: SurfacePalette): ChartTheme {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") {
    return {
      scheme: "dark",
      textPrimary: "#eceae4",
      textSecondary: "#a8a399",
      gridLine: "rgba(255,255,255,0.08)",
      tooltipBg: "#262522",
      tooltipBorder: "rgba(255,255,255,0.12)",
      fontSans: "system-ui, sans-serif",
      colors: resolveVizPalette(palette, "dark", []),
    }
  }
  const root = document.documentElement
  const css = getComputedStyle(root)
  const isDark = root.classList.contains("dark") || !root.classList.contains("light")
  const scheme: "light" | "dark" = isDark ? "dark" : "light"
  const ground = cssToHex(css.getPropertyValue("--cds-surface-panel") || css.getPropertyValue("--cds-page-bg"), isDark ? "#22211e" : "#f7f5f0")
  const defaults: string[] = []
  for (let i = 1; i <= 8; i += 1) {
    const c = cssToHex(css.getPropertyValue(`--cds-chart-categorical-${i}`), "")
    if (c) defaults.push(c)
  }
  const colors = resolveVizPalette(palette, scheme, defaults, ground.startsWith("#") ? ground : undefined)
  return {
    scheme,
    textPrimary: cssToHex(css.getPropertyValue("--cds-text-primary"), isDark ? "#eceae4" : "#1c1b19"),
    textSecondary: cssToHex(css.getPropertyValue("--cds-text-secondary"), isDark ? "#a8a399" : "#66625b"),
    gridLine: cssToHex(css.getPropertyValue("--cds-chart-grid"), isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)"),
    tooltipBg: cssToHex(css.getPropertyValue("--cds-surface-popover"), isDark ? "#2a2926" : "#ffffff"),
    tooltipBorder: cssToHex(css.getPropertyValue("--cds-border-strong"), isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.12)"),
    fontSans: css.getPropertyValue("--font-sans").trim() || "system-ui, sans-serif",
    colors,
  }
}

function formatMetricNumber(val: number, unit?: string): string {
  const formatted = Number.isInteger(val)
    ? val.toLocaleString()
    : val.toLocaleString(undefined, { maximumFractionDigits: 2 })
  return unit ? `${formatted} ${unit}` : formatted
}

function buildOption(
  variant: ChartVariant,
  labels: readonly string[],
  series: readonly ChartSeries[],
  theme: ChartTheme,
  unit?: string,
  smooth?: boolean,
): ECharts.EChartsCoreOption {
  const baseTextStyle = {
    fontFamily: theme.fontSans,
    color: theme.textSecondary,
    fontSize: 11,
  }

  const tooltip = {
    trigger: variant === "pie" || variant === "donut" || variant === "funnel" || variant === "gauge" ? "item" : "axis",
    backgroundColor: theme.tooltipBg,
    borderColor: theme.tooltipBorder,
    borderWidth: 1,
    textStyle: { color: theme.textPrimary, fontFamily: theme.fontSans, fontSize: 12 },
    confine: true,
  }

  if (variant === "pie" || variant === "donut") {
    const firstValues = series[0]?.values ?? []
    const pieData = firstValues.map((value, idx) => ({
      name: labels[idx] ?? `Item ${idx + 1}`,
      value,
    }))
    return {
      animationDuration: 280,
      color: [...theme.colors],
      textStyle: baseTextStyle,
      tooltip: {
        ...tooltip,
        valueFormatter: (v: unknown) => (typeof v === "number" ? formatMetricNumber(v, unit) : String(v ?? "")),
      },
      legend: {
        bottom: 0,
        textStyle: { color: theme.textSecondary, fontSize: 11 },
        itemWidth: 10,
        itemHeight: 10,
      },
      series: [
        {
          type: "pie",
          radius: variant === "donut" ? ["48%", "74%"] : ["0%", "74%"],
          center: ["50%", "44%"],
          itemStyle: { borderRadius: 4, borderWidth: 2, borderColor: theme.tooltipBg },
          label: { show: false },
          emphasis: { label: { show: true, fontWeight: 600, color: theme.textPrimary } },
          data: pieData,
        },
      ],
    }
  }

  if (variant === "gauge") {
    const rawVal = series[0]?.values[0] ?? 0
    return {
      animationDuration: 280,
      color: [...theme.colors],
      textStyle: baseTextStyle,
      series: [
        {
          type: "gauge",
          progress: { show: true, width: 12, roundCap: true },
          axisLine: { lineStyle: { width: 12, color: [[1, theme.gridLine]] } },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          pointer: { show: false },
          title: { offsetCenter: [0, "24%"], color: theme.textSecondary, fontSize: 12 },
          detail: {
            valueAnimation: true,
            offsetCenter: [0, "-4%"],
            fontSize: 22,
            fontWeight: 600,
            color: theme.textPrimary,
            formatter: (v: number) => formatMetricNumber(v, unit),
          },
          data: [{ value: rawVal, name: labels[0] ?? series[0]?.name ?? "" }],
        },
      ],
    }
  }

  if (variant === "funnel") {
    const firstValues = series[0]?.values ?? []
    const funnelData = firstValues.map((value, idx) => ({
      name: labels[idx] ?? `Step ${idx + 1}`,
      value,
    }))
    return {
      animationDuration: 280,
      color: [...theme.colors],
      textStyle: baseTextStyle,
      tooltip,
      series: [
        {
          type: "funnel",
          left: "10%",
          right: "10%",
          top: 12,
          bottom: 12,
          gap: 3,
          label: { show: true, position: "inside", color: theme.textPrimary, fontSize: 11 },
          data: funnelData,
        },
      ],
    }
  }

  if (variant === "radar") {
    const maxVal = Math.max(
      1,
      ...series.flatMap((s) => s.values),
    )
    return {
      animationDuration: 280,
      color: [...theme.colors],
      textStyle: baseTextStyle,
      tooltip,
      legend: series.length > 1 ? { bottom: 0, textStyle: { color: theme.textSecondary, fontSize: 11 } } : undefined,
      radar: {
        indicator: labels.map((name) => ({ name, max: Math.ceil(maxVal * 1.15) })),
        splitArea: { show: false },
        splitLine: { lineStyle: { color: theme.gridLine } },
        axisLine: { lineStyle: { color: theme.gridLine } },
        axisName: { color: theme.textSecondary, fontSize: 11 },
      },
      series: [
        {
          type: "radar",
          data: series.map((s) => ({ name: s.name, value: [...s.values] })),
          areaStyle: { opacity: 0.16 },
        },
      ],
    }
  }

  if (variant === "sparkline") {
    return {
      animationDuration: 200,
      color: [...theme.colors],
      grid: { top: 6, right: 6, bottom: 6, left: 6 },
      xAxis: { type: "category", show: false, data: [...labels] },
      yAxis: { type: "value", show: false },
      tooltip,
      series: series.map((s) => ({
        name: s.name,
        type: "line",
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 2 },
        areaStyle: { opacity: 0.14 },
        data: [...s.values],
      })),
    }
  }

  const isHorizontal = variant === "horizontal-bar"
  const isStacked = variant === "stacked-bar" || variant === "stacked-area"
  const isLine = variant === "line" || variant === "area" || variant === "stacked-area"
  const isArea = variant === "area" || variant === "stacked-area"
  const isScatter = variant === "scatter"

  const categoryAxis = {
    type: "category" as const,
    data: [...labels],
    axisLine: { lineStyle: { color: theme.gridLine } },
    axisTick: { show: false },
    axisLabel: { color: theme.textSecondary, fontSize: 11 },
  }

  const valueAxis = {
    type: "value" as const,
    splitLine: { lineStyle: { color: theme.gridLine } },
    axisLabel: {
      color: theme.textSecondary,
      fontSize: 11,
      formatter: (v: number) => formatMetricNumber(v, unit),
    },
  }

  return {
    animationDuration: 280,
    color: [...theme.colors],
    textStyle: baseTextStyle,
    tooltip: {
      ...tooltip,
      valueFormatter: (v: unknown) => (typeof v === "number" ? formatMetricNumber(v, unit) : String(v ?? "")),
    },
    legend:
      series.length > 1
        ? {
            bottom: 0,
            textStyle: { color: theme.textSecondary, fontSize: 11 },
            itemWidth: 10,
            itemHeight: 10,
          }
        : undefined,
    grid: {
      top: 14,
      right: 14,
      bottom: series.length > 1 ? 34 : 24,
      left: 12,
      containLabel: true,
    },
    xAxis: isHorizontal ? valueAxis : categoryAxis,
    yAxis: isHorizontal ? categoryAxis : valueAxis,
    series: series.map((s) => ({
      name: s.name,
      type: isScatter ? "scatter" : isLine ? "line" : "bar",
      ...(isStacked ? { stack: "total" } : {}),
      ...(isLine ? { smooth: smooth ?? true, symbolSize: 5, lineStyle: { width: 2 } } : {}),
      ...(isArea ? { areaStyle: { opacity: 0.18 } } : {}),
      ...(!isLine && !isScatter ? { barMaxWidth: 32, itemStyle: { borderRadius: isHorizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] } } : {}),
      data: [...s.values],
    })),
  }
}

export interface OpenUIChartProps {
  readonly variant: ChartVariant
  readonly labels: readonly string[]
  readonly series: readonly ChartSeries[]
  readonly title?: string
  readonly unit?: string
  readonly palette?: SurfacePalette
  readonly smooth?: boolean
  readonly height?: number
  readonly className?: string
  readonly onSelectLabel?: (label: string) => void
}

export function OpenUIChart({
  variant,
  labels,
  series,
  title,
  unit,
  palette,
  smooth,
  height,
  className,
  onSelectLabel,
}: OpenUIChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<ECharts.ECharts | null>(null)
  const onSelectRef = useRef(onSelectLabel)
  useEffect(() => {
    onSelectRef.current = onSelectLabel
  }, [onSelectLabel])

  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [themeTick, setThemeTick] = useState(0)

  const resolvedHeight =
    height ??
    (variant === "sparkline"
      ? 84
      : variant === "pie" || variant === "donut" || variant === "radar" || variant === "gauge"
        ? 236
        : 220)

  // Observe dark/light class toggles on <html> so palette updates immediately
  useEffect(() => {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return
    const observer = new MutationObserver(() => setThemeTick((t) => t + 1))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])

  // Lazily load ECharts, mount instance, observe container size, and dispose cleanly on unmount
  useEffect(() => {
    let cancelled = false
    const el = containerRef.current
    if (!el) return

    let resizeObserver: ResizeObserver | undefined

    void loadECharts()
      .then((echarts) => {
        if (cancelled || !containerRef.current) return
        const instance = echarts.init(containerRef.current, undefined, { renderer: "svg" })
        chartRef.current = instance
        instance.on("click", (params: { name?: unknown }) => {
          if (typeof params.name === "string" && params.name.length > 0) {
            onSelectRef.current?.(params.name)
          }
        })
        const theme = readChartTheme(palette)
        instance.setOption(buildOption(variant, labels, series, theme, unit, smooth), { notMerge: true })
        setReady(true)

        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            chartRef.current?.resize()
          })
          resizeObserver.observe(containerRef.current)
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })

    return () => {
      cancelled = true
      resizeObserver?.disconnect()
      if (chartRef.current) {
        chartRef.current.dispose()
        chartRef.current = null
      }
    }
    // Mount/unmount lifecycle only; reactive updates run in the effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Update chart option whenever data, variant, palette, or theme changes
  useEffect(() => {
    const instance = chartRef.current
    if (!instance) return
    const theme = readChartTheme(palette)
    instance.setOption(buildOption(variant, labels, series, theme, unit, smooth), { notMerge: true })
  }, [variant, labels, series, unit, palette, smooth, themeTick])

  if (failed) {
    return (
      <div className={cn("rounded-lg border border-line bg-surface-1 px-3 py-2.5 text-caption text-secondary", className)}>
        Unable to load chart visualization.
      </div>
    )
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {title ? (
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="truncate text-footnote font-medium text-primary">{title}</span>
          {unit ? <span className="shrink-0 text-caption text-secondary">{unit}</span> : null}
        </div>
      ) : null}
      <div className="relative w-full min-w-0" style={{ height: `${resolvedHeight}px` }}>
        {!ready ? (
          <div
            aria-hidden="true"
            className="absolute inset-0 animate-pulse rounded-lg bg-fill-control"
          />
        ) : null}
        <div
          ref={containerRef}
          className="h-full w-full"
          role="img"
          aria-label={title ? `${title} chart` : `${variant} chart`}
        />
      </div>
    </div>
  )
}
