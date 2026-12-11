import { Alert02Icon, ArrowUpDownIcon, CancelCircleIcon, CheckmarkCircle02Icon, Copy01Icon, InformationCircleIcon, LinkSquare02Icon, Search01Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import { useEffect, useMemo, useRef, useState } from "react"
import { safeHref } from "~/lib/safe-href"
import { cn } from "~/lib/utils"
import { LazySparkline } from "../charts/lazy"
import { normalizeVisualTone, toneBadgeClasses, toneDotColor, type VisualTone } from "./layout"

function copyToClipboard(text: string): void {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text)
  }
}

export interface DataTableColumn {
  readonly key: string
  readonly label: string
  readonly align?: "left" | "center" | "right"
  readonly format?: "text" | "number" | "currency" | "percent" | "badge" | "sparkline"
  readonly sortable?: boolean
}

export function VisualDataTable({
  title,
  columns: columnsProp,
  rows: rowsProp,
  searchable = false,
  copyCsv = true,
  maxRows,
  pageSize,
  sortable: sortableDefault = true,
  compact = false,
}: {
  readonly title?: string
  readonly columns: readonly DataTableColumn[]
  readonly rows: readonly Record<string, unknown>[]
  readonly searchable?: boolean
  readonly copyCsv?: boolean
  readonly maxRows?: number
  /** Schema-conformant alias for maxRows. */
  readonly pageSize?: number
  readonly sortable?: boolean
  readonly compact?: boolean
}) {
  const columns = Array.isArray(columnsProp) ? columnsProp : []
  const rows = Array.isArray(rowsProp) ? rowsProp : []
  const effectiveMaxRows = maxRows ?? pageSize
  const [query, setQuery] = useState("")
  const [sortCol, setSortCol] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc")
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(copyTimerRef.current), [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = q
      ? rows.filter((row) =>
          columns.some((col) => String(row[col.key] ?? "").toLowerCase().includes(q)),
        )
      : [...rows]

    if (sortCol) {
      base.sort((a, b) => {
        const av = a[sortCol]
        const bv = b[sortCol]
        if (typeof av === "number" && typeof bv === "number") {
          return sortDir === "asc" ? av - bv : bv - av
        }
        return sortDir === "asc"
          ? String(av ?? "").localeCompare(String(bv ?? ""))
          : String(bv ?? "").localeCompare(String(av ?? ""))
      })
    }
    return effectiveMaxRows ? base.slice(0, effectiveMaxRows) : base
  }, [rows, columns, query, sortCol, sortDir, effectiveMaxRows])

  const handleSort = (key: string) => {
    if (sortCol === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"))
    } else {
      setSortCol(key)
      setSortDir("asc")
    }
  }

  const handleCopyCsv = () => {
    const esc = (v: unknown) => {
      const s = Array.isArray(v) ? v.join(";") : String(v ?? "")
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const header = columns.map((c) => esc(c.label)).join(",")
    const body = filtered.map((r) => columns.map((c) => esc(r[c.key])).join(",")).join("\n")
    copyToClipboard(`${header}\n${body}`)
    setCopied(true)
    window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {title || searchable || copyCsv ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title ? <div className="text-footnote font-semibold text-primary">{title}</div> : <span />}
          <div className="flex items-center gap-2">
            {searchable ? (
              <label className="relative flex items-center">
                <AppIcon icon={Search01Icon} className="pointer-events-none absolute left-2.5 size-3.5 text-muted" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter rows…"
                  className="h-7 rounded-md border border-line bg-fill-field pl-7 pr-2.5 text-caption text-primary placeholder:text-muted focus:outline-none focus-visible:shadow-focus"
                />
              </label>
            ) : null}
            {copyCsv ? (
              <button
                type="button"
                onClick={handleCopyCsv}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-hairline bg-surface-1 px-2 text-3xs font-medium text-secondary transition-colors duration-fast hover:layers-1-fill-ghost-hover hover:text-primary"
              >
                {copied ? <AppIcon icon={Tick02Icon} className="size-3 text-success" /> : <AppIcon icon={Copy01Icon} className="size-3" />}
                <span>{copied ? "Copied CSV" : "Copy CSV"}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-hairline bg-surface-1/50">
        <table className="w-full border-collapse text-left text-footnote">
          <thead>
            <tr className="border-b border-hairline bg-surface-1/80">
              {columns.map((col) => {
                const sortable =
                  sortableDefault && col.sortable !== false && col.format !== "sparkline"
                return (
                  <th
                    key={col.key}
                    className={cn(
                      "text-caption font-medium text-secondary",
                      compact ? "px-2.5 py-1.5" : "px-3 py-2",
                      col.align === "right" && "text-right",
                      col.align === "center" && "text-center",
                    )}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => handleSort(col.key)}
                        className="inline-flex cursor-pointer items-center gap-1 hover:text-primary"
                      >
                        <span>{col.label}</span>
                        <AppIcon icon={ArrowUpDownIcon}
                          className={cn(
                            "size-3",
                            sortCol === col.key ? "text-accent" : "text-muted opacity-60",
                          )}
                        />
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-3 py-4 text-center text-caption text-muted">
                  No matching rows
                </td>
              </tr>
            ) : (
              filtered.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-hairline last:border-b-0 hover:bg-fill-ghost-hover/40">
                  {columns.map((col) => {
                    const val = row[col.key]
                    return (
                      <td
                        key={col.key}
                        className={cn(
                          "text-primary",
                          compact ? "px-2.5 py-1.5" : "px-3 py-2",
                          (col.align === "right" || col.format === "number" || col.format === "currency" || col.format === "percent") &&
                            "text-right tabular-nums",
                          col.align === "center" && "text-center",
                        )}
                      >
                        {renderTableCell(val, col.format)}
                      </td>
                    )
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function renderTableCell(val: unknown, format: DataTableColumn["format"]) {
  if (val === null || val === undefined) return <span className="text-muted">—</span>
  if (format === "sparkline" && Array.isArray(val)) {
    const nums = val.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    return nums.length >= 2 ? <LazySparkline data={nums} width={72} height={20} showArea showEndDot={false} /> : "—"
  }
  if (format === "badge") {
    const text = String(val)
    const lower = text.toLowerCase()
    const tone: VisualTone =
      /ok|pass|done|active|live|healthy|success|up/.test(lower)
        ? "success"
        : /warn|pending|slow|waiting|degraded/.test(lower)
          ? "warning"
          : /fail|err|down|critical|bad/.test(lower)
            ? "danger"
            : "neutral"
    return (
      <span className={cn("inline-flex items-center rounded-full border px-2 py-0.25 text-3xs font-medium", toneBadgeClasses(tone))}>
        {text}
      </span>
    )
  }
  if (typeof val === "number") {
    if (format === "currency") return `$${val.toLocaleString()}`
    if (format === "percent") return `${val.toLocaleString()}%`
    return val.toLocaleString()
  }
  return String(val)
}

export interface ComparisonRow {
  readonly label: string
  /** Schema form: per-column values aligned with `columns`. */
  readonly values?: readonly (string | number | boolean)[]
  /** Schema form: index into values/columns to highlight. */
  readonly highlight?: number
  /** Legacy two-column form. */
  readonly left?: string | number
  readonly right?: string | number
  readonly winner?: "left" | "right" | "tie"
  readonly delta?: string
}

export function VisualComparisonCard(props: {
  readonly title?: string
  readonly subtitle?: string
  /** Schema form: column headers (2–5). */
  readonly columns?: readonly string[]
  readonly leftLabel?: string
  readonly rightLabel?: string
  readonly rows: readonly ComparisonRow[]
}) {
  const { title, subtitle } = props
  const columns = Array.isArray(props.columns)
    ? props.columns
    : [props.leftLabel ?? "", props.rightLabel ?? ""]
  const rows = Array.isArray(props.rows) ? props.rows : []
  const gridCols =
    columns.length === 2
      ? "grid-cols-[1.2fr_1fr_1fr]"
      : columns.length <= 1
        ? "grid-cols-[1.2fr_1fr]"
        : `grid-cols-[1.2fr_repeat(${columns.length},1fr)]`
  const gridStyle =
    columns.length > 2 ? { gridTemplateColumns: `1.2fr repeat(${columns.length}, minmax(0, 1fr))` } : undefined

  const rowValues = (row: ComparisonRow): readonly (string | number | boolean)[] =>
    Array.isArray(row.values)
      ? row.values
      : [row.left ?? "", row.right ?? ""]
  const highlightedIdx = (row: ComparisonRow): number => {
    if (typeof row.highlight === "number") return row.highlight
    if (row.winner === "left") return 0
    if (row.winner === "right") return 1
    return -1
  }

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-hairline bg-surface-1/60">
      {title || subtitle ? (
        <div className="border-b border-hairline px-3.5 py-2.5">
          {title ? <div className="text-footnote font-semibold text-primary">{title}</div> : null}
          {subtitle ? <div className="text-caption text-secondary">{subtitle}</div> : null}
        </div>
      ) : null}
      <div
        className={cn(
          "grid border-b border-hairline bg-surface-1/90 px-3.5 py-2 text-3xs font-semibold tracking-wide text-muted uppercase",
          columns.length <= 2 && gridCols,
        )}
        style={gridStyle}
      >
        <span>Metric</span>
        {columns.map((col, idx) => (
          <span key={idx} className="text-right">
            {col}
          </span>
        ))}
      </div>
      <div className="divide-y divide-hairline">
        {rows.map((row, idx) => (
          <div
            key={idx}
            className={cn(
              "grid items-center gap-2 px-3.5 py-2 text-footnote",
              columns.length <= 2 && gridCols,
            )}
            style={gridStyle}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="truncate text-secondary">{row.label}</span>
              {row.delta ? (
                <span className="shrink-0 rounded-full bg-fill-control px-1.5 py-0.25 text-3xs tabular-nums text-muted">
                  {row.delta}
                </span>
              ) : null}
            </div>
            {rowValues(row).map((value, vIdx) => (
              <span
                key={vIdx}
                className={cn(
                  "text-right font-medium tabular-nums",
                  highlightedIdx(row) === vIdx ? "text-success" : "text-primary",
                )}
              >
                {String(value)}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export function VisualKeyValueList({
  title,
  layout: layoutProp,
  columns,
  items: itemsProp,
}: {
  readonly title?: string
  readonly layout?: "stacked" | "inline" | "grid"
  /** Schema form: "1" | "2" columns (maps to inline/grid layout). */
  readonly columns?: "1" | "2"
  readonly items: readonly {
    readonly label?: string
    /** Schema form: `key` instead of `label`. */
    readonly key?: string
    readonly value: string | number | boolean
    readonly copyable?: boolean
    readonly tone?: VisualTone | string
    readonly href?: string
  }[]
}) {
  const layout =
    layoutProp ?? (columns === "2" ? "grid" : columns === "1" ? "inline" : "inline")
  const items = (Array.isArray(itemsProp) ? itemsProp : []).map((item) => ({
    ...item,
    label: item.label ?? item.key ?? "",
    tone: normalizeVisualTone(item.tone),
  }))
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const copyTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(copyTimerRef.current), [])

  const doCopy = (idx: number, text: string) => {
    copyToClipboard(text)
    setCopiedIdx(idx)
    window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopiedIdx(null), 1400)
  }

  return (
    <div className="flex flex-col gap-2">
      {title ? <div className="text-footnote font-semibold text-primary">{title}</div> : null}
      <div
        className={cn(
          "rounded-xl border border-hairline bg-surface-1/60",
          layout === "grid" ? "grid grid-cols-1 gap-3 p-3 sm:grid-cols-2" : "divide-y divide-hairline",
        )}
      >
        {items.map((item, idx) => {
          const text = String(item.value)
          const href = item.href ? safeHref(item.href) : undefined
          return (
            <div
              key={idx}
              className={cn(
                layout === "grid"
                  ? "flex flex-col gap-0.5"
                  : layout === "stacked"
                    ? "flex flex-col gap-0.5 px-3.5 py-2.5"
                    : "flex items-center justify-between gap-3 px-3.5 py-2",
              )}
            >
              <span className="text-caption text-secondary">{item.label}</span>
              <div className="flex min-w-0 items-center gap-1.5">
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 truncate text-footnote font-medium text-accent hover:underline"
                  >
                    <span className="truncate">{text}</span>
                    <AppIcon icon={LinkSquare02Icon} className="size-3 shrink-0" />
                  </a>
                ) : (
                  <span
                    className={cn(
                      "truncate text-footnote font-medium tabular-nums",
                      item.tone === "success"
                        ? "text-success"
                        : item.tone === "warning"
                          ? "text-warning"
                          : item.tone === "danger"
                            ? "text-danger"
                            : item.tone === "accent"
                              ? "text-accent"
                              : "text-primary",
                    )}
                  >
                    {text}
                  </span>
                )}
                {item.copyable ? (
                  <button
                    type="button"
                    aria-label={`Copy ${item.label}`}
                    onClick={() => doCopy(idx, text)}
                    className="cursor-pointer rounded p-0.5 text-muted hover:bg-fill-control hover:text-primary"
                  >
                    {copiedIdx === idx ? <AppIcon icon={Tick02Icon} className="size-3 text-success" /> : <AppIcon icon={Copy01Icon} className="size-3" />}
                  </button>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function VisualCallout({
  title,
  text: textProp,
  body,
  tone: toneProp = "info",
}: {
  readonly title?: string
  readonly text?: string
  /** Schema form: `body` instead of `text`. */
  readonly body?: string
  readonly tone?: "info" | "success" | "warning" | "danger" | "neutral" | string
}) {
  const text = textProp ?? body ?? ""
  const tone = ((): "info" | "success" | "warning" | "danger" | "neutral" => {
    switch (normalizeVisualTone(toneProp)) {
      case "success":
        return "success"
      case "warning":
        return "warning"
      case "danger":
        return "danger"
      case "accent":
        return "info"
      case "neutral":
        return "neutral"
      default:
        return "info"
    }
  })()
  const Icon =
    tone === "success"
      ? CheckmarkCircle02Icon
      : tone === "warning"
        ? Alert02Icon
        : tone === "danger"
          ? CancelCircleIcon
          : InformationCircleIcon
  const toneCls =
    tone === "success"
      ? "border-success/35 bg-success/40 text-primary"
      : tone === "warning"
        ? "border-warning/35 bg-warning/40 text-primary"
        : tone === "danger"
          ? "border-danger/40 bg-danger/40 text-primary"
          : tone === "info"
            ? "border-accent/30 bg-accent/10 text-primary"
            : "border-hairline bg-surface-1/70 text-primary"
  const iconCls =
    tone === "success"
      ? "text-success"
      : tone === "warning"
        ? "text-warning"
        : tone === "danger"
          ? "text-danger"
          : tone === "info"
            ? "text-accent"
            : "text-secondary"

  return (
    <div className={cn("flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-footnote", toneCls)}>
      <AppIcon icon={Icon} className={cn("mt-0.5 size-4 shrink-0", iconCls)} />
      <div className="min-w-0">
        {title ? <div className="font-semibold text-primary">{title}</div> : null}
        <div className="text-secondary leading-relaxed">{text}</div>
      </div>
    </div>
  )
}

export function VisualEntityCard({
  name: nameProp,
  title,
  subtitle,
  description,
  avatar,
  initials,
  status: statusProp,
  badge,
  tone,
  statusTone: statusToneProp,
  tags,
  meta,
  href,
}: {
  readonly name?: string
  /** Schema form: `title` instead of `name`. */
  readonly title?: string
  readonly subtitle?: string
  readonly description?: string
  readonly avatar?: string
  readonly initials?: string
  readonly status?: string
  /** Schema form: `badge` instead of `status`. */
  readonly badge?: string
  /** Schema form: `tone` for the badge. */
  readonly tone?: string
  readonly statusTone?: VisualTone | string
  readonly tags?: readonly string[]
  readonly meta?: readonly { readonly label: string; readonly value: string }[]
  readonly href?: string
}) {
  const name = nameProp ?? title ?? ""
  const status = statusProp ?? badge
  const statusTone = normalizeVisualTone(statusToneProp) ?? normalizeVisualTone(tone)
  const safeAvatar = avatar ? safeHref(avatar) : undefined
  const safeLink = href ? safeHref(href) : undefined
  const fallbackInitials =
    initials ??
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? "")
      .join("")

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-hairline bg-surface-1/70 p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {safeAvatar ? (
            <img src={safeAvatar} alt={name} className="size-9 shrink-0 rounded-full object-cover" />
          ) : (
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-fill-control text-caption font-semibold text-primary">
              {fallbackInitials || "?"}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              {safeLink ? (
                <a
                  href={safeLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="truncate text-footnote font-semibold text-primary hover:text-accent hover:underline"
                >
                  {name}
                </a>
              ) : (
                <span className="truncate text-footnote font-semibold text-primary">{name}</span>
              )}
            </div>
            {subtitle ? <div className="truncate text-caption text-secondary">{subtitle}</div> : null}
          </div>
        </div>
        {status ? (
          <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-3xs font-medium", toneBadgeClasses(statusTone))}>
            {status}
          </span>
        ) : null}
      </div>
      {description ? <p className="text-caption leading-relaxed text-secondary">{description}</p> : null}
      {tags && tags.length > 0 ? <VisualTagList items={tags} /> : null}
      {Array.isArray(meta) && meta.length > 0 ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-hairline pt-2 text-3xs">
          {meta.map((m, idx) => (
            <span key={idx} className="text-secondary">
              <span className="text-muted">{m.label}: </span>
              <span className="font-medium text-primary">{m.value}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function VisualLinkCard({
  title,
  url,
  description: descriptionProp,
  subtitle,
  domain,
  badge,
}: {
  readonly title: string
  readonly url: string
  readonly description?: string
  /** Schema form: `subtitle` instead of `description`. */
  readonly subtitle?: string
  readonly domain?: string
  readonly badge?: string
}) {
  const description = descriptionProp ?? subtitle
  const safe = safeHref(url)
  const resolvedDomain =
    domain ??
    (() => {
      try {
        return new URL(url).hostname.replace(/^www\./, "")
      } catch {
        return url
      }
    })()

  const inner = (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-hairline bg-surface-1/60 px-3.5 py-2.5 transition-colors duration-fast hover:border-strong hover:bg-surface-1">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-footnote font-medium text-primary">{title}</span>
          {badge ? (
            <span className="shrink-0 rounded-full bg-fill-control px-1.5 py-0.25 text-3xs text-secondary">{badge}</span>
          ) : null}
        </div>
        {description ? <div className="mt-0.5 line-clamp-2 text-caption text-secondary">{description}</div> : null}
        <div className="mt-1 text-3xs text-muted">{resolvedDomain}</div>
      </div>
      <AppIcon icon={LinkSquare02Icon} className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden="true" />
    </div>
  )

  return safe ? (
    <a href={safe} target="_blank" rel="noopener noreferrer" className="block">
      {inner}
    </a>
  ) : (
    inner
  )
}

export function VisualAvatarGroup({
  items,
  max = 5,
  size = "md",
}: {
  readonly items: readonly {
    readonly name: string
    readonly src?: string
    readonly initials?: string
    readonly status?: "online" | "busy" | "offline"
  }[]
  readonly max?: number
  readonly size?: "sm" | "md" | "lg"
}) {
  const safeItems = Array.isArray(items) ? items : []
  const visible = safeItems.slice(0, max)
  const overflow = Math.max(0, safeItems.length - visible.length)
  const dim = size === "sm" ? "size-6 text-3xs" : size === "lg" ? "size-9 text-caption" : "size-7 text-3xs"

  return (
    <div className="flex items-center -space-x-2">
      {visible.map((item, idx) => {
        const safeSrc = item.src ? safeHref(item.src) : undefined
        const init =
          item.initials ??
          (item.name ?? "")
            .split(/\s+/)
            .filter((p: string) => Boolean(p))
            .slice(0, 2)
            .map((p: string) => p[0]?.toUpperCase() ?? "")
            .join("")
        return (
          <div
            key={idx}
            title={item.name}
            className={cn(
              "relative inline-flex items-center justify-center rounded-full border-2 border-[var(--cds-surface-panel)] bg-fill-control font-semibold text-primary",
              dim,
            )}
          >
            {safeSrc ? (
              <img src={safeSrc} alt={item.name} className="size-full rounded-full object-cover" />
            ) : (
              init
            )}
            {item.status ? (
              <span
                className="absolute right-0 bottom-0 size-2 rounded-full ring-1 ring-[var(--cds-surface-panel)]"
                style={{
                  backgroundColor:
                    item.status === "online"
                      ? "var(--cds-chart-status-good)"
                      : item.status === "busy"
                        ? "var(--cds-chart-status-warning)"
                        : "var(--cds-text-muted)",
                }}
              />
            ) : null}
          </div>
        )
      })}
      {overflow > 0 ? (
        <span
          className={cn(
            "inline-flex items-center justify-center rounded-full border-2 border-[var(--cds-surface-panel)] bg-surface-1 font-medium text-secondary",
            dim,
          )}
        >
          +{overflow}
        </span>
      ) : null}
    </div>
  )
}

export function VisualTagList({
  items: itemsProp,
  tags,
}: {
  readonly items?: readonly (string | { readonly label: string; readonly tone?: VisualTone | string })[]
  /** Schema form: `tags` instead of `items`. */
  readonly tags?: readonly (string | { readonly label: string; readonly tone?: VisualTone | string })[]
}) {
  const items = Array.isArray(itemsProp) ? itemsProp : Array.isArray(tags) ? tags : []
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {items.map((item, idx) => {
        const label = typeof item === "string" ? item : (item.label ?? "")
        const tone =
          typeof item === "string" ? "neutral" : normalizeVisualTone(item.tone)
        return <VisualBadge key={`${label}-${idx}`} label={label} tone={tone} />
      })}
    </div>
  )
}

export function VisualBadge({
  label,
  tone: toneProp = "neutral",
  dot = false,
  pulse = false,
}: {
  readonly label: string
  readonly tone?: VisualTone | string
  readonly dot?: boolean
  readonly pulse?: boolean
}) {
  const tone = normalizeVisualTone(toneProp) ?? "neutral"
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full border px-2 py-0.5 text-3xs font-medium",
        toneBadgeClasses(tone),
      )}
    >
      {dot ? (
        <span className="relative flex size-1.5">
          {pulse ? (
            <span
              className="absolute inline-flex size-full animate-ping rounded-full opacity-60"
              style={{ backgroundColor: toneDotColor(tone) }}
            />
          ) : null}
          <span
            className="relative inline-flex size-1.5 rounded-full"
            style={{ backgroundColor: toneDotColor(tone) }}
          />
        </span>
      ) : null}
      <span>{label}</span>
    </span>
  )
}

export function VisualCodeSnippet({
  code,
  language,
  title,
  copyable = true,
  maxHeight = 260,
}: {
  readonly code: string
  readonly language?: string
  readonly title?: string
  readonly copyable?: boolean
  readonly maxHeight?: number
}) {
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(copyTimerRef.current), [])
  const handleCopy = () => {
    copyToClipboard(code)
    setCopied(true)
    window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="overflow-hidden rounded-xl border border-hairline bg-surface-0/80">
      <div className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-1.5 text-3xs text-muted">
        <span className="truncate font-mono">{title ?? language ?? "code"}</span>
        {copyable ? (
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-secondary hover:bg-fill-control hover:text-primary"
          >
            {copied ? <AppIcon icon={Tick02Icon} className="size-3 text-success" /> : <AppIcon icon={Copy01Icon} className="size-3" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        ) : null}
      </div>
      <pre
        style={{ maxHeight }}
        className="overflow-auto p-3 font-mono text-2xs leading-relaxed text-primary tk-scroll"
      >
        <code>{code}</code>
      </pre>
    </div>
  )
}

export function VisualDiffView({
  title,
  filename,
  beforeLabel,
  afterLabel,
  before: beforeProp,
  after: afterProp,
}: {
  readonly title?: string
  readonly filename?: string
  /** Schema form: before/after column labels. */
  readonly beforeLabel?: string
  readonly afterLabel?: string
  readonly before: string
  readonly after: string
}) {
  const before = typeof beforeProp === "string" ? beforeProp : ""
  const after = typeof afterProp === "string" ? afterProp : ""
  const diffLines = useMemo(() => {
    const a = before.split("\n")
    const b = after.split("\n")
    const out: { readonly kind: "same" | "del" | "add"; readonly text: string }[] = []
    const maxLen = Math.max(a.length, b.length)
    for (let i = 0; i < maxLen; i++) {
      const al = a[i]
      const bl = b[i]
      if (al === bl && al !== undefined) {
        out.push({ kind: "same", text: al })
      } else {
        if (al !== undefined) out.push({ kind: "del", text: al })
        if (bl !== undefined) out.push({ kind: "add", text: bl })
      }
    }
    return out
  }, [before, after])

  return (
    <div className="overflow-hidden rounded-xl border border-hairline bg-surface-0/80">
      {title || filename || beforeLabel || afterLabel ? (
        <div className="flex items-center justify-between border-b border-hairline px-3 py-1.5 text-3xs text-secondary">
          <span className="font-medium text-primary">{title ?? filename ?? ""}</span>
          <span className="flex items-center gap-2">
            {beforeLabel ? <span className="font-mono text-muted">{beforeLabel}</span> : null}
            {afterLabel ? <span className="font-mono text-muted">{afterLabel}</span> : null}
            {title && filename ? <span className="font-mono text-muted">{filename}</span> : null}
          </span>
        </div>
      ) : null}
      <div className="max-h-64 overflow-auto font-mono text-2xs leading-relaxed tk-scroll">
        {diffLines.map((line, idx) => (
          <div
            key={idx}
            className={cn(
              "flex gap-2 px-3 py-0.25 whitespace-pre",
              line.kind === "add" && "bg-success/35 text-success",
              line.kind === "del" && "bg-danger/35 text-danger",
              line.kind === "same" && "text-secondary",
            )}
          >
            <span className="w-3 shrink-0 select-none opacity-70">
              {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
            </span>
            <span>{line.text}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function VisualText({
  text,
  variant = "body",
  tone: toneProp = "default",
  weight = "normal",
}: {
  readonly text: string
  readonly variant?: "body" | "muted" | "caption" | "lead" | "heading" | "title" | "mono"
  readonly tone?:
    | "default"
    | "secondary"
    | "muted"
    | "accent"
    | "success"
    | "warning"
    | "danger"
    | "good"
    | "warn"
    | "bad"
    | "info"
    | "neutral"
  readonly weight?: "normal" | "medium" | "semibold"
}) {
  const tone =
    toneProp === "secondary" || toneProp === "muted" || toneProp === "default"
      ? toneProp
      : normalizeVisualTone(toneProp)
  const variantCls =
    variant === "title"
      ? "text-title font-semibold"
      : variant === "heading"
        ? "text-heading font-semibold"
        : variant === "lead"
          ? "text-body leading-relaxed"
          : variant === "caption"
            ? "text-caption"
            : variant === "mono"
              ? "font-mono text-code"
              : variant === "muted"
                ? "text-footnote text-secondary"
                : "text-footnote leading-relaxed"
  const toneCls =
    tone === "secondary"
      ? "text-secondary"
      : tone === "muted"
        ? "text-muted"
        : tone === "accent"
          ? "text-accent"
          : tone === "success"
            ? "text-success"
            : tone === "warning"
              ? "text-warning"
              : tone === "danger"
                ? "text-danger"
                : variant === "muted"
                  ? "text-secondary"
                  : "text-primary"
  const weightCls =
    weight === "semibold" ? "font-semibold" : weight === "medium" ? "font-medium" : undefined
  return <p className={cn("m-0 break-words", variantCls, toneCls, weightCls)}>{text}</p>
}

export function VisualMarkdownText({ content }: { readonly content: string }) {
  const paragraphs = (typeof content === "string" ? content : "").split(/\n{2,}/)
  return (
    <div className="flex flex-col gap-1.5 text-footnote leading-relaxed text-primary">
      {paragraphs.map((para, pIdx) => {
        const lines = para.split("\n")
        const isList = lines.every((l) => /^\s*[-*•]\s+/.test(l))
        if (isList) {
          return (
            <ul key={pIdx} className="m-0 list-disc space-y-0.5 pl-4 text-secondary">
              {lines.map((l, i) => (
                <li key={i}>{renderInlineMarkdown(l.replace(/^\s*[-*•]\s+/, ""))}</li>
              ))}
            </ul>
          )
        }
        return (
          <p key={pIdx} className="m-0">
            {renderInlineMarkdown(para)}
          </p>
        )
      })}
    </div>
  )
}

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-primary">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={idx} className="rounded bg-fill-control px-1 py-0.25 font-mono text-2xs text-primary">
          {part.slice(1, -1)}
        </code>
      )
    }
    return <span key={idx}>{part}</span>
  })
}
