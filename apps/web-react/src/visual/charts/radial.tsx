import { hierarchy, partition, type HierarchyRectangularNode } from "d3-hierarchy"
import { arc as d3Arc, pie as d3Pie, type PieArcDatum } from "d3-shape"
import { motion } from "motion/react"
import { useMemo, useRef, useState } from "react"
import {
  CHART_SPRING,
  ChartFrame,
  ChartTooltip,
  formatChartValue,
  resolveChartColor,
  useChartWidth,
  type ChartLegendItem,
} from "./chart-utils"

export interface SliceItem {
  readonly label: string
  readonly value: number
  readonly color?: string
}

export interface PieChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly SliceItem[]
  readonly height?: number
  readonly unit?: string
  readonly showLegend?: boolean
  readonly showLabels?: boolean
}

export function PieChart({
  title,
  subtitle,
  data,
  height = 210,
  unit,
  showLegend = true,
  showLabels = false,
}: PieChartProps) {
  return (
    <PieDonutCore
      title={title}
      subtitle={subtitle}
      data={Array.isArray(data) ? data : []}
      height={height}
      unit={unit}
      showLegend={showLegend}
      showLabels={showLabels}
      innerRatio={0}
    />
  )
}

export interface DonutChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly SliceItem[]
  readonly centerLabel?: string
  readonly centerValue?: string
  readonly height?: number
  readonly unit?: string
  readonly showLegend?: boolean
}

export function DonutChart({
  title,
  subtitle,
  data,
  centerLabel,
  centerValue,
  height = 216,
  unit,
  showLegend = true,
}: DonutChartProps) {
  return (
    <PieDonutCore
      title={title}
      subtitle={subtitle}
      data={Array.isArray(data) ? data : []}
      centerLabel={centerLabel}
      centerValue={centerValue}
      height={height}
      unit={unit}
      showLegend={showLegend}
      innerRatio={0.62}
    />
  )
}

function PieDonutCore({
  title,
  subtitle,
  data,
  centerLabel,
  centerValue,
  height,
  unit,
  showLegend,
  showLabels = false,
  innerRatio,
}: {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly SliceItem[]
  readonly centerLabel?: string
  readonly centerValue?: string
  readonly height: number
  readonly unit?: string
  readonly showLegend: boolean
  readonly showLabels?: boolean
  readonly innerRatio: number
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef, 360)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const total = useMemo(() => data.reduce((sum, d) => sum + Math.max(0, d.value), 0), [data])
  const radius = Math.max(48, Math.min(height / 2 - 12, width / 2 - 16))
  const innerRadius = radius * innerRatio

  const arcs = useMemo(() => {
    const pieGen = d3Pie<SliceItem>()
      .value((d) => Math.max(0, d.value))
      .sort(null)
      .padAngle(innerRatio > 0 ? 0.025 : 0.01)
    const arcGen = d3Arc<PieArcDatum<SliceItem>>()
      .innerRadius(innerRadius)
      .outerRadius(radius)
      .cornerRadius(innerRatio > 0 ? 5 : 2)
    const hoverArcGen = d3Arc<PieArcDatum<SliceItem>>()
      .innerRadius(innerRadius)
      .outerRadius(radius + 5)
      .cornerRadius(innerRatio > 0 ? 5 : 2)

    return pieGen(data as SliceItem[]).map((datum, idx) => ({
      idx,
      item: datum.data,
      color: resolveChartColor(datum.data.color, idx),
      d: arcGen(datum) ?? "",
      hoverD: hoverArcGen(datum) ?? "",
      centroid: arcGen.centroid(datum),
      pct: total > 0 ? (Math.max(0, datum.data.value) / total) * 100 : 0,
    }))
  }, [data, innerRadius, radius, innerRatio, total])

  const legend: ChartLegendItem[] = arcs.map((a) => ({
    key: String(a.idx),
    label: `${a.item.label} (${a.pct.toFixed(0)}%)`,
    color: a.color,
  }))

  const active = hoverIdx !== null ? arcs[hoverIdx] : null

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      legend={showLegend ? legend : undefined}
      activeLegendKey={hoverIdx !== null ? String(hoverIdx) : null}
      onHoverLegend={(k) => setHoverIdx(k === null ? null : Number(k))}
    >
      <div ref={wrapRef} className="relative flex w-full items-center justify-center select-none">
        <svg width={Math.min(width, height + 24)} height={height} className="block overflow-visible">
          <g transform={`translate(${Math.min(width, height + 24) / 2},${height / 2})`}>
            {arcs.map((a) => {
              const isHovered = hoverIdx === a.idx
              const dimmed = hoverIdx !== null && !isHovered
              return (
                <g key={a.idx} onMouseEnter={() => setHoverIdx(a.idx)} onMouseLeave={() => setHoverIdx(null)}>
                  <motion.path
                    fill={a.color}
                    opacity={dimmed ? 0.4 : 1}
                    initial={false}
                    animate={{ d: isHovered ? a.hoverD : a.d }}
                    transition={CHART_SPRING}
                    className="cursor-pointer transition-opacity duration-fast"
                  />
                  {showLabels && a.pct >= 8 ? (
                    <text
                      x={a.centroid[0]}
                      y={a.centroid[1]}
                      textAnchor="middle"
                      dy="0.32em"
                      fill="var(--cds-text-primary)"
                      className="pointer-events-none text-3xs font-medium tabular-nums"
                    >
                      {a.pct.toFixed(0)}%
                    </text>
                  ) : null}
                </g>
              )
            })}

            {innerRatio > 0 ? (
              <g className="pointer-events-none" textAnchor="middle">
                <text
                  y={-3}
                  fill="var(--cds-text-primary)"
                  className="text-heading font-semibold tabular-nums"
                >
                  {active ? formatChartValue(active.item.value, unit) : (centerValue ?? formatChartValue(total, unit))}
                </text>
                <text y={14} fill="var(--cds-text-secondary)" className="text-2xs">
                  {active ? `${active.item.label} · ${active.pct.toFixed(1)}%` : (centerLabel ?? "Total")}
                </text>
              </g>
            ) : null}
          </g>
        </svg>

        {active && innerRatio === 0 ? (
          <ChartTooltip
            x={width / 2}
            y={12}
            containerWidth={width}
            rows={[
              {
                label: active.item.label,
                value: `${formatChartValue(active.item.value, unit)} (${active.pct.toFixed(1)}%)`,
                color: active.color,
              },
            ]}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

export interface RadarChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly axes: readonly string[]
  readonly series: readonly {
    readonly name?: string
    /** Schema form: `label` instead of `name`. */
    readonly label?: string
    readonly values: readonly number[]
    readonly color?: string
  }[]
  readonly maxValue?: number
  /** Schema form: `max` instead of `maxValue`. */
  readonly max?: number
  readonly height?: number
  readonly showLegend?: boolean
}

export function RadarChart({
  title,
  subtitle,
  axes: axesProp,
  series: seriesProp,
  maxValue: maxValueProp,
  max,
  height = 240,
  showLegend = true,
}: RadarChartProps) {
  const axes = Array.isArray(axesProp) ? axesProp : []
  const series = (Array.isArray(seriesProp) ? seriesProp : []).map((s) => ({
    ...s,
    name: s.name ?? s.label ?? "Series",
    values: Array.isArray(s.values) ? s.values : [],
  }))
  const maxValue = maxValueProp ?? max
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef, 360)
  const [hoverSeries, setHoverSeries] = useState<string | null>(null)

  const svgW = Math.min(width, height + 80)
  const cx = svgW / 2
  const cy = height / 2
  const radius = Math.max(48, Math.min(cx, cy) - 28)

  const maxV = useMemo(() => {
    if (maxValue && maxValue > 0) return maxValue
    let hi = 0
    for (const s of series) for (const v of s.values) hi = Math.max(hi, v)
    return hi || 100
  }, [series, maxValue])

  const angleFor = (idx: number) => (Math.PI * 2 * idx) / axes.length - Math.PI / 2

  const polygons = series.map((s, sIdx) => {
    const color = resolveChartColor(s.color, sIdx)
    const pts = axes.map((_, i) => {
      const val = Math.max(0, s.values[i] ?? 0)
      const r = (Math.min(val, maxV) / maxV) * radius
      const a = angleFor(i)
      return { x: Math.cos(a) * r, y: Math.sin(a) * r, val }
    })
    return {
      key: s.name,
      name: s.name,
      color,
      points: pts,
      path: pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
    }
  })

  const legend: ChartLegendItem[] = polygons.map((p) => ({ key: p.key, label: p.name, color: p.color }))

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      legend={showLegend ? legend : undefined}
      activeLegendKey={hoverSeries}
      onHoverLegend={setHoverSeries}
    >
      <div ref={wrapRef} className="flex w-full items-center justify-center select-none">
        <svg width={svgW} height={height} className="block overflow-visible">
          <g transform={`translate(${cx},${cy})`}>
            {[0.25, 0.5, 0.75, 1].map((ring) => (
              <polygon
                key={ring}
                points={axes
                  .map((_, i) => {
                    const a = angleFor(i)
                    return `${(Math.cos(a) * radius * ring).toFixed(1)},${(Math.sin(a) * radius * ring).toFixed(1)}`
                  })
                  .join(" ")}
                fill="none"
                stroke="var(--cds-chart-grid)"
              />
            ))}

            {axes.map((label, i) => {
              const a = angleFor(i)
              const x = Math.cos(a) * radius
              const y = Math.sin(a) * radius
              const lx = Math.cos(a) * (radius + 14)
              const ly = Math.sin(a) * (radius + 14)
              return (
                <g key={i}>
                  <line x1={0} y1={0} x2={x} y2={y} stroke="var(--cds-chart-grid)" />
                  <text
                    x={lx}
                    y={ly}
                    textAnchor={Math.abs(lx) < 6 ? "middle" : lx > 0 ? "start" : "end"}
                    dy="0.32em"
                    fill="var(--cds-text-secondary)"
                    className="text-3xs"
                  >
                    {label}
                  </text>
                </g>
              )
            })}

            {polygons.map((p) => {
              const dimmed = hoverSeries !== null && hoverSeries !== p.key
              return (
                <g key={p.key} opacity={dimmed ? 0.2 : 1} className="transition-opacity duration-fast">
                  <motion.polygon
                    points={p.path}
                    fill={p.color}
                    fillOpacity={0.22}
                    stroke={p.color}
                    strokeWidth={2}
                    initial={false}
                    animate={{ points: p.path }}
                    transition={CHART_SPRING}
                  />
                  {p.points.map((pt, i) => (
                    <circle key={i} cx={pt.x} cy={pt.y} r={3} fill={p.color} stroke="var(--cds-surface-1)" strokeWidth={1.2} />
                  ))}
                </g>
              )
            })}
          </g>
        </svg>
      </div>
    </ChartFrame>
  )
}

export interface RadialItem {
  readonly label: string
  readonly value: number
  readonly max?: number
  readonly color?: string
}

export interface RadialChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly RadialItem[]
  readonly height?: number
  readonly unit?: string
  readonly showLegend?: boolean
}

export function RadialChart({
  title,
  subtitle,
  data,
  height = 220,
  unit,
  showLegend = true,
}: RadialChartProps) {
  return (
    <ConcentricRingsCore
      title={title}
      subtitle={subtitle}
      data={Array.isArray(data) ? data : []}
      height={height}
      unit={unit}
      showLegend={showLegend}
      maxSweep={Math.PI * 1.5}
    />
  )
}

export interface RingChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data?: readonly RadialItem[]
  /** Schema form: `rings` instead of `data`. */
  readonly rings?: readonly RadialItem[]
  /** Schema form: `size` instead of `height`. */
  readonly size?: number
  readonly centerLabel?: string
  readonly centerValue?: string
  readonly height?: number
}

export function RingChart({
  title,
  subtitle,
  data: dataProp,
  rings,
  size,
  centerLabel,
  centerValue,
  height: heightProp,
}: RingChartProps) {
  const data = Array.isArray(dataProp) ? dataProp : Array.isArray(rings) ? rings : []
  const height = heightProp ?? size ?? 220
  return (
    <ConcentricRingsCore
      title={title}
      subtitle={subtitle}
      data={data}
      centerLabel={centerLabel}
      centerValue={centerValue}
      height={height}
      showLegend
      maxSweep={Math.PI * 2}
    />
  )
}

function ConcentricRingsCore({
  title,
  subtitle,
  data,
  centerLabel,
  centerValue,
  height,
  unit,
  showLegend,
  maxSweep,
}: {
  readonly title?: string
  readonly subtitle?: string
  readonly data: readonly RadialItem[]
  readonly centerLabel?: string
  readonly centerValue?: string
  readonly height: number
  readonly unit?: string
  readonly showLegend: boolean
  readonly maxSweep: number
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef, 360)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const svgSize = Math.min(width, height)
  const outerR = Math.max(46, svgSize / 2 - 12)
  const count = Math.max(1, data.length)
  const strokeW = Math.min(12, Math.max(5, (outerR * 0.58) / count))
  const gap = 4

  const fallbackMax = useMemo(
    () => Math.max(100, ...data.map((d) => d.max ?? d.value)),
    [data],
  )

  const rings = data.map((item, idx) => {
    const r = Math.max(18, outerR - idx * (strokeW + gap))
    const denom = item.max ?? fallbackMax
    const pct = Math.max(0, Math.min(1, denom > 0 ? item.value / denom : 0))
    const color = resolveChartColor(item.color, idx)
    const trackArc =
      d3Arc()({
        innerRadius: r - strokeW / 2,
        outerRadius: r + strokeW / 2,
        startAngle: 0,
        endAngle: maxSweep,
      }) ?? ""
    const fillArc =
      d3Arc()
        .cornerRadius(strokeW / 2)({
          innerRadius: r - strokeW / 2,
          outerRadius: r + strokeW / 2,
          startAngle: 0,
          endAngle: Math.max(0.05, pct * maxSweep),
        }) ?? ""
    return { idx, item, color, pct, trackArc, fillArc }
  })

  const active = hoverIdx !== null ? rings[hoverIdx] : null
  const legend: ChartLegendItem[] = rings.map((r) => ({
    key: String(r.idx),
    label: `${r.item.label} · ${Math.round(r.pct * 100)}%`,
    color: r.color,
  }))

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      legend={showLegend ? legend : undefined}
      activeLegendKey={hoverIdx !== null ? String(hoverIdx) : null}
      onHoverLegend={(k) => setHoverIdx(k === null ? null : Number(k))}
    >
      <div ref={wrapRef} className="flex w-full items-center justify-center select-none">
        <svg width={svgSize} height={height} className="block overflow-visible">
          <g transform={`translate(${svgSize / 2},${height / 2})`}>
            {rings.map((ring) => {
              const dimmed = hoverIdx !== null && hoverIdx !== ring.idx
              return (
                <g
                  key={ring.idx}
                  onMouseEnter={() => setHoverIdx(ring.idx)}
                  onMouseLeave={() => setHoverIdx(null)}
                  opacity={dimmed ? 0.3 : 1}
                  className="cursor-pointer transition-opacity duration-fast"
                >
                  <path d={ring.trackArc} fill="var(--cds-fill-control)" />
                  <motion.path
                    d={ring.fillArc}
                    fill={ring.color}
                    initial={false}
                    animate={{ d: ring.fillArc }}
                    transition={CHART_SPRING}
                  />
                </g>
              )
            })}
            <g textAnchor="middle" className="pointer-events-none">
              <text y={-2} fill="var(--cds-text-primary)" className="text-heading font-semibold tabular-nums">
                {active
                  ? formatChartValue(active.item.value, unit)
                  : (centerValue ?? `${Math.round((rings[0]?.pct ?? 0) * 100)}%`)}
              </text>
              <text y={14} fill="var(--cds-text-secondary)" className="text-3xs">
                {active ? active.item.label : (centerLabel ?? rings[0]?.item.label ?? "")}
              </text>
            </g>
          </g>
        </svg>
      </div>
    </ChartFrame>
  )
}

export interface GaugeProps {
  readonly title?: string
  readonly value: number
  readonly min?: number
  readonly max?: number
  readonly unit?: string
  readonly label?: string
  readonly thresholds?: readonly { readonly value: number; readonly tone?: "good" | "warn" | "bad" }[]
  readonly height?: number
}

export function Gauge({
  title,
  value,
  min = 0,
  max = 100,
  unit = "%",
  label,
  thresholds,
  height = 175,
}: GaugeProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef, 320)

  const clamped = Math.max(min, Math.min(max, value))
  const ratio = max > min ? (clamped - min) / (max - min) : 0
  const startAngle = -Math.PI / 2
  const endAngle = Math.PI / 2
  const currentAngle = startAngle + ratio * Math.PI

  let fillColor = "var(--chart-1)"
  if (thresholds && thresholds.length > 0) {
    const sorted = [...thresholds].sort((a, b) => a.value - b.value)
    for (const th of sorted) {
      if (value >= th.value) {
        fillColor =
          th.tone === "bad"
            ? "var(--cds-chart-status-critical)"
            : th.tone === "warn"
              ? "var(--cds-chart-status-warning)"
              : "var(--cds-chart-status-good)"
      }
    }
  } else if (ratio >= 0.8) {
    fillColor = "var(--cds-chart-status-good)"
  }

  const outerR = Math.max(52, Math.min(width / 2 - 20, height - 38))
  const strokeW = 14
  const trackD =
    d3Arc()
      .cornerRadius(strokeW / 2)({
        innerRadius: outerR - strokeW,
        outerRadius: outerR,
        startAngle,
        endAngle,
      }) ?? ""
  const valueD =
    d3Arc()
      .cornerRadius(strokeW / 2)({
        innerRadius: outerR - strokeW,
        outerRadius: outerR,
        startAngle,
        endAngle: Math.max(startAngle + 0.04, currentAngle),
      }) ?? ""

  return (
    <ChartFrame title={title}>
      <div ref={wrapRef} className="flex w-full items-center justify-center select-none">
        <svg width={Math.min(width, outerR * 2 + 40)} height={height} className="block overflow-visible">
          <g transform={`translate(${Math.min(width, outerR * 2 + 40) / 2},${height - 24})`}>
            <path d={trackD} fill="var(--cds-fill-control)" />
            <motion.path
              d={valueD}
              fill={fillColor}
              initial={false}
              animate={{ d: valueD }}
              transition={CHART_SPRING}
            />
            <text y={-22} textAnchor="middle" fill="var(--cds-text-primary)" className="text-title font-semibold tabular-nums">
              {formatChartValue(value, unit)}
            </text>
            {label ? (
              <text y={-4} textAnchor="middle" fill="var(--cds-text-secondary)" className="text-caption">
                {label}
              </text>
            ) : null}
            <text x={-outerR + strokeW / 2} y={16} textAnchor="middle" fill="var(--cds-text-muted)" className="text-3xs tabular-nums">
              {formatChartValue(min)}
            </text>
            <text x={outerR - strokeW / 2} y={16} textAnchor="middle" fill="var(--cds-text-muted)" className="text-3xs tabular-nums">
              {formatChartValue(max)}
            </text>
          </g>
        </svg>
      </div>
    </ChartFrame>
  )
}

export interface SunburstNode {
  readonly name: string
  readonly value?: number
  readonly color?: string
  readonly children?: readonly SunburstNode[]
}

export interface SunburstChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data: SunburstNode
  readonly height?: number
  readonly unit?: string
}

export function SunburstChart({ title, subtitle, data, height = 250, unit }: SunburstChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef, 360)
  const [hovered, setHovered] = useState<HierarchyRectangularNode<SunburstNode> | null>(null)

  const svgSize = Math.min(width, height)
  const radius = Math.max(54, svgSize / 2 - 12)

  const { nodes, total } = useMemo(() => {
    const root = hierarchy<SunburstNode>(data).sum((d) => (d.children?.length ? 0 : Math.max(0, d.value ?? 0)))
    const laidOut = partition<SunburstNode>().size([2 * Math.PI, radius])(root)
    const topBranchColor = new Map<string, string>()
    laidOut.children?.forEach((c, idx) => {
      topBranchColor.set(c.data.name, resolveChartColor(c.data.color, idx))
    })
    const arcGen = d3Arc<HierarchyRectangularNode<SunburstNode>>()
      .startAngle((d) => d.x0)
      .endAngle((d) => d.x1)
      .padAngle((d) => Math.min((d.x1 - d.x0) / 2, 0.015))
      .innerRadius((d) => Math.max(18, d.y0))
      .outerRadius((d) => Math.max(20, d.y1 - 2))
      .cornerRadius(3)

    const items = laidOut
      .descendants()
      .filter((d) => d.depth > 0)
      .map((d) => {
        let ancestor = d
        while (ancestor.depth > 1 && ancestor.parent) ancestor = ancestor.parent
        const color = d.data.color
          ? resolveChartColor(d.data.color, 0)
          : (topBranchColor.get(ancestor.data.name) ?? "var(--chart-1)")
        return {
          node: d,
          color,
          d: arcGen(d) ?? "",
          path: d
            .ancestors()
            .reverse()
            .slice(1)
            .map((n) => n.data.name)
            .join(" / "),
        }
      })

    return { nodes: items, total: laidOut.value ?? 0 }
  }, [data, radius])

  const hoveredChain = useMemo(() => {
    if (!hovered) return null
    return new Set(hovered.ancestors())
  }, [hovered])

  return (
    <ChartFrame
      title={title}
      subtitle={
        hovered
          ? `${hovered
              .ancestors()
              .reverse()
              .slice(1)
              .map((n) => n.data.name)
              .join(" › ")} · ${formatChartValue(hovered.value ?? 0, unit)}`
          : subtitle
      }
    >
      <div ref={wrapRef} className="flex w-full items-center justify-center select-none">
        <svg width={svgSize} height={height} className="block overflow-visible">
          <g transform={`translate(${svgSize / 2},${height / 2})`}>
            {nodes.map((entry, idx) => {
              const inChain = !hoveredChain || hoveredChain.has(entry.node)
              return (
                <path
                  key={`${entry.path}-${idx}`}
                  d={entry.d}
                  fill={entry.color}
                  fillOpacity={inChain ? Math.max(0.45, 1 - (entry.node.depth - 1) * 0.18) : 0.2}
                  stroke="var(--cds-surface-1)"
                  strokeWidth={1}
                  onMouseEnter={() => setHovered(entry.node)}
                  onMouseLeave={() => setHovered(null)}
                  className="cursor-pointer transition-opacity duration-fast"
                />
              )
            })}
            <g textAnchor="middle" className="pointer-events-none">
              <text y={-2} fill="var(--cds-text-primary)" className="text-footnote font-semibold tabular-nums">
                {hovered
                  ? `${total > 0 ? (((hovered.value ?? 0) / total) * 100).toFixed(1) : "0"}%`
                  : formatChartValue(total, unit)}
              </text>
              <text y={12} fill="var(--cds-text-secondary)" className="text-3xs">
                {hovered ? hovered.data.name : data.name}
              </text>
            </g>
          </g>
        </svg>
      </div>
    </ChartFrame>
  )
}
