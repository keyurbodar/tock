import { format as d3Format } from "d3-format"
import { useEffect, useState, type ReactNode, type RefObject } from "react"
import { cn } from "~/lib/utils"

const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
  "var(--chart-7)",
  "var(--chart-8)",
] as const

export const CHART_SPRING = {
  type: "spring" as const,
  stiffness: 320,
  damping: 32,
  mass: 0.75,
}

const NAMED_COLORS: Record<string, string> = {
  accent: "var(--cds-fill-accent)",
  primary: "var(--chart-1)",
  blue: "var(--chart-1)",
  orange: "var(--chart-2)",
  aqua: "var(--chart-3)",
  teal: "var(--chart-3)",
  yellow: "var(--chart-4)",
  amber: "var(--chart-4)",
  magenta: "var(--chart-5)",
  pink: "var(--chart-5)",
  green: "var(--chart-6)",
  success: "var(--cds-chart-status-good)",
  good: "var(--cds-chart-status-good)",
  warning: "var(--cds-chart-status-warning)",
  warn: "var(--cds-chart-status-warning)",
  danger: "var(--cds-chart-status-critical)",
  bad: "var(--cds-chart-status-critical)",
  error: "var(--cds-chart-status-critical)",
  violet: "var(--chart-7)",
  purple: "var(--chart-7)",
  red: "var(--chart-8)",
  muted: "var(--cds-chart-muted)",
}

export function resolveChartColor(color: string | undefined, index: number): string {
  if (!color) return CHART_COLORS[index % CHART_COLORS.length]!
  const trimmed = color.trim()
  const lower = trimmed.toLowerCase()
  if (NAMED_COLORS[lower]) return NAMED_COLORS[lower]!
  if (/^chart-[1-8]$/.test(lower)) return `var(--${lower})`
  if (trimmed.startsWith("var(--")) return trimmed
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) return trimmed
  if (/^(?:rgb|hsl|oklch|oklab)\(/.test(trimmed)) return trimmed
  return CHART_COLORS[index % CHART_COLORS.length]!
}

const compactFmt = d3Format("~s")
const decimalFmt = d3Format(",.2~f")
const intFmt = d3Format(",.0f")

export function formatChartValue(value: number, unit?: string): string {
  if (!Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  let formatted: string
  if (abs >= 100_000) {
    formatted = compactFmt(value).replace("G", "B")
  } else if (Number.isInteger(value)) {
    formatted = intFmt(value)
  } else {
    formatted = decimalFmt(value)
  }
  if (!unit) return formatted
  if (unit === "$" || unit === "€" || unit === "£") return `${unit}${formatted}`
  if (unit === "%") return `${formatted}%`
  return `${formatted} ${unit}`
}

export function toFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string") {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

export function useChartWidth(ref: RefObject<HTMLDivElement | null>, fallback = 480): number {
  const [width, setWidth] = useState(fallback)

  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- a ResizeObserver keeps the chart width in step with its container
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const update = (next: number) => {
      const rounded = Math.max(180, Math.round(next))
      setWidth((prev) => (Math.abs(prev - rounded) > 1 ? rounded : prev))
    }
    update(node.getBoundingClientRect().width || fallback)
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) update(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref, fallback])

  return width
}

export interface ChartLegendItem {
  readonly key: string
  readonly label: string
  readonly color: string
}

export function ChartFrame({
  title,
  subtitle,
  legend,
  activeLegendKey,
  onHoverLegend,
  headerRight,
  className,
  children,
}: {
  readonly title?: string
  readonly subtitle?: string
  readonly legend?: readonly ChartLegendItem[]
  readonly activeLegendKey?: string | null
  readonly onHoverLegend?: (key: string | null) => void
  readonly headerRight?: ReactNode
  readonly className?: string
  readonly children: ReactNode
}) {
  const hasHeader = Boolean(title || subtitle || headerRight || (legend && legend.length > 0))
  return (
    <div
      data-visual-chart=""
      className={cn(
        "flex min-w-0 flex-col gap-2.5 rounded-xl border border-hairline bg-surface-1/60 p-3.5",
        className,
      )}
    >
      {hasHeader ? (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title ? <div className="text-footnote font-semibold text-primary">{title}</div> : null}
            {subtitle ? <div className="text-caption text-secondary">{subtitle}</div> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {headerRight}
            {legend && legend.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {legend.map((item) => {
                  const dimmed = activeLegendKey !== null && activeLegendKey !== undefined && activeLegendKey !== item.key
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onMouseEnter={() => onHoverLegend?.(item.key)}
                      onMouseLeave={() => onHoverLegend?.(null)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-panel/70 px-2 py-0.5 text-2xs font-medium text-secondary transition-opacity duration-fast",
                        dimmed && "opacity-40",
                      )}
                    >
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate max-w-[9rem]">{item.label}</span>
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="relative min-w-0">{children}</div>
    </div>
  )
}

export interface ChartTooltipRow {
  readonly label: string
  readonly value: string
  readonly color?: string
}

export function ChartTooltip({
  x,
  y,
  containerWidth,
  title,
  rows,
}: {
  readonly x: number
  readonly y: number
  readonly containerWidth: number
  readonly title?: string
  readonly rows: readonly ChartTooltipRow[]
}) {
  const flipLeft = x > containerWidth * 0.62
  const left = flipLeft ? Math.max(8, x - 168) : Math.min(containerWidth - 168, x + 12)
  const top = Math.max(4, y - 10)

  return (
    <div
      style={{ transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)` }}
      className="pointer-events-none absolute top-0 left-0 z-20 min-w-[9.5rem] max-w-[14rem] rounded-lg border border-line bg-surface-popover/95 px-2.5 py-2 shadow-panel-sm backdrop-blur-md"
    >
      {title ? <div className="mb-1 text-2xs font-medium text-secondary">{title}</div> : null}
      <div className="flex flex-col gap-1">
        {rows.map((row, idx) => (
          <div key={idx} className="flex items-center justify-between gap-3 text-caption">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-secondary">
              {row.color ? (
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: row.color }}
                />
              ) : null}
              <span className="truncate">{row.label}</span>
            </span>
            <span className="shrink-0 font-medium tabular-nums text-primary">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
