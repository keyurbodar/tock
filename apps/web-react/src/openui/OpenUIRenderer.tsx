import { useMemo, useState, type FormEvent, type ReactNode } from "react"
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Search,
  SkipForward,
  XCircle,
} from "lucide-react"
import type { SurfacePalette } from "@tock/protocol/surface"
import { safeHref } from "~/lib/safe-href"
import { cn } from "~/lib/utils"
import { OpenUIChart } from "./OpenUIChart"
import {
  extractOpenUITitle,
  parseOpenUI,
  type OpenUIAction,
  type OpenUINode,
  type OpenUITone,
} from "./parser"
import { useVisualStore } from "./visual-store"

// ── Tone utilities (Duet CDS semantic tokens) ────────────────────────────────

function toneBadgeClass(tone: OpenUITone): string {
  switch (tone) {
    case "good":
      return "bg-success text-success"
    case "warn":
      return "bg-warning text-warning"
    case "bad":
      return "bg-danger text-danger"
    case "accent":
      return "bg-accent-muted text-accent"
    case "neutral":
      return "bg-fill-control text-secondary"
  }
}

function toneTextClass(tone: OpenUITone): string {
  switch (tone) {
    case "good":
      return "text-success"
    case "warn":
      return "text-warning"
    case "bad":
      return "text-danger"
    case "accent":
      return "text-accent"
    case "neutral":
      return "text-secondary"
  }
}

function toneCalloutClass(tone: OpenUITone): string {
  switch (tone) {
    case "good":
      return "border-line bg-success/70 text-primary"
    case "warn":
      return "border-line bg-warning/70 text-primary"
    case "bad":
      return "border-line bg-danger/70 text-primary"
    case "accent":
      return "border-line bg-accent-muted text-primary"
    case "neutral":
      return "border-line bg-surface-1 text-primary"
  }
}

function gapClass(gap: "sm" | "md" | "lg"): string {
  switch (gap) {
    case "sm":
      return "gap-2"
    case "md":
      return "gap-3"
    case "lg":
      return "gap-4"
  }
}

// ── Safe inline rich text (bold, italic, inline code, safe links) ────────────

type RichSegment =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "bold"; readonly value: string }
  | { readonly kind: "italic"; readonly value: string }
  | { readonly kind: "code"; readonly value: string }
  | { readonly kind: "link"; readonly label: string; readonly href: string }

const INLINE_MD_RE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*]+)\*/g

function parseInlineSegments(raw: string): readonly RichSegment[] {
  if (!raw) return []
  const out: RichSegment[] = []
  let last = 0
  INLINE_MD_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_MD_RE.exec(raw)) !== null) {
    if (match.index > last) out.push({ kind: "text", value: raw.slice(last, match.index) })
    if (match[1] !== undefined) {
      out.push({ kind: "bold", value: match[1] })
    } else if (match[2] !== undefined) {
      out.push({ kind: "code", value: match[2] })
    } else if (match[3] !== undefined && match[4] !== undefined) {
      const href = safeHref(match[4])
      if (href) out.push({ kind: "link", label: match[3], href })
      else out.push({ kind: "text", value: match[3] })
    } else if (match[5] !== undefined) {
      out.push({ kind: "italic", value: match[5] })
    }
    last = match.index + match[0].length
  }
  if (last < raw.length) out.push({ kind: "text", value: raw.slice(last) })
  return out
}

function InlineRichText({ text }: { readonly text: string }) {
  const segments = useMemo(() => parseInlineSegments(text), [text])
  return (
    <>
      {segments.map((seg, idx) => {
        switch (seg.kind) {
          case "bold":
            return (
              <strong key={idx} className="font-semibold text-primary">
                {seg.value}
              </strong>
            )
          case "italic":
            return (
              <em key={idx} className="italic">
                {seg.value}
              </em>
            )
          case "code":
            return (
              <code
                key={idx}
                className="rounded-sm bg-fill-control px-1 py-0.5 font-mono text-caption text-primary"
              >
                {seg.value}
              </code>
            )
          case "link":
            return (
              <a
                key={idx}
                href={seg.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent underline-offset-2 hover:underline"
              >
                {seg.label}
              </a>
            )
          case "text":
            return <span key={idx}>{seg.value}</span>
        }
      })}
    </>
  )
}

function InlineSparkline({ values, tone }: { readonly values: readonly number[]; readonly tone: OpenUITone }) {
  if (values.length < 2) return null
  let min = Infinity
  let max = -Infinity
  for (const v of values) {
    if (v < min) min = v
    if (v > max) max = v
  }
  const span = max - min || 1
  const w = 54
  const h = 18
  const pad = 2
  const points = values
    .map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (w - pad * 2)
      const y = h - pad - ((v - min) / span) * (h - pad * 2)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(" ")

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className={cn("shrink-0", toneTextClass(tone))}>
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  )
}

// ── Render context passed down the OpenUI node tree ──────────────────────────

interface RenderContext {
  readonly cardId: string
  readonly cardTitle: string
  readonly sessionId?: string
  readonly palette?: SurfacePalette
  readonly stateDefaults: Readonly<Record<string, unknown>>
  readonly cardState: Readonly<Record<string, unknown>>
  readonly copiedId: string | null
  readonly onAction: (nodeId: string, action: OpenUIAction) => void
  readonly onSetState: (key: string, value: unknown) => void
  readonly onChecklistProgress: (checklistTitle: string, done: number, total: number) => void
  readonly onSend?: (text: string) => void
}

function hashCardKey(code: string): string {
  const prefix = code.slice(0, 120)
  let h = 2166136261
  for (let i = 0; i < prefix.length; i += 1) {
    h ^= prefix.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `openui:${(h >>> 0).toString(36)}`
}

// ── Stateful leaf renderers ──────────────────────────────────────────────────

function OpenUITableView({
  node,
}: {
  readonly node: Extract<OpenUINode, { type: "Table" }>
}) {
  const [query, setQuery] = useState("")
  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return node.rows
    return node.rows.filter((row) => row.some((cell) => cell.text.toLowerCase().includes(q)))
  }, [node.rows, query])

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {node.title || node.searchable ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {node.title ? <h4 className="text-footnote font-semibold text-primary">{node.title}</h4> : <span />}
          {node.searchable ? (
            <label className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 size-3.5 text-secondary" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter rows..."
                className="h-7 rounded-md border border-line bg-fill-field pl-7 pr-2.5 text-caption text-primary placeholder:text-secondary focus:border-fill-accent focus:outline-none"
              />
            </label>
          ) : null}
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full border-collapse text-left text-footnote">
          {node.columns.length > 0 ? (
            <thead>
              <tr className="border-b border-line bg-surface-1/70">
                {node.columns.map((col, idx) => (
                  <th
                    key={idx}
                    className={cn(
                      "px-3 py-2 text-caption font-medium text-secondary",
                      col.align === "end" && "text-right",
                    )}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, node.columns.length)}
                  className="px-3 py-4 text-center text-caption text-secondary"
                >
                  No matching rows
                </td>
              </tr>
            ) : (
              filteredRows.map((row, rowIdx) => (
                <tr key={rowIdx} className="border-b border-hairline last:border-b-0 hover:bg-fill-ghost-hover/40">
                  {row.map((cell, cellIdx) => {
                    const colAlign = node.columns[cellIdx]?.align
                    const href = cell.url ? safeHref(cell.url) : undefined
                    return (
                      <td
                        key={cellIdx}
                        className={cn(
                          "px-3 py-2 text-primary",
                          colAlign === "end" && "text-right tabular-nums",
                          cell.tone && toneTextClass(cell.tone),
                        )}
                      >
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent underline-offset-2 hover:underline"
                          >
                            {cell.text}
                          </a>
                        ) : (
                          cell.text
                        )}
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

function OpenUIChecklistView({
  node,
  ctx,
}: {
  readonly node: Extract<OpenUINode, { type: "Checklist" }>
  readonly ctx: RenderContext
}) {
  const storageKey = node.stateKey ?? `checklist:${node.id}`
  const persisted = ctx.cardState[storageKey]
  const persistedMap =
    typeof persisted === "object" && persisted !== null && !Array.isArray(persisted)
      ? (persisted as Record<string, boolean>)
      : null

  const [localChecked, setLocalChecked] = useState<Record<string, boolean>>({})

  const isChecked = (itemId: string, defaultChecked: boolean): boolean => {
    if (persistedMap && itemId in persistedMap) return Boolean(persistedMap[itemId])
    if (itemId in localChecked) return Boolean(localChecked[itemId])
    return defaultChecked
  }

  const toggleItem = (itemId: string, current: boolean) => {
    const nextMap: Record<string, boolean> = {}
    let doneCount = 0
    for (const item of node.items) {
      const val = item.id === itemId ? !current : isChecked(item.id, item.checked)
      nextMap[item.id] = val
      if (val) doneCount += 1
    }
    setLocalChecked(nextMap)
    ctx.onSetState(storageKey, nextMap)
    ctx.onChecklistProgress(node.title ?? "Checklist", doneCount, node.items.length)
  }

  const doneTotal = node.items.filter((item) => isChecked(item.id, item.checked)).length

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        {node.title ? <h4 className="text-footnote font-semibold text-primary">{node.title}</h4> : <span />}
        <span className="text-caption tabular-nums text-secondary">
          {doneTotal}/{node.items.length}
        </span>
      </div>
      <div className="flex flex-col divide-y divide-hairline rounded-lg border border-line bg-surface-1/60">
        {node.items.map((item) => {
          const checked = isChecked(item.id, item.checked)
          return (
            <button
              key={item.id}
              type="button"
              role="checkbox"
              aria-checked={checked}
              onClick={() => toggleItem(item.id, checked)}
              className="flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-fill-ghost-hover"
            >
              <span
                className={cn(
                  "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-checkbox border transition-colors",
                  checked
                    ? "border-fill-accent bg-fill-accent text-on-accent"
                    : "border-strong bg-transparent",
                )}
              >
                {checked ? <Check className="size-3 stroke-[2.5]" /> : null}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className={cn("text-footnote text-primary", checked && "text-secondary line-through")}>
                  {item.label}
                </span>
                {item.detail ? <span className="text-caption text-secondary">{item.detail}</span> : null}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function OpenUIFormView({
  node,
  ctx,
}: {
  readonly node: Extract<OpenUINode, { type: "Form" }>
  readonly ctx: RenderContext
}) {
  const [localValues, setLocalValues] = useState<Record<string, string | boolean>>(() => {
    const initial: Record<string, string | boolean> = {}
    for (const f of node.fields) {
      if (f.defaultValue !== undefined) initial[f.name] = f.defaultValue
      else if (f.kind === "toggle") initial[f.name] = false
      else initial[f.name] = ""
    }
    return initial
  })
  const [submitted, setSubmitted] = useState(false)

  const readField = (name: string, kind: string): string | boolean => {
    const storeVal = ctx.cardState[name]
    if (typeof storeVal === "string" || typeof storeVal === "boolean") return storeVal
    const local = localValues[name]
    if (local !== undefined) return local
    return kind === "toggle" ? false : ""
  }

  const updateField = (name: string, value: string | boolean) => {
    setSubmitted(false)
    setLocalValues((prev) => ({ ...prev, [name]: value }))
    ctx.onSetState(name, value)
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    const summaryParts: string[] = []
    for (const field of node.fields) {
      const val = readField(field.name, field.kind)
      summaryParts.push(`${field.label}: ${String(val)}`)
    }
    setSubmitted(true)
    if (ctx.onSend) {
      const prefix = node.submitPrompt ?? (node.title ? `Submitted ${node.title}` : "Form submission")
      ctx.onSend(`${prefix} — ${summaryParts.join(", ")}`)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3 rounded-lg border border-line bg-surface-1/60 p-3">
      {node.title ? <h4 className="text-footnote font-semibold text-primary">{node.title}</h4> : null}
      <div className="flex flex-col gap-2.5">
        {node.fields.map((field) => {
          const val = readField(field.name, field.kind)
          const inputId = `${node.id}-${field.name}`
          if (field.kind === "toggle") {
            const on = Boolean(val)
            return (
              <label key={field.name} htmlFor={inputId} className="flex cursor-pointer items-center justify-between gap-3">
                <span className="text-footnote text-primary">{field.label}</span>
                <button
                  id={inputId}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  onClick={() => updateField(field.name, !on)}
                  className={cn(
                    "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
                    on ? "bg-fill-accent" : "bg-switch-track",
                  )}
                >
                  <span
                    className={cn(
                      "inline-block size-3.5 rounded-full bg-white transition-transform",
                      on ? "translate-x-4.5" : "translate-x-0.5",
                    )}
                  />
                </button>
              </label>
            )
          }
          return (
            <div key={field.name} className="flex flex-col gap-1">
              <label htmlFor={inputId} className="text-caption font-medium text-secondary">
                {field.label}
                {field.required ? <span className="ml-0.5 text-danger">*</span> : null}
              </label>
              {field.kind === "textarea" ? (
                <textarea
                  id={inputId}
                  rows={3}
                  required={field.required}
                  placeholder={field.placeholder}
                  value={String(val)}
                  onChange={(e) => updateField(field.name, e.target.value)}
                  className="w-full rounded-md border border-line bg-fill-field px-2.5 py-1.5 text-footnote text-primary placeholder:text-secondary focus:border-fill-accent focus:outline-none"
                />
              ) : field.kind === "select" ? (
                <select
                  id={inputId}
                  required={field.required}
                  value={String(val)}
                  onChange={(e) => updateField(field.name, e.target.value)}
                  className="h-8 w-full rounded-md border border-line bg-fill-field px-2.5 text-footnote text-primary focus:border-fill-accent focus:outline-none"
                >
                  <option value="">{field.placeholder ?? "Select..."}</option>
                  {(field.options ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={inputId}
                  type={field.kind}
                  required={field.required}
                  placeholder={field.placeholder}
                  value={String(val)}
                  onChange={(e) => updateField(field.name, e.target.value)}
                  className="h-8 w-full rounded-md border border-line bg-fill-field px-2.5 text-footnote text-primary placeholder:text-secondary focus:border-fill-accent focus:outline-none"
                />
              )}
            </div>
          )
        })}
      </div>
      <div className="flex items-center justify-end gap-2 pt-1">
        {submitted ? <span className="text-caption text-success">Sent</span> : null}
        <button
          type="submit"
          className="inline-flex h-8 items-center justify-center rounded-md bg-fill-accent px-3 text-footnote font-medium text-on-accent transition-colors hover:bg-fill-accent-hover"
        >
          {node.submitLabel}
        </button>
      </div>
    </form>
  )
}

function OpenUITabsView({
  node,
  ctx,
}: {
  readonly node: Extract<OpenUINode, { type: "Tabs" }>
  readonly ctx: RenderContext
}) {
  const storageKey = node.stateKey ?? `tab:${node.id}`
  const defaultId = node.defaultTab ?? node.items[0]?.id ?? ""
  const persisted = ctx.cardState[storageKey]
  const [localTab, setLocalTab] = useState(defaultId)

  const activeId = typeof persisted === "string" && persisted.length > 0 ? persisted : localTab || defaultId
  const activeTab = node.items.find((t) => t.id === activeId) ?? node.items[0]

  const selectTab = (tabId: string) => {
    setLocalTab(tabId)
    ctx.onSetState(storageKey, tabId)
  }

  if (node.items.length === 0) return null

  return (
    <div className="flex flex-col gap-3">
      <div
        role="tablist"
        className="flex flex-wrap items-center gap-1 rounded-lg bg-fill-control p-1"
      >
        {node.items.map((tab) => {
          const selected = tab.id === activeTab?.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => selectTab(tab.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-caption font-medium transition-colors",
                selected
                  ? "bg-surface-panel text-primary shadow-sm"
                  : "text-secondary hover:text-primary",
              )}
            >
              <span>{tab.label}</span>
              {tab.badge ? (
                <span className="rounded-full bg-fill-ghost-hover px-1.5 py-0.25 text-2xs text-secondary">
                  {tab.badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
      {activeTab ? (
        <div role="tabpanel" className="flex flex-col gap-3">
          {activeTab.children.map((child) => (
            <OpenUINodeView key={child.id} node={child} ctx={ctx} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

// ── Exhaustive OpenUI node dispatcher ────────────────────────────────────────

function OpenUINodeView({
  node,
  ctx,
}: {
  readonly node: OpenUINode
  readonly ctx: RenderContext
}): ReactNode {
  switch (node.type) {
    case "Card": {
      const nextCtx = node.palette ? { ...ctx, palette: node.palette } : ctx
      return (
        <div className="flex min-w-0 flex-col gap-3 rounded-card border border-line bg-surface-panel p-4 shadow-sm">
          {node.title || node.subtitle || node.badge ? (
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                {node.title ? (
                  <h3 className="text-body font-semibold tracking-tight text-primary">{node.title}</h3>
                ) : null}
                {node.subtitle ? (
                  <p className="text-caption text-secondary">{node.subtitle}</p>
                ) : null}
              </div>
              {node.badge ? (
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-caption font-medium",
                    toneBadgeClass(node.tone ?? "neutral"),
                  )}
                >
                  {node.badge}
                </span>
              ) : null}
            </div>
          ) : null}
          {node.children.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-3">
              {node.children.map((child) => (
                <OpenUINodeView key={child.id} node={child} ctx={nextCtx} />
              ))}
            </div>
          ) : null}
        </div>
      )
    }

    case "Stack": {
      const alignClass =
        node.align === "center"
          ? "items-center"
          : node.align === "end"
            ? "items-end"
            : node.align === "stretch"
              ? "items-stretch"
              : node.direction === "horizontal"
                ? "items-center"
                : "items-stretch"
      return (
        <div
          className={cn(
            "flex min-w-0",
            node.direction === "horizontal" ? "flex-row" : "flex-col",
            node.wrap && "flex-wrap",
            gapClass(node.gap),
            alignClass,
          )}
        >
          {node.children.map((child) => (
            <OpenUINodeView key={child.id} node={child} ctx={ctx} />
          ))}
        </div>
      )
    }

    case "Grid": {
      const colClass =
        node.columns === 1
          ? "grid-cols-1"
          : node.columns === 2
            ? "grid-cols-1 sm:grid-cols-2"
            : node.columns === 3
              ? "grid-cols-1 sm:grid-cols-3"
              : "grid-cols-2 sm:grid-cols-4"
      return (
        <div className={cn("grid min-w-0", colClass, gapClass(node.gap))}>
          {node.children.map((child) => (
            <OpenUINodeView key={child.id} node={child} ctx={ctx} />
          ))}
        </div>
      )
    }

    case "Metric": {
      return (
        <div className="flex min-w-0 flex-col justify-between gap-1 rounded-lg border border-hairline bg-surface-1/70 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-caption text-secondary">{node.label}</span>
            {node.delta ? (
              <span className={cn("shrink-0 text-caption font-medium tabular-nums", toneTextClass(node.tone))}>
                {node.delta}
              </span>
            ) : null}
          </div>
          <div className="flex items-end justify-between gap-2">
            <span className="truncate text-heading font-semibold tracking-tight tabular-nums text-primary">
              {node.value}
            </span>
            {node.sparkline ? <InlineSparkline values={node.sparkline} tone={node.tone} /> : null}
          </div>
          {node.detail ? <span className="truncate text-caption text-secondary">{node.detail}</span> : null}
        </div>
      )
    }

    case "Badge": {
      return (
        <span
          className={cn(
            "inline-flex w-fit items-center rounded-full px-2 py-0.5 text-caption font-medium",
            toneBadgeClass(node.tone),
          )}
        >
          {node.label}
        </span>
      )
    }

    case "Table":
      return <OpenUITableView node={node} />

    case "BarChart":
      return (
        <OpenUIChart
          variant={node.horizontal ? "horizontal-bar" : node.stacked ? "stacked-bar" : "bar"}
          title={node.title}
          labels={node.labels}
          series={node.series}
          unit={node.unit}
          palette={node.palette ?? ctx.palette}
        />
      )

    case "LineChart":
      return (
        <OpenUIChart
          variant={node.area ? "area" : "line"}
          title={node.title}
          labels={node.labels}
          series={node.series}
          unit={node.unit}
          smooth={node.smooth}
          palette={node.palette ?? ctx.palette}
        />
      )

    case "PieChart":
      return (
        <OpenUIChart
          variant={node.donut ? "donut" : "pie"}
          title={node.title}
          labels={node.labels}
          series={[{ name: node.title ?? "Share", values: node.values }]}
          unit={node.unit}
          palette={node.palette ?? ctx.palette}
        />
      )

    case "Callout": {
      const Icon =
        node.tone === "good"
          ? CheckCircle2
          : node.tone === "warn"
            ? AlertTriangle
            : node.tone === "bad"
              ? XCircle
              : Info
      return (
        <div className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2.5", toneCalloutClass(node.tone))}>
          <Icon className={cn("mt-0.5 size-4 shrink-0", toneTextClass(node.tone))} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            {node.title ? <p className="text-footnote font-semibold text-primary">{node.title}</p> : null}
            <p className="text-footnote text-secondary">
              <InlineRichText text={node.text} />
            </p>
          </div>
        </div>
      )
    }

    case "Steps": {
      return (
        <div className="flex flex-col gap-2">
          {node.title ? <h4 className="text-footnote font-semibold text-primary">{node.title}</h4> : null}
          <ol className="flex flex-col gap-1.5">
            {node.items.map((step, idx) => (
              <li key={idx} className="flex items-start gap-2.5 rounded-md px-1.5 py-1">
                <span className="mt-0.5 shrink-0">
                  {step.state === "done" ? (
                    <CheckCircle2 className="size-4 text-success" />
                  ) : step.state === "active" ? (
                    <Loader2 className="size-4 animate-spin text-accent" />
                  ) : step.state === "failed" ? (
                    <XCircle className="size-4 text-danger" />
                  ) : step.state === "skipped" ? (
                    <SkipForward className="size-4 text-secondary" />
                  ) : (
                    <Circle className="size-4 text-secondary/70" />
                  )}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span
                    className={cn(
                      "text-footnote font-medium",
                      step.state === "done" ? "text-secondary" : "text-primary",
                    )}
                  >
                    {step.label}
                  </span>
                  {step.detail ? <span className="text-caption text-secondary">{step.detail}</span> : null}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )
    }

    case "Checklist":
      return <OpenUIChecklistView node={node} ctx={ctx} />

    case "Form":
      return <OpenUIFormView node={node} ctx={ctx} />

    case "Button": {
      const copied = ctx.copiedId === node.id
      const btnStyle =
        node.emphasis === "primary"
          ? "bg-fill-accent text-on-accent hover:bg-fill-accent-hover"
          : node.emphasis === "danger"
            ? "bg-fill-danger text-on-danger hover:bg-fill-danger-hover"
            : node.emphasis === "quiet"
              ? "bg-transparent text-secondary hover:bg-fill-ghost-hover hover:text-primary"
              : "border border-line bg-fill-control text-primary hover:bg-fill-control-hover"
      return (
        <button
          type="button"
          onClick={() => ctx.onAction(node.id, node.action)}
          className={cn(
            "inline-flex h-8 w-fit items-center gap-1.5 rounded-md px-3 text-footnote font-medium transition-colors cursor-pointer",
            btnStyle,
          )}
        >
          <span>{copied ? "Copied" : node.label}</span>
          {node.action.kind === "link" ? <ExternalLink className="size-3.5 opacity-75" /> : null}
          {node.action.kind === "copy" ? (
            copied ? <Check className="size-3.5" /> : <Copy className="size-3.5 opacity-75" />
          ) : null}
        </button>
      )
    }

    case "Text": {
      if (node.role === "code") {
        return (
          <pre className="overflow-x-auto rounded-lg border border-line bg-code px-3 py-2 font-mono text-caption text-primary">
            <code>{node.text}</code>
          </pre>
        )
      }
      const cls =
        node.role === "title"
          ? "text-body font-semibold tracking-tight text-primary"
          : node.role === "heading"
            ? "text-footnote font-semibold text-primary"
            : node.role === "subtle"
              ? "text-footnote text-secondary"
              : node.role === "caption"
                ? "text-caption text-secondary"
                : "text-footnote leading-relaxed text-primary"
      return (
        <p className={cls}>
          <InlineRichText text={node.text} />
        </p>
      )
    }

    case "Tabs":
      return <OpenUITabsView node={node} ctx={ctx} />

    case "Divider":
      return node.label ? (
        <div className="flex items-center gap-2.5 py-0.5">
          <span className="h-px flex-1 bg-line" />
          <span className="text-caption text-secondary">{node.label}</span>
          <span className="h-px flex-1 bg-line" />
        </div>
      ) : (
        <hr className="border-0 border-t border-line" />
      )

    default: {
      const _exhaustive: never = node
      return _exhaustive
    }
  }
}

// ── Public OpenUIRenderer component ──────────────────────────────────────────

export interface OpenUIRendererProps {
  readonly code: string
  readonly isStreaming?: boolean
  readonly sessionId?: string
  readonly onSend?: (text: string) => void
  readonly className?: string
}

export function OpenUIRenderer({
  code,
  isStreaming = false,
  sessionId,
  onSend,
  className,
}: OpenUIRendererProps) {
  const parsed = useMemo(() => parseOpenUI(code), [code])
  const cardId = useMemo(() => hashCardKey(code), [code])
  const cardTitle = useMemo(() => extractOpenUITitle(parsed.root), [parsed.root])

  const cardState = useVisualStore((s) => (sessionId ? s.sessions[sessionId]?.[cardId]?.state : undefined))
  const setCardValue = useVisualStore((s) => s.setCardValue)
  const setChecklistProgress = useVisualStore((s) => s.setChecklistProgress)

  const [localState, setLocalState] = useState<Record<string, unknown>>({})
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const mergedState = useMemo<Readonly<Record<string, unknown>>>(
    () => ({ ...parsed.stateDefaults, ...localState, ...cardState }),
    [parsed.stateDefaults, localState, cardState],
  )

  const handleSetState = (key: string, value: unknown) => {
    setLocalState((prev) => ({ ...prev, [key]: value }))
    setCardValue(sessionId, cardId, cardTitle, key, value)
  }

  const handleAction = (nodeId: string, action: OpenUIAction) => {
    switch (action.kind) {
      case "send":
        if (action.message.trim()) onSend?.(action.message.trim())
        return
      case "copy":
        void navigator.clipboard?.writeText(action.text).then(() => {
          setCopiedId(nodeId)
          setTimeout(() => {
            setCopiedId((cur) => (cur === nodeId ? null : cur))
          }, 1500)
        })
        return
      case "link": {
        const href = safeHref(action.url)
        if (href) window.open(href, "_blank", "noopener,noreferrer")
        return
      }
      case "set":
        handleSetState(action.key, action.value)
        return
      case "toggle": {
        const current = Boolean(mergedState[action.key])
        handleSetState(action.key, !current)
        return
      }
      case "none":
        return
    }
  }

  if (!parsed.root) {
    if (isStreaming) {
      return (
        <div
          className={cn(
            "tk-viz-in flex flex-col gap-2.5 rounded-card border border-line bg-surface-panel p-4 shadow-sm",
            className,
          )}
        >
          <div className="h-4 w-40 animate-pulse rounded-sm bg-fill-control" />
          <div className="h-24 w-full animate-pulse rounded-lg bg-fill-control" />
        </div>
      )
    }
    return null
  }

  const ctx: RenderContext = {
    cardId,
    cardTitle,
    sessionId,
    stateDefaults: parsed.stateDefaults,
    cardState: mergedState,
    copiedId,
    onAction: handleAction,
    onSetState: handleSetState,
    onChecklistProgress: (checklistTitle, done, total) => {
      setChecklistProgress(sessionId, cardId, cardTitle, checklistTitle, done, total)
    },
    onSend,
  }

  return (
    <section
      className={cn("tk-viz-in relative flex w-full max-w-190 min-w-0 flex-col gap-2.5", className)}
      data-openui-card={cardId}
      data-openui-streaming={isStreaming || parsed.partial ? "true" : undefined}
    >
      <OpenUINodeView node={parsed.root} ctx={ctx} />
      {isStreaming ? (
        <div className="flex items-center justify-end px-1">
          <span className="tk-shim rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-caption font-medium">
            Rendering…
          </span>
        </div>
      ) : null}
    </section>
  )
}
