import { max, min } from "d3-array"
import { scaleBand, scaleLinear, scalePoint } from "d3-scale"
import {
  area as d3Area,
  curveLinear,
  curveMonotoneX,
  curveStepAfter,
  line as d3Line,
  stack as d3Stack,
} from "d3-shape"
import { motion } from "motion/react"
import { useId, useMemo, useRef, useState } from "react"
import {
  CHART_SPRING,
  ChartFrame,
  ChartTooltip,
  formatChartValue,
  resolveChartColor,
  toFiniteNumber,
  useChartWidth,
  type ChartLegendItem,
} from "./chart-utils"
import { NO_ITEMS } from "~/lib/no-items"

export interface SeriesConfig {
  readonly key: string
  readonly label?: string
  readonly color?: string
  readonly dashed?: boolean
}

export interface LineChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly Record<string, unknown>[]
  readonly xKey: string
  readonly series: readonly SeriesConfig[]
  readonly height?: number
  readonly unit?: string
  /** Schema form: boolean curved flag (false = straight lines). */
  readonly curved?: boolean
  readonly curve?: "monotone" | "linear" | "step"
  readonly showGrid?: boolean
  readonly showLegend?: boolean
  readonly showDots?: boolean
  readonly referenceLine?: { readonly value: number; readonly label?: string }
}

const PAD = { top: 14, right: 14, bottom: 28, left: 46 }

function pickCurve(curve: "monotone" | "linear" | "step" | undefined) {
  if (curve === "linear") return curveLinear
  if (curve === "step") return curveStepAfter
  return curveMonotoneX
}

export function LineChart({
  title,
  subtitle,
  data: dataProp,
  xKey,
  series: seriesProp,
  height = 220,
  unit,
  curved,
  curve: curveProp,
  showGrid = true,
  showLegend = true,
  showDots = false,
  referenceLine,
}: LineChartProps) {
  const data = Array.isArray(dataProp) ? dataProp : NO_ITEMS
  const series = Array.isArray(seriesProp) ? seriesProp : NO_ITEMS
  const curve = curveProp ?? (curved === false ? "linear" : "monotone")
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [hoverSeries, setHoverSeries] = useState<string | null>(null)

  const innerW = Math.max(40, width - PAD.left - PAD.right)
  const innerH = Math.max(60, height - PAD.top - PAD.bottom)

  const labels = useMemo(() => data.map((d, i) => String(d[xKey] ?? i)), [data, xKey])

  const { xScale, yScale, yTicks, paths, legend } = useMemo(() => {
    const xS = scalePoint<number>()
      .domain(data.map((_, i) => i))
      .range([0, innerW])
      .padding(0.1)

    const allVals: number[] = []
    for (const row of data) {
      for (const s of series) allVals.push(toFiniteNumber(row[s.key], 0))
    }
    if (referenceLine) allVals.push(referenceLine.value)
    const lo = Math.min(0, min(allVals) ?? 0)
    const hi = max(allVals) ?? 100
    const yS = scaleLinear()
      .domain([lo, hi === lo ? lo + 10 : hi * 1.08])
      .nice()
      .range([innerH, 0])

    const curveFn = pickCurve(curve)
    const computedPaths = series.map((s, idx) => {
      const color = resolveChartColor(s.color, idx)
      const gen = d3Line<Record<string, unknown>>()
        .x((_, i) => xS(i) ?? 0)
        .y((row) => yS(toFiniteNumber(row[s.key], 0)))
        .curve(curveFn)
      return {
        key: s.key,
        label: s.label ?? s.key,
        color,
        dashed: Boolean(s.dashed),
        d: gen(data as Record<string, unknown>[]) ?? "",
        points: data.map((row, i) => ({
          x: xS(i) ?? 0,
          y: yS(toFiniteNumber(row[s.key], 0)),
          val: toFiniteNumber(row[s.key], 0),
        })),
      }
    })

    const legendItems: ChartLegendItem[] = computedPaths.map((p) => ({
      key: p.key,
      label: p.label,
      color: p.color,
    }))

    return { xScale: xS, yScale: yS, yTicks: yS.ticks(4), paths: computedPaths, legend: legendItems }
  }, [data, series, innerW, innerH, curve, referenceLine])

  const xTickStep = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(innerW / 72))))
  // Clamp stale hover index when data shrinks beneath it.
  const clampedHoverIdx = hoverIdx !== null && hoverIdx < data.length ? hoverIdx : null
  const hoverX = clampedHoverIdx !== null ? (xScale(clampedHoverIdx) ?? 0) : null

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      legend={showLegend && series.length > 1 ? legend : undefined}
      activeLegendKey={hoverSeries}
      onHoverLegend={setHoverSeries}
    >
      <div ref={wrapRef} className="relative w-full select-none">
        <svg width={width} height={height} className="block overflow-visible">
          <g transform={`translate(${PAD.left},${PAD.top})`}>
            {showGrid
              ? yTicks.map((t) => (
                  <g key={t} transform={`translate(0,${yScale(t)})`}>
                    <line x1={0} x2={innerW} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" />
                    <text
                      x={-8}
                      dy="0.32em"
                      textAnchor="end"
                      fill="var(--cds-text-secondary)"
                      className="text-3xs tabular-nums"
                    >
                      {formatChartValue(t)}
                    </text>
                  </g>
                ))
              : null}

            {referenceLine ? (
              <g transform={`translate(0,${yScale(referenceLine.value)})`}>
                <line
                  x1={0}
                  x2={innerW}
                  stroke="var(--cds-chart-reference)"
                  strokeDasharray="4 4"
                  strokeWidth={1.2}
                />
                {referenceLine.label ? (
                  <text
                    x={innerW - 2}
                    y={-5}
                    textAnchor="end"
                    fill="var(--cds-chart-reference)"
                    className="text-3xs font-medium"
                  >
                    {referenceLine.label}
                  </text>
                ) : null}
              </g>
            ) : null}

            {paths.map((p) => {
              const dimmed = hoverSeries !== null && hoverSeries !== p.key
              return (
                <g key={p.key} opacity={dimmed ? 0.25 : 1} className="transition-opacity duration-fast">
                  <motion.path
                    d={p.d}
                    fill="none"
                    stroke={p.color}
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={p.dashed ? "5 4" : undefined}
                    initial={false}
                    animate={{ d: p.d }}
                    transition={CHART_SPRING}
                  />
                  {showDots
                    ? p.points.map((pt, i) => (
                        <circle
                          key={i}
                          cx={pt.x}
                          cy={pt.y}
                          r={hoverIdx === i ? 4.5 : 2.8}
                          fill={p.color}
                          stroke="var(--cds-surface-1)"
                          strokeWidth={1.5}
                        />
                      ))
                    : null}
                </g>
              )
            })}

            {clampedHoverIdx !== null && hoverX !== null ? (
              <g className="pointer-events-none">
                <line
                  x1={hoverX}
                  x2={hoverX}
                  y1={0}
                  y2={innerH}
                  stroke="var(--cds-border-strong)"
                  strokeDasharray="3 3"
                />
                {paths.map((p) => {
                  const pt = p.points[clampedHoverIdx]
                  if (!pt) return null
                  return (
                    <circle
                      key={p.key}
                      cx={pt.x}
                      cy={pt.y}
                      r={4.5}
                      fill={p.color}
                      stroke="var(--cds-surface-1)"
                      strokeWidth={2}
                    />
                  )
                })}
              </g>
            ) : null}

            {labels.map((label, i) =>
              i % xTickStep === 0 || i === labels.length - 1 ? (
                <text
                  key={i}
                  x={xScale(i) ?? 0}
                  y={innerH + 18}
                  textAnchor="middle"
                  fill="var(--cds-text-secondary)"
                  className="text-3xs tabular-nums"
                >
                  {label}
                </text>
              ) : null,
            )}

            <rect
              x={0}
              y={0}
              width={innerW}
              height={innerH}
              fill="transparent"
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                const mx = e.clientX - rect.left
                let bestIdx = 0
                let bestDist = Infinity
                for (let i = 0; i < data.length; i++) {
                  const dist = Math.abs((xScale(i) ?? 0) - mx)
                  if (dist < bestDist) {
                    bestDist = dist
                    bestIdx = i
                  }
                }
                setHoverIdx(bestIdx)
              }}
              onMouseLeave={() => setHoverIdx(null)}
            />
          </g>
        </svg>

        {clampedHoverIdx !== null && hoverX !== null ? (
          <ChartTooltip
            x={PAD.left + hoverX}
            y={PAD.top + 8}
            containerWidth={width}
            title={labels[clampedHoverIdx]}
            rows={paths.map((p) => ({
              label: p.label,
              value: formatChartValue(p.points[clampedHoverIdx]?.val ?? 0, unit),
              color: p.color,
            }))}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

export interface AreaChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly Record<string, unknown>[]
  readonly xKey: string
  readonly series: readonly SeriesConfig[]
  readonly stacked?: boolean
  readonly height?: number
  readonly unit?: string
  readonly curve?: "monotone" | "linear"
  readonly showGrid?: boolean
  readonly showLegend?: boolean
}

export function AreaChart({
  title,
  subtitle,
  data: dataProp,
  xKey,
  series: seriesProp,
  stacked = false,
  height = 220,
  unit,
  curve = "monotone",
  showGrid = true,
  showLegend = true,
}: AreaChartProps) {
  const data = Array.isArray(dataProp) ? dataProp : NO_ITEMS
  const series = Array.isArray(seriesProp) ? seriesProp : NO_ITEMS
  const uid = useId().replace(/:/g, "")
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [hoverSeries, setHoverSeries] = useState<string | null>(null)

  const innerW = Math.max(40, width - PAD.left - PAD.right)
  const innerH = Math.max(60, height - PAD.top - PAD.bottom)
  const labels = useMemo(() => data.map((d, i) => String(d[xKey] ?? i)), [data, xKey])

  const { xScale, yScale, yTicks, layers, legend } = useMemo(() => {
    const xS = scalePoint<number>()
      .domain(data.map((_, i) => i))
      .range([0, innerW])
      .padding(0.05)

    const curveFn = curve === "linear" ? curveLinear : curveMonotoneX

    if (stacked) {
      const keys = series.map((s) => s.key)
      const numericRows = data.map((row) => {
        const out: Record<string, number> = {}
        for (const k of keys) out[k] = Math.max(0, toFiniteNumber(row[k], 0))
        return out
      })
      const stackedSeries = d3Stack<Record<string, number>>().keys(keys)(numericRows)
      const hi = max(stackedSeries, (layer) => max(layer, (d) => d[1]) ?? 0) ?? 100
      const yS = scaleLinear()
        .domain([0, hi === 0 ? 10 : hi * 1.08])
        .nice()
        .range([innerH, 0])

      const computed = stackedSeries.map((layer, idx) => {
        const s = series[idx]!
        const color = resolveChartColor(s.color, idx)
        const areaGen = d3Area<[number, number]>()
          .x((_, i) => xS(i) ?? 0)
          .y0((d) => yS(d[0]))
          .y1((d) => yS(d[1]))
          .curve(curveFn)
        const lineGen = d3Line<[number, number]>()
          .x((_, i) => xS(i) ?? 0)
          .y((d) => yS(d[1]))
          .curve(curveFn)
        return {
          key: s.key,
          label: s.label ?? s.key,
          color,
          areaD: areaGen(layer as unknown as [number, number][]) ?? "",
          lineD: lineGen(layer as unknown as [number, number][]) ?? "",
          points: layer.map((pt, i) => ({
            x: xS(i) ?? 0,
            y: yS(pt[1]),
            val: toFiniteNumber(data[i]?.[s.key], 0),
          })),
        }
      })
      return {
        xScale: xS,
        yScale: yS,
        yTicks: yS.ticks(4),
        layers: computed,
        legend: computed.map((c) => ({ key: c.key, label: c.label, color: c.color })),
      }
    }

    const allVals: number[] = []
    for (const row of data) {
      for (const s of series) allVals.push(toFiniteNumber(row[s.key], 0))
    }
    const lo = Math.min(0, min(allVals) ?? 0)
    const hi = max(allVals) ?? 100
    const yS = scaleLinear()
      .domain([lo, hi === lo ? lo + 10 : hi * 1.08])
      .nice()
      .range([innerH, 0])

    const computed = series.map((s, idx) => {
      const color = resolveChartColor(s.color, idx)
      const areaGen = d3Area<Record<string, unknown>>()
        .x((_, i) => xS(i) ?? 0)
        .y0(yS(lo))
        .y1((row) => yS(toFiniteNumber(row[s.key], 0)))
        .curve(curveFn)
      const lineGen = d3Line<Record<string, unknown>>()
        .x((_, i) => xS(i) ?? 0)
        .y((row) => yS(toFiniteNumber(row[s.key], 0)))
        .curve(curveFn)
      return {
        key: s.key,
        label: s.label ?? s.key,
        color,
        areaD: areaGen(data as Record<string, unknown>[]) ?? "",
        lineD: lineGen(data as Record<string, unknown>[]) ?? "",
        points: data.map((row, i) => ({
          x: xS(i) ?? 0,
          y: yS(toFiniteNumber(row[s.key], 0)),
          val: toFiniteNumber(row[s.key], 0),
        })),
      }
    })

    return {
      xScale: xS,
      yScale: yS,
      yTicks: yS.ticks(4),
      layers: computed,
      legend: computed.map((c) => ({ key: c.key, label: c.label, color: c.color })),
    }
  }, [data, series, stacked, innerW, innerH, curve])

  const xTickStep = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(innerW / 72))))
  // Clamp stale hover index when data shrinks beneath it.
  const clampedHoverIdx = hoverIdx !== null && hoverIdx < data.length ? hoverIdx : null
  const hoverX = clampedHoverIdx !== null ? (xScale(clampedHoverIdx) ?? 0) : null

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      legend={showLegend && series.length > 1 ? legend : undefined}
      activeLegendKey={hoverSeries}
      onHoverLegend={setHoverSeries}
    >
      <div ref={wrapRef} className="relative w-full select-none">
        <svg width={width} height={height} className="block overflow-visible">
          <defs>
            {layers.map((layer, idx) => (
              <linearGradient key={layer.key} id={`area-grad-${uid}-${idx}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={layer.color} stopOpacity={0.34} />
                <stop offset="100%" stopColor={layer.color} stopOpacity={0.02} />
              </linearGradient>
            ))}
          </defs>
          <g transform={`translate(${PAD.left},${PAD.top})`}>
            {showGrid
              ? yTicks.map((t) => (
                  <g key={t} transform={`translate(0,${yScale(t)})`}>
                    <line x1={0} x2={innerW} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" />
                    <text
                      x={-8}
                      dy="0.32em"
                      textAnchor="end"
                      fill="var(--cds-text-secondary)"
                      className="text-3xs tabular-nums"
                    >
                      {formatChartValue(t)}
                    </text>
                  </g>
                ))
              : null}

            {layers.map((layer, idx) => {
              const dimmed = hoverSeries !== null && hoverSeries !== layer.key
              return (
                <g key={layer.key} opacity={dimmed ? 0.25 : 1} className="transition-opacity duration-fast">
                  <motion.path
                    d={layer.areaD}
                    fill={`url(#area-grad-${uid}-${idx})`}
                    initial={false}
                    animate={{ d: layer.areaD }}
                    transition={CHART_SPRING}
                  />
                  <motion.path
                    d={layer.lineD}
                    fill="none"
                    stroke={layer.color}
                    strokeWidth={2}
                    strokeLinecap="round"
                    initial={false}
                    animate={{ d: layer.lineD }}
                    transition={CHART_SPRING}
                  />
                </g>
              )
            })}

            {clampedHoverIdx !== null && hoverX !== null ? (
              <g className="pointer-events-none">
                <line
                  x1={hoverX}
                  x2={hoverX}
                  y1={0}
                  y2={innerH}
                  stroke="var(--cds-border-strong)"
                  strokeDasharray="3 3"
                />
                {layers.map((layer) => {
                  const pt = layer.points[clampedHoverIdx]
                  if (!pt) return null
                  return (
                    <circle
                      key={layer.key}
                      cx={pt.x}
                      cy={pt.y}
                      r={4.2}
                      fill={layer.color}
                      stroke="var(--cds-surface-1)"
                      strokeWidth={2}
                    />
                  )
                })}
              </g>
            ) : null}

            {labels.map((label, i) =>
              i % xTickStep === 0 || i === labels.length - 1 ? (
                <text
                  key={i}
                  x={xScale(i) ?? 0}
                  y={innerH + 18}
                  textAnchor="middle"
                  fill="var(--cds-text-secondary)"
                  className="text-3xs tabular-nums"
                >
                  {label}
                </text>
              ) : null,
            )}

            <rect
              x={0}
              y={0}
              width={innerW}
              height={innerH}
              fill="transparent"
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                const mx = e.clientX - rect.left
                let bestIdx = 0
                let bestDist = Infinity
                for (let i = 0; i < data.length; i++) {
                  const dist = Math.abs((xScale(i) ?? 0) - mx)
                  if (dist < bestDist) {
                    bestDist = dist
                    bestIdx = i
                  }
                }
                setHoverIdx(bestIdx)
              }}
              onMouseLeave={() => setHoverIdx(null)}
            />
          </g>
        </svg>

        {clampedHoverIdx !== null && hoverX !== null ? (
          <ChartTooltip
            x={PAD.left + hoverX}
            y={PAD.top + 8}
            containerWidth={width}
            title={labels[clampedHoverIdx]}
            rows={layers.map((l) => ({
              label: l.label,
              value: formatChartValue(l.points[clampedHoverIdx]?.val ?? 0, unit),
              color: l.color,
            }))}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

export interface BarChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly Record<string, unknown>[]
  readonly xKey: string
  readonly series: readonly SeriesConfig[]
  readonly orientation?: "vertical" | "horizontal"
  readonly stacked?: boolean
  readonly height?: number
  readonly unit?: string
  readonly showGrid?: boolean
  readonly showLegend?: boolean
  readonly showValues?: boolean
}

export function BarChart({
  title,
  subtitle,
  data: dataProp,
  xKey,
  series: seriesProp,
  orientation = "vertical",
  stacked = false,
  height = 224,
  unit,
  showGrid = true,
  showLegend = true,
  showValues = false,
}: BarChartProps) {
  const data = Array.isArray(dataProp) ? dataProp : NO_ITEMS
  const series = Array.isArray(seriesProp) ? seriesProp : NO_ITEMS
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [hoverSeries, setHoverSeries] = useState<string | null>(null)

  const labels = useMemo(() => data.map((d, i) => String(d[xKey] ?? i)), [data, xKey])
  const legend = useMemo<ChartLegendItem[]>(
    () => series.map((s, i) => ({ key: s.key, label: s.label ?? s.key, color: resolveChartColor(s.color, i) })),
    [series],
  )

  const padLeft = orientation === "horizontal" ? Math.min(120, Math.max(64, max(labels, (l) => l.length * 6.5) ?? 72)) : PAD.left
  const innerW = Math.max(60, width - padLeft - PAD.right)
  const innerH = Math.max(70, height - PAD.top - PAD.bottom)

  const maxVal = useMemo(() => {
    if (stacked) {
      return (
        max(data, (row) => series.reduce((sum, s) => sum + Math.max(0, toFiniteNumber(row[s.key], 0)), 0)) ?? 10
      )
    }
    let hi = 0
    for (const row of data) {
      for (const s of series) hi = Math.max(hi, toFiniteNumber(row[s.key], 0))
    }
    return hi || 10
  }, [data, series, stacked])

  if (orientation === "horizontal") {
    const yBand = scaleBand<number>()
      .domain(data.map((_, i) => i))
      .range([0, innerH])
      .padding(0.24)
    const xLin = scaleLinear().domain([0, maxVal * 1.1]).nice().range([0, innerW])
    const subBand = scaleBand<number>()
      .domain(series.map((_, i) => i))
      .range([0, yBand.bandwidth()])
      .padding(0.1)

    return (
      <ChartFrame
        title={title}
        subtitle={subtitle}
        legend={showLegend && series.length > 1 ? legend : undefined}
        activeLegendKey={hoverSeries}
        onHoverLegend={setHoverSeries}
      >
        <div ref={wrapRef} className="relative w-full select-none">
          <svg width={width} height={height} className="block overflow-visible">
            <g transform={`translate(${padLeft},${PAD.top})`}>
              {showGrid
                ? xLin.ticks(4).map((t) => (
                    <g key={t} transform={`translate(${xLin(t)},0)`}>
                      <line y1={0} y2={innerH} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" />
                      <text
                        y={innerH + 16}
                        textAnchor="middle"
                        fill="var(--cds-text-secondary)"
                        className="text-3xs tabular-nums"
                      >
                        {formatChartValue(t)}
                      </text>
                    </g>
                  ))
                : null}

              {data.map((row, rIdx) => {
                const y0 = yBand(rIdx) ?? 0
                let running = 0
                return (
                  <g
                    key={rIdx}
                    onMouseEnter={() => setHoverIdx(rIdx)}
                    onMouseLeave={() => setHoverIdx(null)}
                    opacity={hoverIdx !== null && hoverIdx !== rIdx ? 0.55 : 1}
                    className="transition-opacity duration-fast"
                  >
                    <text
                      x={-8}
                      y={y0 + yBand.bandwidth() / 2}
                      dy="0.32em"
                      textAnchor="end"
                      fill="var(--cds-text-secondary)"
                      className="text-3xs"
                    >
                      {labels[rIdx]}
                    </text>
                    {series.map((s, sIdx) => {
                      const val = Math.max(0, toFiniteNumber(row[s.key], 0))
                      const xPos = stacked ? xLin(running) : 0
                      const barW = Math.max(2, xLin(running + val) - xPos)
                      const barY = stacked ? y0 : y0 + (subBand(sIdx) ?? 0)
                      const barH = stacked ? yBand.bandwidth() : subBand.bandwidth()
                      if (stacked) running += val
                      const color = resolveChartColor(s.color, sIdx)
                      return (
                        <motion.rect
                          key={s.key}
                          x={xPos}
                          y={barY}
                          height={Math.max(4, barH)}
                          rx={4}
                          fill={color}
                          opacity={hoverSeries !== null && hoverSeries !== s.key ? 0.3 : 1}
                          initial={false}
                          animate={{ width: barW, x: xPos }}
                          transition={CHART_SPRING}
                        />
                      )
                    })}
                  </g>
                )
              })}
            </g>
          </svg>
          {hoverIdx !== null ? (
            <ChartTooltip
              x={padLeft + innerW * 0.5}
              y={PAD.top + (yBand(hoverIdx) ?? 0)}
              containerWidth={width}
              title={labels[hoverIdx]}
              rows={series.map((s, i) => ({
                label: s.label ?? s.key,
                value: formatChartValue(toFiniteNumber(data[hoverIdx]?.[s.key], 0), unit),
                color: resolveChartColor(s.color, i),
              }))}
            />
          ) : null}
        </div>
      </ChartFrame>
    )
  }

  const xBand = scaleBand<number>()
    .domain(data.map((_, i) => i))
    .range([0, innerW])
    .padding(0.26)
  const yLin = scaleLinear().domain([0, maxVal * 1.1]).nice().range([innerH, 0])
  const subBand = scaleBand<number>()
    .domain(series.map((_, i) => i))
    .range([0, xBand.bandwidth()])
    .padding(0.1)

  const xTickStep = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(innerW / 68))))

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      legend={showLegend && series.length > 1 ? legend : undefined}
      activeLegendKey={hoverSeries}
      onHoverLegend={setHoverSeries}
    >
      <div ref={wrapRef} className="relative w-full select-none">
        <svg width={width} height={height} className="block overflow-visible">
          <g transform={`translate(${PAD.left},${PAD.top})`}>
            {showGrid
              ? yLin.ticks(4).map((t) => (
                  <g key={t} transform={`translate(0,${yLin(t)})`}>
                    <line x1={0} x2={innerW} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" />
                    <text
                      x={-8}
                      dy="0.32em"
                      textAnchor="end"
                      fill="var(--cds-text-secondary)"
                      className="text-3xs tabular-nums"
                    >
                      {formatChartValue(t)}
                    </text>
                  </g>
                ))
              : null}

            {data.map((row, rIdx) => {
              const x0 = xBand(rIdx) ?? 0
              let running = 0
              return (
                <g
                  key={rIdx}
                  onMouseEnter={() => setHoverIdx(rIdx)}
                  onMouseLeave={() => setHoverIdx(null)}
                  opacity={hoverIdx !== null && hoverIdx !== rIdx ? 0.55 : 1}
                  className="transition-opacity duration-fast"
                >
                  {series.map((s, sIdx) => {
                    const val = Math.max(0, toFiniteNumber(row[s.key], 0))
                    const yTop = yLin(running + val)
                    const yBot = yLin(running)
                    const barH = Math.max(2, yBot - yTop)
                    const barX = stacked ? x0 : x0 + (subBand(sIdx) ?? 0)
                    const barW = stacked ? xBand.bandwidth() : subBand.bandwidth()
                    if (stacked) running += val
                    const color = resolveChartColor(s.color, sIdx)
                    return (
                      <g key={s.key}>
                        <motion.rect
                          x={barX}
                          width={Math.max(4, barW)}
                          rx={4}
                          fill={color}
                          opacity={hoverSeries !== null && hoverSeries !== s.key ? 0.3 : 1}
                          initial={false}
                          animate={{ y: yTop, height: barH }}
                          transition={CHART_SPRING}
                        />
                        {showValues && !stacked && barW >= 18 ? (
                          <text
                            x={barX + barW / 2}
                            y={yTop - 4}
                            textAnchor="middle"
                            fill="var(--cds-text-secondary)"
                            className="text-3xs tabular-nums"
                          >
                            {formatChartValue(val)}
                          </text>
                        ) : null}
                      </g>
                    )
                  })}
                  {rIdx % xTickStep === 0 || rIdx === labels.length - 1 ? (
                    <text
                      x={x0 + xBand.bandwidth() / 2}
                      y={innerH + 18}
                      textAnchor="middle"
                      fill="var(--cds-text-secondary)"
                      className="text-3xs tabular-nums"
                    >
                      {labels[rIdx]}
                    </text>
                  ) : null}
                </g>
              )
            })}
          </g>
        </svg>

        {hoverIdx !== null ? (
          <ChartTooltip
            x={PAD.left + (xBand(hoverIdx) ?? 0) + xBand.bandwidth() / 2}
            y={PAD.top + 8}
            containerWidth={width}
            title={labels[hoverIdx]}
            rows={series.map((s, i) => ({
              label: s.label ?? s.key,
              value: formatChartValue(toFiniteNumber(data[hoverIdx]?.[s.key], 0), unit),
              color: resolveChartColor(s.color, i),
            }))}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

export interface ComposedChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly Record<string, unknown>[]
  readonly xKey: string
  readonly bars?: readonly SeriesConfig[]
  readonly lines?: readonly SeriesConfig[]
  /** Schema form: mixed series split by `type` (bar → bars, else lines). */
  readonly series?: readonly (SeriesConfig & { readonly type?: "line" | "area" | "bar" })[]
  readonly height?: number
  readonly unit?: string
  readonly showGrid?: boolean
  readonly showLegend?: boolean
}

export function ComposedChart({
  title,
  subtitle,
  data: dataProp,
  xKey,
  bars: barsProp,
  lines: linesProp,
  series: seriesProp,
  height = 230,
  unit,
  showGrid = true,
  showLegend = true,
}: ComposedChartProps) {
  const data = Array.isArray(dataProp) ? dataProp : NO_ITEMS
  const derivedBars = Array.isArray(seriesProp)
    ? seriesProp.filter((s) => s.type === "bar")
    : []
  const derivedLines = Array.isArray(seriesProp)
    ? seriesProp.filter((s) => s.type !== "bar")
    : []
  const bars = Array.isArray(barsProp) ? barsProp : derivedBars
  const lines = Array.isArray(linesProp) ? linesProp : derivedLines
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const innerW = Math.max(60, width - PAD.left - PAD.right)
  const innerH = Math.max(70, height - PAD.top - PAD.bottom)
  const labels = useMemo(() => data.map((d, i) => String(d[xKey] ?? i)), [data, xKey])

  const { xBand, subBand, yLin, linePaths, legend } = useMemo(() => {
    const xB = scaleBand<number>()
      .domain(data.map((_, i) => i))
      .range([0, innerW])
      .padding(0.28)
    const sB = scaleBand<number>()
      .domain(bars.map((_, i) => i))
      .range([0, xB.bandwidth()])
      .padding(0.1)

    let hi = 0
    for (const row of data) {
      for (const s of [...bars, ...lines]) hi = Math.max(hi, toFiniteNumber(row[s.key], 0))
    }
    const yS = scaleLinear().domain([0, (hi || 10) * 1.12]).nice().range([innerH, 0])

    const computedLines = lines.map((l, idx) => {
      const color = resolveChartColor(l.color, bars.length + idx)
      const gen = d3Line<Record<string, unknown>>()
        .x((_, i) => (xB(i) ?? 0) + xB.bandwidth() / 2)
        .y((row) => yS(toFiniteNumber(row[l.key], 0)))
        .curve(curveMonotoneX)
      return {
        key: l.key,
        label: l.label ?? l.key,
        color,
        dashed: Boolean(l.dashed),
        d: gen(data as Record<string, unknown>[]) ?? "",
      }
    })

    const legendItems: ChartLegendItem[] = [
      ...bars.map((b, i) => ({ key: b.key, label: b.label ?? b.key, color: resolveChartColor(b.color, i) })),
      ...computedLines.map((l) => ({ key: l.key, label: l.label, color: l.color })),
    ]

    return { xBand: xB, subBand: sB, yLin: yS, linePaths: computedLines, legend: legendItems }
  }, [data, bars, lines, innerW, innerH])

  return (
    <ChartFrame title={title} subtitle={subtitle} legend={showLegend ? legend : undefined}>
      <div ref={wrapRef} className="relative w-full select-none">
        <svg width={width} height={height} className="block overflow-visible">
          <g transform={`translate(${PAD.left},${PAD.top})`}>
            {showGrid
              ? yLin.ticks(4).map((t) => (
                  <g key={t} transform={`translate(0,${yLin(t)})`}>
                    <line x1={0} x2={innerW} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" />
                    <text x={-8} dy="0.32em" textAnchor="end" fill="var(--cds-text-secondary)" className="text-3xs tabular-nums">
                      {formatChartValue(t)}
                    </text>
                  </g>
                ))
              : null}

            {data.map((row, rIdx) => {
              const x0 = xBand(rIdx) ?? 0
              return (
                <g key={rIdx} onMouseEnter={() => setHoverIdx(rIdx)} onMouseLeave={() => setHoverIdx(null)}>
                  {bars.map((b, bIdx) => {
                    const val = Math.max(0, toFiniteNumber(row[b.key], 0))
                    const yTop = yLin(val)
                    const barH = Math.max(2, innerH - yTop)
                    return (
                      <motion.rect
                        key={b.key}
                        x={x0 + (subBand(bIdx) ?? 0)}
                        width={Math.max(4, subBand.bandwidth())}
                        rx={4}
                        fill={resolveChartColor(b.color, bIdx)}
                        opacity={hoverIdx !== null && hoverIdx !== rIdx ? 0.5 : 0.88}
                        initial={false}
                        animate={{ y: yTop, height: barH }}
                        transition={CHART_SPRING}
                      />
                    )
                  })}
                  <text
                    x={x0 + xBand.bandwidth() / 2}
                    y={innerH + 18}
                    textAnchor="middle"
                    fill="var(--cds-text-secondary)"
                    className="text-3xs tabular-nums"
                  >
                    {labels[rIdx]}
                  </text>
                </g>
              )
            })}

            {linePaths.map((l) => (
              <motion.path
                key={l.key}
                d={l.d}
                fill="none"
                stroke={l.color}
                strokeWidth={2.2}
                strokeDasharray={l.dashed ? "5 4" : undefined}
                strokeLinecap="round"
                className="pointer-events-none"
                initial={false}
                animate={{ d: l.d }}
                transition={CHART_SPRING}
              />
            ))}
          </g>
        </svg>

        {hoverIdx !== null ? (
          <ChartTooltip
            x={PAD.left + (xBand(hoverIdx) ?? 0) + xBand.bandwidth() / 2}
            y={PAD.top + 8}
            containerWidth={width}
            title={labels[hoverIdx]}
            rows={[
              ...bars.map((b, i) => ({
                label: b.label ?? b.key,
                value: formatChartValue(toFiniteNumber(data[hoverIdx]?.[b.key], 0), unit),
                color: resolveChartColor(b.color, i),
              })),
              ...lines.map((l, i) => ({
                label: l.label ?? l.key,
                value: formatChartValue(toFiniteNumber(data[hoverIdx]?.[l.key], 0), unit),
                color: resolveChartColor(l.color, bars.length + i),
              })),
            ]}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

export interface ScatterPoint {
  readonly x: number
  readonly y: number
  readonly r?: number
  /** Schema form: bubble `size` instead of radius `r`. */
  readonly size?: number
  readonly label?: string
  readonly group?: string
}

export interface ScatterChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly ScatterPoint[]
  readonly xLabel?: string
  readonly yLabel?: string
  readonly height?: number
  readonly showGrid?: boolean
  readonly showLegend?: boolean
}

export function ScatterChart({
  title,
  subtitle,
  data: dataProp,
  xLabel,
  yLabel,
  height = 230,
  showGrid = true,
  showLegend = true,
}: ScatterChartProps) {
  const data = Array.isArray(dataProp) ? dataProp : NO_ITEMS
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const innerW = Math.max(60, width - PAD.left - PAD.right)
  const innerH = Math.max(70, height - PAD.top - PAD.bottom - (xLabel ? 12 : 0))

  const groups = useMemo(() => {
    const uniq = Array.from(new Set(data.map((d) => d.group ?? "Series")))
    return uniq.map((g, i) => ({ key: g, label: g, color: resolveChartColor(undefined, i) }))
  }, [data])
  const groupColor = useMemo(() => new Map(groups.map((g) => [g.key, g.color])), [groups])

  const xMin = min(data, (d) => d.x) ?? 0
  const xMax = max(data, (d) => d.x) ?? 10
  const yMin = min(data, (d) => d.y) ?? 0
  const yMax = max(data, (d) => d.y) ?? 10

  const xScale = scaleLinear()
    .domain([xMin === xMax ? xMin - 1 : xMin, xMin === xMax ? xMax + 1 : xMax])
    .nice()
    .range([0, innerW])
  const yScale = scaleLinear()
    .domain([yMin === yMax ? yMin - 1 : yMin, yMin === yMax ? yMax + 1 : yMax])
    .nice()
    .range([innerH, 0])

  const hovered = hoverIdx !== null ? data[hoverIdx] : null

  return (
    <ChartFrame title={title} subtitle={subtitle} legend={showLegend && groups.length > 1 ? groups : undefined}>
      <div ref={wrapRef} className="relative w-full select-none">
        <svg width={width} height={height} className="block overflow-visible">
          <g transform={`translate(${PAD.left},${PAD.top})`}>
            {showGrid
              ? yScale.ticks(4).map((t) => (
                  <g key={t} transform={`translate(0,${yScale(t)})`}>
                    <line x1={0} x2={innerW} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" />
                    <text x={-8} dy="0.32em" textAnchor="end" fill="var(--cds-text-secondary)" className="text-3xs tabular-nums">
                      {formatChartValue(t)}
                    </text>
                  </g>
                ))
              : null}
            {xScale.ticks(5).map((t) => (
              <g key={t} transform={`translate(${xScale(t)},0)`}>
                {showGrid ? <line y1={0} y2={innerH} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" /> : null}
                <text y={innerH + 16} textAnchor="middle" fill="var(--cds-text-secondary)" className="text-3xs tabular-nums">
                  {formatChartValue(t)}
                </text>
              </g>
            ))}
            {xLabel ? (
              <text x={innerW / 2} y={innerH + 30} textAnchor="middle" fill="var(--cds-text-muted)" className="text-3xs">
                {xLabel}
              </text>
            ) : null}
            {yLabel ? (
              <text
                transform={`translate(-34,${innerH / 2}) rotate(-90)`}
                textAnchor="middle"
                fill="var(--cds-text-muted)"
                className="text-3xs"
              >
                {yLabel}
              </text>
            ) : null}

            {data.map((pt, i) => {
              const color = groupColor.get(pt.group ?? "Series") ?? "var(--chart-1)"
              const r = Math.min(18, Math.max(4, pt.r ?? pt.size ?? 5))
              return (
                <motion.circle
                  key={i}
                  cx={xScale(pt.x)}
                  cy={yScale(pt.y)}
                  r={hoverIdx === i ? r + 2 : r}
                  fill={color}
                  fillOpacity={hoverIdx === null || hoverIdx === i ? 0.85 : 0.35}
                  stroke="var(--cds-surface-1)"
                  strokeWidth={1.5}
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx(null)}
                  initial={false}
                  animate={{ cx: xScale(pt.x), cy: yScale(pt.y) }}
                  transition={CHART_SPRING}
                  className="cursor-pointer"
                />
              )
            })}
          </g>
        </svg>

        {hovered ? (
          <ChartTooltip
            x={PAD.left + xScale(hovered.x)}
            y={PAD.top + yScale(hovered.y)}
            containerWidth={width}
            title={hovered.label ?? hovered.group ?? "Point"}
            rows={[
              { label: xLabel ?? "X", value: formatChartValue(hovered.x) },
              { label: yLabel ?? "Y", value: formatChartValue(hovered.y) },
            ]}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

export interface CandlestickPoint {
  readonly date: string
  readonly open: number
  readonly high: number
  readonly low: number
  readonly close: number
  readonly volume?: number
}

export interface CandlestickChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly CandlestickPoint[]
  readonly height?: number
  readonly unit?: string
  readonly showVolume?: boolean
}

export function CandlestickChart({
  title,
  subtitle,
  data: dataProp,
  height = 240,
  unit = "$",
  showVolume: showVolumeProp,
}: CandlestickChartProps) {
  const data = Array.isArray(dataProp) ? dataProp : NO_ITEMS
  const showVolume =
    showVolumeProp ?? data.some((d) => typeof d.volume === "number")
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const innerW = Math.max(60, width - PAD.left - PAD.right)
  const innerH = Math.max(80, height - PAD.top - PAD.bottom)
  const priceH = showVolume ? innerH * 0.74 : innerH

  const xBand = scaleBand<number>()
    .domain(data.map((_, i) => i))
    .range([0, innerW])
    .padding(0.32)

  const lo = min(data, (d) => d.low) ?? 0
  const hi = max(data, (d) => d.high) ?? 100
  const padVal = Math.max(1, (hi - lo) * 0.08)
  const yPrice = scaleLinear().domain([lo - padVal, hi + padVal]).nice().range([priceH, 0])

  const maxVol = max(data, (d) => d.volume ?? 0) ?? 1
  const yVol = scaleLinear().domain([0, maxVol]).range([innerH, priceH + 8])

  const hovered = hoverIdx !== null ? data[hoverIdx] : null
  const xTickStep = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(innerW / 76))))

  return (
    <ChartFrame title={title} subtitle={subtitle}>
      <div ref={wrapRef} className="relative w-full select-none">
        <svg width={width} height={height} className="block overflow-visible">
          <g transform={`translate(${PAD.left},${PAD.top})`}>
            {yPrice.ticks(4).map((t) => (
              <g key={t} transform={`translate(0,${yPrice(t)})`}>
                <line x1={0} x2={innerW} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" />
                <text x={-8} dy="0.32em" textAnchor="end" fill="var(--cds-text-secondary)" className="text-3xs tabular-nums">
                  {formatChartValue(t)}
                </text>
              </g>
            ))}

            {data.map((d, i) => {
              const x0 = xBand(i) ?? 0
              const cx = x0 + xBand.bandwidth() / 2
              const up = d.close >= d.open
              const color = up ? "var(--cds-chart-status-good)" : "var(--cds-chart-status-critical)"
              const bodyTop = yPrice(Math.max(d.open, d.close))
              const bodyBot = yPrice(Math.min(d.open, d.close))
              const bodyH = Math.max(2, bodyBot - bodyTop)
              return (
                <g key={i} onMouseEnter={() => setHoverIdx(i)} onMouseLeave={() => setHoverIdx(null)}>
                  <line x1={cx} x2={cx} y1={yPrice(d.high)} y2={yPrice(d.low)} stroke={color} strokeWidth={1.5} />
                  <motion.rect
                    x={x0}
                    width={Math.max(4, xBand.bandwidth())}
                    rx={2}
                    fill={color}
                    opacity={hoverIdx !== null && hoverIdx !== i ? 0.5 : 1}
                    initial={false}
                    animate={{ y: bodyTop, height: bodyH }}
                    transition={CHART_SPRING}
                  />
                  {showVolume && d.volume !== undefined ? (
                    <rect
                      x={x0}
                      y={yVol(d.volume)}
                      width={Math.max(4, xBand.bandwidth())}
                      height={Math.max(1, innerH - yVol(d.volume))}
                      fill={color}
                      opacity={0.25}
                      rx={1}
                    />
                  ) : null}
                  {i % xTickStep === 0 || i === data.length - 1 ? (
                    <text
                      x={cx}
                      y={innerH + 18}
                      textAnchor="middle"
                      fill="var(--cds-text-secondary)"
                      className="text-3xs tabular-nums"
                    >
                      {d.date}
                    </text>
                  ) : null}
                </g>
              )
            })}
          </g>
        </svg>

        {hovered && hoverIdx !== null ? (
          <ChartTooltip
            x={PAD.left + (xBand(hoverIdx) ?? 0) + xBand.bandwidth() / 2}
            y={PAD.top + 8}
            containerWidth={width}
            title={hovered.date}
            rows={[
              { label: "Open", value: formatChartValue(hovered.open, unit) },
              { label: "High", value: formatChartValue(hovered.high, unit) },
              { label: "Low", value: formatChartValue(hovered.low, unit) },
              { label: "Close", value: formatChartValue(hovered.close, unit) },
              ...(hovered.volume !== undefined ? [{ label: "Vol", value: formatChartValue(hovered.volume) }] : []),
            ]}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

export interface LiveLineChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data?: readonly { readonly label: string; readonly value: number }[]
  /** Schema form: points with `t` timestamps instead of labelled data. */
  readonly points?: readonly { readonly t: number | string; readonly value: number }[]
  readonly color?: string
  readonly height?: number
  readonly unit?: string
  readonly showPulse?: boolean
  readonly target?: number
  /** Schema form: tone name used as the series color. */
  readonly tone?: string
}

export function LiveLineChart({
  title,
  subtitle,
  data: dataProp,
  points,
  color: colorProp,
  tone,
  height = 190,
  unit,
  showPulse = true,
  target,
}: LiveLineChartProps) {
  const data: readonly { readonly label: string; readonly value: number }[] =
    Array.isArray(dataProp)
      ? dataProp
      : Array.isArray(points)
        ? points.map((p) => ({ label: String(p.t), value: p.value }))
        : []
  const color = colorProp ?? tone
  const uid = useId().replace(/:/g, "")
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const strokeColor = resolveChartColor(color, 0)

  const innerW = Math.max(60, width - PAD.left - PAD.right)
  const innerH = Math.max(60, height - PAD.top - PAD.bottom)

  const xScale = scalePoint<number>()
    .domain(data.map((_, i) => i))
    .range([0, innerW])
  const vals = data.map((d) => d.value)
  if (target !== undefined) vals.push(target)
  const lo = Math.min(0, min(vals) ?? 0)
  const hi = max(vals) ?? 100
  const yScale = scaleLinear()
    .domain([lo, hi === lo ? lo + 10 : hi * 1.1])
    .nice()
    .range([innerH, 0])

  const lineD =
    d3Line<{ readonly label: string; readonly value: number }>()
      .x((_, i) => xScale(i) ?? 0)
      .y((d) => yScale(d.value))
      .curve(curveMonotoneX)(data as { readonly label: string; readonly value: number }[]) ?? ""
  const areaD =
    d3Area<{ readonly label: string; readonly value: number }>()
      .x((_, i) => xScale(i) ?? 0)
      .y0(innerH)
      .y1((d) => yScale(d.value))
      .curve(curveMonotoneX)(data as { readonly label: string; readonly value: number }[]) ?? ""

  const latest = data[data.length - 1]
  const lastX = xScale(Math.max(0, data.length - 1)) ?? 0
  const lastY = latest ? yScale(latest.value) : innerH

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      headerRight={
        latest ? (
          <div className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-panel px-2.5 py-0.5 text-caption font-semibold tabular-nums text-primary">
            {showPulse ? (
              <span className="relative flex size-2">
                <span
                  className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60"
                  style={{ backgroundColor: strokeColor }}
                />
                <span className="relative inline-flex size-2 rounded-full" style={{ backgroundColor: strokeColor }} />
              </span>
            ) : null}
            <span>{formatChartValue(latest.value, unit)}</span>
          </div>
        ) : null
      }
    >
      <div ref={wrapRef} className="relative w-full select-none">
        <svg width={width} height={height} className="block overflow-visible">
          <defs>
            <linearGradient id={`live-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity={0.28} />
              <stop offset="100%" stopColor={strokeColor} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <g transform={`translate(${PAD.left},${PAD.top})`}>
            {yScale.ticks(3).map((t) => (
              <g key={t} transform={`translate(0,${yScale(t)})`}>
                <line x1={0} x2={innerW} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" />
                <text x={-8} dy="0.32em" textAnchor="end" fill="var(--cds-text-secondary)" className="text-3xs tabular-nums">
                  {formatChartValue(t)}
                </text>
              </g>
            ))}

            {target !== undefined ? (
              <line
                x1={0}
                x2={innerW}
                y1={yScale(target)}
                y2={yScale(target)}
                stroke="var(--cds-chart-reference)"
                strokeDasharray="4 4"
              />
            ) : null}

            <motion.path d={areaD} fill={`url(#live-grad-${uid})`} initial={false} animate={{ d: areaD }} transition={CHART_SPRING} />
            <motion.path
              d={lineD}
              fill="none"
              stroke={strokeColor}
              strokeWidth={2.2}
              strokeLinecap="round"
              initial={false}
              animate={{ d: lineD }}
              transition={CHART_SPRING}
            />

            {latest ? (
              <g>
                {showPulse ? (
                  <motion.circle
                    cx={lastX}
                    cy={lastY}
                    r={9}
                    fill={strokeColor}
                    initial={{ opacity: 0.35, scale: 0.7 }}
                    animate={{ opacity: [0.35, 0.05, 0.35], scale: [0.8, 1.35, 0.8] }}
                    transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
                  />
                ) : null}
                <motion.circle
                  cx={lastX}
                  cy={lastY}
                  r={4}
                  fill={strokeColor}
                  stroke="var(--cds-surface-1)"
                  strokeWidth={2}
                  initial={false}
                  animate={{ cx: lastX, cy: lastY }}
                  transition={CHART_SPRING}
                />
              </g>
            ) : null}
          </g>
        </svg>
      </div>
    </ChartFrame>
  )
}
