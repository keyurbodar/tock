import { max, min } from "d3-array"
import { scaleLinear, scaleTime } from "d3-scale"
import { sankey as d3Sankey, sankeyLinkHorizontal, type SankeyLink, type SankeyNode } from "d3-sankey"
import { area as d3Area, curveMonotoneX, line as d3Line } from "d3-shape"
import { timeDay } from "d3-time"
import { timeFormat } from "d3-time-format"
import { motion } from "motion/react"
import { useId, useMemo, useRef, useState } from "react"
import {
  CHART_SPRING,
  ChartFrame,
  ChartTooltip,
  formatChartValue,
  resolveChartColor,
  useChartWidth,
} from "./chart-utils"
import { NO_ITEMS } from "~/lib/no-items"

export interface FunnelChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly data?: readonly { readonly label: string; readonly value: number; readonly color?: string; readonly note?: string }[]
  /** Schema form: `stages` instead of `data`. */
  readonly stages?: readonly { readonly label: string; readonly value: number; readonly color?: string; readonly note?: string }[]
  readonly height?: number
  readonly unit?: string
  readonly showConversion?: boolean
}

export function FunnelChart({
  title,
  subtitle,
  data: dataProp,
  stages,
  unit,
  showConversion = true,
}: FunnelChartProps) {
  const data = Array.isArray(dataProp) ? dataProp : Array.isArray(stages) ? stages : NO_ITEMS
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const topVal = Math.max(1, data[0]?.value ?? 1)

  return (
    <ChartFrame title={title} subtitle={subtitle}>
      <div className="flex flex-col gap-2">
        {data.map((stage, idx) => {
          const pctOfTop = Math.max(6, Math.min(100, (stage.value / topVal) * 100))
          const prevVal = idx > 0 ? data[idx - 1]!.value : stage.value
          const stepRate = prevVal > 0 ? (stage.value / prevVal) * 100 : 100
          const color = resolveChartColor(stage.color, idx)
          const dimmed = hoverIdx !== null && hoverIdx !== idx

          return (
            <div
              key={`${stage.label}-${idx}`}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="flex flex-col gap-1 transition-opacity duration-fast"
              style={{ opacity: dimmed ? 0.5 : 1 }}
            >
              <div className="flex items-center justify-between gap-2 text-caption">
                <span className="font-medium text-primary">{stage.label}</span>
                <div className="flex items-center gap-2 tabular-nums">
                  <span className="font-semibold text-primary">{formatChartValue(stage.value, unit)}</span>
                  {showConversion && idx > 0 ? (
                    <span className="rounded-full bg-fill-control px-1.5 py-0.5 text-3xs text-secondary">
                      {stepRate.toFixed(0)}%
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex h-6 w-full items-center justify-center rounded-md bg-fill-control/60 px-0.5">
                <motion.div
                  className="h-5 rounded-md"
                  style={{ backgroundColor: color }}
                  initial={false}
                  animate={{ width: `${pctOfTop}%` }}
                  transition={CHART_SPRING}
                />
              </div>
            </div>
          )
        })}
      </div>
    </ChartFrame>
  )
}

export interface HeatmapChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly xLabels?: readonly string[]
  readonly yLabels?: readonly string[]
  readonly cells?: readonly { readonly x: number | string; readonly y: number | string; readonly value: number }[]
  /** Schema form: `cols`/`rows` labels and indexed `values`. */
  readonly cols?: readonly string[]
  readonly rows?: readonly string[]
  readonly values?: readonly { readonly row: number; readonly col: number; readonly value: number }[]
  readonly height?: number
  readonly unit?: string
  readonly showValues?: boolean
}

export function HeatmapChart({
  title,
  subtitle,
  xLabels: xLabelsProp,
  yLabels: yLabelsProp,
  cells: cellsProp,
  cols,
  rows,
  values,
  height = 220,
  unit,
  showValues = false,
}: HeatmapChartProps) {
  const xLabels: readonly string[] = Array.isArray(xLabelsProp) ? xLabelsProp : Array.isArray(cols) ? cols : NO_ITEMS
  const yLabels: readonly string[] = Array.isArray(yLabelsProp) ? yLabelsProp : Array.isArray(rows) ? rows : NO_ITEMS
  const cells: readonly { readonly x: number | string; readonly y: number | string; readonly value: number }[] = useMemo(
    () =>
      Array.isArray(cellsProp)
        ? cellsProp
        : Array.isArray(values)
          ? values.map((v) => ({ x: v.col, y: v.row, value: v.value }))
          : NO_ITEMS,
    [cellsProp, values],
  )
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const [hoverCell, setHoverCell] = useState<{ x: string; y: string; value: number; cx: number; cy: number } | null>(
    null,
  )

  const cellMap = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of cells) {
      const xi = typeof c.x === "number" ? c.x : xLabels.indexOf(c.x)
      const yi = typeof c.y === "number" ? c.y : yLabels.indexOf(c.y)
      if (xi >= 0 && yi >= 0) m.set(`${xi}:${yi}`, c.value)
    }
    return m
  }, [cells, xLabels, yLabels])

  const minVal = min(cells, (c) => c.value) ?? 0
  const maxVal = max(cells, (c) => c.value) ?? 1

  const padLeft = Math.min(96, Math.max(46, (max(yLabels, (l) => l.length) ?? 5) * 6.5))
  const padTop = 8
  const padBottom = 26
  const innerW = Math.max(80, width - padLeft - 12)
  const innerH = Math.max(70, height - padTop - padBottom)
  const cellW = innerW / Math.max(1, xLabels.length)
  const cellH = innerH / Math.max(1, yLabels.length)

  return (
    <ChartFrame title={title} subtitle={subtitle}>
      <div ref={wrapRef} className="relative w-full select-none">
        <svg width={width} height={height} className="block overflow-visible">
          <g transform={`translate(${padLeft},${padTop})`}>
            {yLabels.map((yl, yi) => (
              <g key={yi}>
                <text
                  x={-8}
                  y={yi * cellH + cellH / 2}
                  dy="0.32em"
                  textAnchor="end"
                  fill="var(--cds-text-secondary)"
                  className="text-3xs"
                >
                  {yl}
                </text>
                {xLabels.map((xl, xi) => {
                  const val = cellMap.get(`${xi}:${yi}`) ?? 0
                  const norm = maxVal > minVal ? (val - minVal) / (maxVal - minVal) : 0.5
                  const pct = Math.round(10 + norm * 82)
                  const fill = `color-mix(in oklab, var(--chart-1) ${pct}%, var(--cds-surface-panel))`
                  return (
                    <g
                      key={`${xi}:${yi}`}
                      onMouseEnter={() =>
                        setHoverCell({
                          x: xl,
                          y: yl,
                          value: val,
                          cx: padLeft + xi * cellW + cellW / 2,
                          cy: padTop + yi * cellH,
                        })
                      }
                      onMouseLeave={() => setHoverCell(null)}
                    >
                      <rect
                        x={xi * cellW + 1.5}
                        y={yi * cellH + 1.5}
                        width={Math.max(4, cellW - 3)}
                        height={Math.max(4, cellH - 3)}
                        rx={4}
                        fill={fill}
                        stroke={hoverCell?.x === xl && hoverCell?.y === yl ? "var(--cds-text-primary)" : "transparent"}
                        strokeWidth={1.5}
                        className="cursor-pointer"
                      />
                      {showValues && cellW >= 26 && cellH >= 18 ? (
                        <text
                          x={xi * cellW + cellW / 2}
                          y={yi * cellH + cellH / 2}
                          dy="0.32em"
                          textAnchor="middle"
                          fill="var(--cds-text-primary)"
                          className="pointer-events-none text-3xs tabular-nums"
                        >
                          {formatChartValue(val)}
                        </text>
                      ) : null}
                    </g>
                  )
                })}
              </g>
            ))}

            {xLabels.map((xl, xi) => (
              <text
                key={xi}
                x={xi * cellW + cellW / 2}
                y={innerH + 16}
                textAnchor="middle"
                fill="var(--cds-text-secondary)"
                className="text-3xs"
              >
                {xl}
              </text>
            ))}
          </g>
        </svg>

        {hoverCell ? (
          <ChartTooltip
            x={hoverCell.cx}
            y={hoverCell.cy}
            containerWidth={width}
            title={`${hoverCell.y} · ${hoverCell.x}`}
            rows={[{ label: "Value", value: formatChartValue(hoverCell.value, unit), color: "var(--chart-1)" }]}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

interface SankeyNodeExtra {
  readonly id: string
  readonly label: string
  readonly color?: string
}

export interface SankeyChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly nodes: readonly SankeyNodeExtra[]
  readonly links: readonly { readonly source: string; readonly target: string; readonly value: number }[]
  readonly height?: number
  readonly unit?: string
}

export function SankeyChart({ title, subtitle, nodes: nodesProp, links: linksProp, height = 250, unit }: SankeyChartProps) {
  const nodes = Array.isArray(nodesProp) ? nodesProp : NO_ITEMS
  const links = Array.isArray(linksProp) ? linksProp : NO_ITEMS
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null)
  const [hoverLinkIdx, setHoverLinkIdx] = useState<number | null>(null)

  const layout = useMemo(() => {
    const idToIdx = new Map(nodes.map((n, i) => [n.id, i]))
    const validLinks = links
      .filter((l) => idToIdx.has(l.source) && idToIdx.has(l.target) && l.source !== l.target)
      .map((l) => ({
        source: idToIdx.get(l.source)!,
        target: idToIdx.get(l.target)!,
        value: Math.max(0.01, l.value),
      }))
    if (validLinks.length === 0) return null

    try {
      const gen = d3Sankey<SankeyNodeExtra, { value: number }>()
        .nodeWidth(12)
        .nodePadding(14)
        .extent([
          [8, 8],
          [Math.max(140, width - 8), Math.max(80, height - 8)],
        ])
      return gen({
        nodes: nodes.map((n) => ({ ...n })),
        links: validLinks,
      })
    } catch {
      return null
    }
  }, [nodes, links, width, height])

  const linkPath = useMemo(() => sankeyLinkHorizontal(), [])
  const hoveredLink = hoverLinkIdx !== null && layout ? layout.links[hoverLinkIdx] : null

  return (
    <ChartFrame title={title} subtitle={subtitle}>
      <div ref={wrapRef} className="relative w-full select-none">
        {layout ? (
          <svg width={width} height={height} className="block overflow-visible">
            {layout.links.map((link, idx) => {
              const src = link.source as SankeyNode<SankeyNodeExtra, { value: number }>
              const tgt = link.target as SankeyNode<SankeyNodeExtra, { value: number }>
              const srcColor = resolveChartColor(src.color, src.index ?? 0)
              const active =
                hoverLinkIdx === idx ||
                (hoverNodeId !== null && (src.id === hoverNodeId || tgt.id === hoverNodeId))
              const dimmed = (hoverNodeId !== null || hoverLinkIdx !== null) && !active
              return (
                <path
                  key={idx}
                  d={linkPath(link as SankeyLink<SankeyNodeExtra, { value: number }>) ?? ""}
                  fill="none"
                  stroke={srcColor}
                  strokeWidth={Math.max(1.5, link.width ?? 2)}
                  strokeOpacity={dimmed ? 0.1 : active ? 0.65 : 0.34}
                  onMouseEnter={() => setHoverLinkIdx(idx)}
                  onMouseLeave={() => setHoverLinkIdx(null)}
                  className="cursor-pointer transition-opacity duration-fast"
                />
              )
            })}

            {layout.nodes.map((node, idx) => {
              const x0 = node.x0 ?? 0
              const x1 = node.x1 ?? 0
              const y0 = node.y0 ?? 0
              const y1 = node.y1 ?? 0
              const color = resolveChartColor(node.color, idx)
              const isLeft = x0 < width / 2
              return (
                <g
                  key={node.id}
                  onMouseEnter={() => setHoverNodeId(node.id)}
                  onMouseLeave={() => setHoverNodeId(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x0}
                    y={y0}
                    width={Math.max(6, x1 - x0)}
                    height={Math.max(4, y1 - y0)}
                    rx={3}
                    fill={color}
                  />
                  <text
                    x={isLeft ? x1 + 6 : x0 - 6}
                    y={(y0 + y1) / 2}
                    dy="0.32em"
                    textAnchor={isLeft ? "start" : "end"}
                    fill="var(--cds-text-primary)"
                    className="text-3xs font-medium"
                  >
                    {node.label}
                  </text>
                </g>
              )
            })}
          </svg>
        ) : (
          <div className="py-6 text-center text-caption text-secondary">No valid flow links to display</div>
        )}

        {hoveredLink ? (
          <ChartTooltip
            x={width / 2}
            y={12}
            containerWidth={width}
            title={`${(hoveredLink.source as SankeyNodeExtra).label} → ${(hoveredLink.target as SankeyNodeExtra).label}`}
            rows={[{ label: "Flow", value: formatChartValue(hoveredLink.value, unit) }]}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

export interface GanttTask {
  readonly id?: string
  readonly label: string
  readonly start: number | string
  readonly end: number | string
  readonly progress?: number
  readonly group?: string
  readonly color?: string
  readonly status?: "pending" | "running" | "completed" | "delayed"
  /** Schema form: `tone` instead of `status`. */
  readonly tone?: string
}

export interface GanttChartProps {
  readonly title?: string
  readonly subtitle?: string
  readonly tasks: readonly GanttTask[]
  readonly height?: number
}

function parseTimeOrNum(v: number | string): { readonly num: number; readonly isDate: boolean } {
  if (typeof v === "number" && Number.isFinite(v)) return { num: v, isDate: false }
  const parsed = Date.parse(String(v))
  if (Number.isFinite(parsed)) return { num: parsed, isDate: true }
  const asNum = Number(v)
  return { num: Number.isFinite(asNum) ? asNum : 0, isDate: false }
}

function ganttStatusFromTone(tone: string | undefined): GanttTask["status"] | undefined {
  switch (tone) {
    case "good":
    case "success":
      return "completed"
    case "bad":
    case "danger":
    case "error":
      return "delayed"
    case "accent":
    case "info":
      return "running"
    case "warn":
    case "warning":
      return "delayed"
    default:
      return undefined
  }
}

function ganttStatusColor(status: GanttTask["status"], color: string | undefined, idx: number): string {
  if (color) return resolveChartColor(color, idx)
  if (status === "completed") return "var(--cds-chart-status-good)"
  if (status === "delayed") return "var(--cds-chart-status-critical)"
  if (status === "running") return "var(--chart-1)"
  return resolveChartColor(undefined, idx)
}

export function GanttChart({ title, subtitle, tasks: tasksProp, height }: GanttChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const width = useChartWidth(wrapRef)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const tasks = Array.isArray(tasksProp) ? tasksProp : NO_ITEMS

  const parsed = useMemo(
    () =>
      tasks.map((t, i) => {
        const s = parseTimeOrNum(t.start)
        const e = parseTimeOrNum(t.end)
        return {
          ...t,
          startNum: s.num,
          endNum: Math.max(s.num + 1, e.num),
          isDate: s.isDate || e.isDate,
          colorResolved: ganttStatusColor(t.status ?? ganttStatusFromTone(t.tone), t.color, i),
        }
      }),
    [tasks],
  )

  const rowH = 30
  const padLeft = Math.min(140, Math.max(84, (max(parsed, (t) => t.label.length) ?? 10) * 6.2))
  const padTop = 10
  const padBottom = 26
  const totalH = height ?? Math.max(140, parsed.length * rowH + padTop + padBottom)
  const innerW = Math.max(80, width - padLeft - 14)

  const minT = min(parsed, (t) => t.startNum) ?? 0
  const maxT = max(parsed, (t) => t.endNum) ?? 100
  const isDateAxis = parsed.some((t) => t.isDate)
  const dateFmt = useMemo(() => timeFormat("%b %d"), [])

  const xScale = useMemo(() => {
    const hi = maxT === minT ? minT + (isDateAxis ? 86_400_000 : 10) : maxT
    if (isDateAxis) {
      const ts = scaleTime().domain([new Date(minT), new Date(hi)]).range([0, innerW])
      return {
        pos: (v: number) => ts(new Date(v)),
        ticks: () => ts.ticks(Math.min(5, Math.max(2, timeDay.count(new Date(minT), new Date(hi))))).map((d) => d.getTime()),
      }
    }
    const ls = scaleLinear().domain([minT, hi]).range([0, innerW])
    return {
      pos: (v: number) => ls(v),
      ticks: () => ls.ticks(4),
    }
  }, [minT, maxT, isDateAxis, innerW])

  const formatTick = (v: number) => (isDateAxis ? dateFmt(new Date(v)) : formatChartValue(v))

  const hovered = hoverIdx !== null ? parsed[hoverIdx] : null

  return (
    <ChartFrame title={title} subtitle={subtitle}>
      <div ref={wrapRef} className="relative w-full select-none">
        <svg width={width} height={totalH} className="block overflow-visible">
          <g transform={`translate(${padLeft},${padTop})`}>
            {xScale.ticks().map((t) => (
              <g key={t} transform={`translate(${xScale.pos(t)},0)`}>
                <line y1={0} y2={parsed.length * rowH} stroke="var(--cds-chart-grid)" strokeDasharray="2 3" />
                <text
                  y={parsed.length * rowH + 16}
                  textAnchor="middle"
                  fill="var(--cds-text-secondary)"
                  className="text-3xs tabular-nums"
                >
                  {formatTick(t)}
                </text>
              </g>
            ))}

            {parsed.map((task, idx) => {
              const x = xScale.pos(task.startNum)
              const w = Math.max(8, xScale.pos(task.endNum) - x)
              const y = idx * rowH + 5
              const h = 18
              const progressPct = Math.max(0, Math.min(100, task.progress ?? (task.status === "completed" ? 100 : 0)))
              return (
                <g
                  key={task.id ?? `${task.label}-${idx}`}
                  onMouseEnter={() => setHoverIdx(idx)}
                  onMouseLeave={() => setHoverIdx(null)}
                  className="cursor-pointer"
                >
                  <text
                    x={-10}
                    y={y + h / 2}
                    dy="0.32em"
                    textAnchor="end"
                    fill="var(--cds-text-primary)"
                    className="text-3xs"
                  >
                    {task.label.length > 20 ? `${task.label.slice(0, 19)}…` : task.label}
                  </text>
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    rx={5}
                    fill={task.colorResolved}
                    fillOpacity={0.25}
                    stroke={task.colorResolved}
                    strokeOpacity={0.5}
                  />
                  {progressPct > 0 ? (
                    <motion.rect
                      x={x}
                      y={y}
                      height={h}
                      rx={5}
                      fill={task.colorResolved}
                      initial={false}
                      animate={{ width: (w * progressPct) / 100 }}
                      transition={CHART_SPRING}
                    />
                  ) : null}
                </g>
              )
            })}
          </g>
        </svg>

        {hovered && hoverIdx !== null ? (
          <ChartTooltip
            x={padLeft + xScale.pos(hovered.startNum)}
            y={padTop + hoverIdx * rowH}
            containerWidth={width}
            title={hovered.label}
            rows={[
              { label: "Window", value: `${formatTick(hovered.startNum)} → ${formatTick(hovered.endNum)}` },
              ...(hovered.progress !== undefined ? [{ label: "Progress", value: `${hovered.progress}%` }] : []),
              ...(hovered.status ? [{ label: "Status", value: hovered.status }] : []),
            ]}
          />
        ) : null}
      </div>
    </ChartFrame>
  )
}

export interface SparklineProps {
  readonly data?: readonly number[]
  /** Schema form: `values` instead of `data`. */
  readonly values?: readonly number[]
  /** Schema form: `tone` used as the series color. */
  readonly tone?: string
  readonly color?: string
  readonly height?: number
  readonly width?: number
  readonly showArea?: boolean
  readonly showEndDot?: boolean
}

export function Sparkline({
  data: dataProp,
  values,
  tone,
  color: colorProp,
  height = 28,
  width = 110,
  showArea = true,
  showEndDot = true,
}: SparklineProps) {
  const data = Array.isArray(dataProp) ? dataProp : Array.isArray(values) ? values : NO_ITEMS
  const color = colorProp ?? tone
  const uid = useId().replace(/:/g, "")
  const strokeColor = resolveChartColor(color, 0)
  const pad = 3
  const lo = min(data) ?? 0
  const hi = max(data) ?? 1

  const xScale = scaleLinear()
    .domain([0, Math.max(1, data.length - 1)])
    .range([pad, width - pad])
  const yScale = scaleLinear()
    .domain([lo, hi === lo ? lo + 1 : hi])
    .range([height - pad, pad])

  const lineD =
    d3Line<number>()
      .x((_, i) => xScale(i))
      .y((v) => yScale(v))
      .curve(curveMonotoneX)(data as number[]) ?? ""
  const areaD =
    d3Area<number>()
      .x((_, i) => xScale(i))
      .y0(height - pad)
      .y1((v) => yScale(v))
      .curve(curveMonotoneX)(data as number[]) ?? ""

  const lastVal = data[data.length - 1] ?? 0
  const lastX = xScale(Math.max(0, data.length - 1))
  const lastY = yScale(lastVal)

  return (
    <svg width={width} height={height} className="inline-block shrink-0 overflow-visible" aria-hidden="true">
      {showArea ? (
        <defs>
          <linearGradient id={`spark-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity={0.28} />
            <stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
          </linearGradient>
        </defs>
      ) : null}
      {showArea ? <path d={areaD} fill={`url(#spark-${uid})`} /> : null}
      <motion.path
        d={lineD}
        fill="none"
        stroke={strokeColor}
        strokeWidth={1.75}
        strokeLinecap="round"
        initial={false}
        animate={{ d: lineD }}
        transition={CHART_SPRING}
      />
      {showEndDot ? (
        <circle cx={lastX} cy={lastY} r={2.6} fill={strokeColor} stroke="var(--cds-surface-1)" strokeWidth={1} />
      ) : null}
    </svg>
  )
}
