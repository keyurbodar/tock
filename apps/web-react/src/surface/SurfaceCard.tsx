import { useMemo, useState, type FormEvent, type ReactNode } from "react"
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Search,
  SkipForward,
  X,
  XCircle,
} from "lucide-react"
import {
  getPointer,
  resolveVizPalette,
  type ChartSeries,
  type ChartVariant,
  type ChoiceOption,
  type SketchElement,
  type SurfaceAction,
  type SurfaceCondition,
  type SurfaceDocument,
  type SurfaceEventAction,
  type SurfaceNode,
  type SurfacePalette,
  type SurfaceTone,
} from "@tock/protocol/surface"
import { safeHref } from "~/lib/safe-href"
import { cn } from "~/lib/utils"
import { OpenUIChart } from "~/openui/OpenUIChart"
import { SurfaceSketch } from "./SurfaceSketch"
import { resolveSurfaceBindable, useSurfaceStore } from "./surface-store"

// ── Condition & tone helpers ─────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function evaluateCondition(
  cond: SurfaceCondition | undefined,
  surface: SurfaceDocument,
  drafts: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (!cond) return true
  const val = drafts && cond.path in drafts ? drafts[cond.path] : getPointer(surface.data, cond.path)
  if ("equals" in cond && cond.equals !== undefined) return Object.is(val, cond.equals)
  if ("notEquals" in cond && cond.notEquals !== undefined) return !Object.is(val, cond.notEquals)
  if (cond.truthy !== undefined) return cond.truthy ? Boolean(val) : !val
  return Boolean(val)
}

function toneTextClass(tone: SurfaceTone | undefined): string {
  switch (tone) {
    case "good":
      return "text-success"
    case "warn":
      return "text-warning"
    case "bad":
      return "text-danger"
    default:
      return "text-secondary"
  }
}

function toneBadgeClass(tone: SurfaceTone | undefined): string {
  switch (tone) {
    case "good":
      return "bg-success text-success"
    case "warn":
      return "bg-warning text-warning"
    case "bad":
      return "bg-danger text-danger"
    default:
      return "bg-fill-control text-secondary"
  }
}

function toneCalloutClass(tone: SurfaceTone): string {
  switch (tone) {
    case "good":
      return "border-line bg-success/70 text-primary"
    case "warn":
      return "border-line bg-warning/70 text-primary"
    case "bad":
      return "border-line bg-danger/70 text-primary"
    case "neutral":
      return "border-line bg-surface-1 text-primary"
  }
}

function collectFormFields(nodes: readonly SurfaceNode[]): string[] {
  const fields: string[] = []
  const visit = (list: readonly SurfaceNode[]) => {
    for (const node of list) {
      if (
        node.type === "TextField" ||
        node.type === "Choice" ||
        node.type === "Select" ||
        node.type === "Toggle" ||
        node.type === "Slider" ||
        node.type === "DateField"
      ) {
        fields.push(node.field)
      } else if (
        node.type === "Section" ||
        node.type === "Split" ||
        node.type === "Disclosure" ||
        node.type === "Form" ||
        node.type === "Modal"
      ) {
        visit(node.children)
      } else if (node.type === "Tabs") {
        for (const tab of node.items) visit(tab.children)
      }
    }
  }
  visit(nodes)
  return fields
}

// ── Render context ───────────────────────────────────────────────────────────

interface PendingConfirm {
  readonly target: string
  readonly action: SurfaceEventAction
  readonly formFields?: readonly string[]
  readonly extraValues?: Readonly<Record<string, unknown>>
}

interface SurfaceRenderCtx {
  readonly surface: SurfaceDocument
  readonly drafts: Readonly<Record<string, unknown>> | undefined
  readonly stepTicks: Readonly<Record<string, boolean>> | undefined
  readonly disabled: boolean
  readonly pendingTarget: string | null
  readonly copiedTarget: string | null
  readonly paletteSwatches: readonly string[]
  readonly readField: (field: string) => unknown
  readonly writeField: (field: string, value: unknown) => void
  readonly toggleStep: (stepKey: string, currentDone: boolean) => boolean
  readonly onAction: (
    target: string,
    action: SurfaceAction,
    formFields?: readonly string[],
    extraValues?: Readonly<Record<string, unknown>>,
  ) => void
}

// ── Specialized interactive node views ───────────────────────────────────────

function SurfaceTableNode({
  node,
  ctx,
}: {
  readonly node: Extract<SurfaceNode, { type: "Table" }>
  readonly ctx: SurfaceRenderCtx
}) {
  const [query, setQuery] = useState("")
  const rows = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.rows) ?? []
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((row) =>
      row.some((cell) => (typeof cell === "string" ? cell : cell.text).toLowerCase().includes(q)),
    )
  }, [rows, query])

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
                placeholder="Filter..."
                className="h-7 rounded-md border border-line bg-fill-field pl-7 pr-2.5 text-caption text-primary placeholder:text-secondary focus:border-fill-accent focus:outline-none"
              />
            </label>
          ) : null}
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full border-collapse text-left text-footnote">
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
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, node.columns.length)} className="px-3 py-4 text-center text-caption text-secondary">
                  No matching rows
                </td>
              </tr>
            ) : (
              filtered.map((row, rowIdx) => (
                <tr key={rowIdx} className="border-b border-hairline last:border-b-0 hover:bg-fill-ghost-hover/40">
                  {row.map((cell, cellIdx) => {
                    const text = typeof cell === "string" ? cell : cell.text
                    const url = typeof cell === "string" ? undefined : safeHref(cell.url)
                    const tone = typeof cell === "string" ? undefined : cell.tone
                    const align = node.columns[cellIdx]?.align
                    return (
                      <td
                        key={cellIdx}
                        className={cn(
                          "px-3 py-2 text-primary",
                          align === "end" && "text-right tabular-nums",
                          tone && toneTextClass(tone),
                        )}
                      >
                        {url ? (
                          <a href={url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                            {text}
                          </a>
                        ) : (
                          text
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

function SurfaceListNode({
  node,
  ctx,
}: {
  readonly node: Extract<SurfaceNode, { type: "List" }>
  readonly ctx: SurfaceRenderCtx
}) {
  const [query, setQuery] = useState("")
  const items = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.items) ?? []
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.detail?.toLowerCase().includes(q) ?? false) ||
        (item.value?.toLowerCase().includes(q) ?? false),
    )
  }, [items, query])

  return (
    <div className="flex flex-col gap-2">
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
                placeholder="Search..."
                className="h-7 rounded-md border border-line bg-fill-field pl-7 pr-2.5 text-caption text-primary placeholder:text-secondary focus:border-fill-accent focus:outline-none"
              />
            </label>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-col divide-y divide-hairline rounded-lg border border-line bg-surface-1/50">
        {filtered.map((item, idx) => {
          const href = item.url ? safeHref(item.url) : undefined
          const targetId = `${node.id}:${idx}`
          const rowContent = (
            <div className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="truncate text-footnote font-medium text-primary">{item.label}</span>
                  {item.tag ? (
                    <span className={cn("shrink-0 rounded-full px-2 py-0.25 text-2xs font-medium", toneBadgeClass(item.tone))}>
                      {item.tag}
                    </span>
                  ) : null}
                </div>
                {item.detail ? <span className="truncate text-caption text-secondary">{item.detail}</span> : null}
              </div>
              {item.value ? (
                <span className={cn("shrink-0 text-footnote font-medium tabular-nums", item.tone ? toneTextClass(item.tone) : "text-primary")}>
                  {item.value}
                </span>
              ) : null}
            </div>
          )

          if (item.action) {
            const action = item.action
            return (
              <button
                key={idx}
                type="button"
                disabled={ctx.disabled}
                onClick={() => ctx.onAction(targetId, action)}
                className="w-full cursor-pointer transition-colors hover:bg-fill-ghost-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {rowContent}
              </button>
            )
          }
          if (href) {
            return (
              <a
                key={idx}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="block transition-colors hover:bg-fill-ghost-hover"
              >
                {rowContent}
              </a>
            )
          }
          return <div key={idx}>{rowContent}</div>
        })}
      </div>
    </div>
  )
}

function SurfaceTabsNode({
  node,
  ctx,
}: {
  readonly node: Extract<SurfaceNode, { type: "Tabs" }>
  readonly ctx: SurfaceRenderCtx
}) {
  const [localTab, setLocalTab] = useState(node.items[0]?.id ?? "")
  const bound = node.field ? ctx.readField(node.field) : undefined
  const activeId = typeof bound === "string" && bound.length > 0 ? bound : localTab || (node.items[0]?.id ?? "")
  const activeTab = node.items.find((t) => t.id === activeId) ?? node.items[0]

  const select = (id: string) => {
    setLocalTab(id)
    if (node.field) ctx.writeField(node.field, id)
  }

  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" className="flex flex-wrap items-center gap-1 rounded-lg bg-fill-control p-1">
        {node.items.map((tab) => {
          const selected = tab.id === activeTab?.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => select(tab.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-caption font-medium transition-colors cursor-pointer",
                selected ? "bg-surface-panel text-primary shadow-sm" : "text-secondary hover:text-primary",
              )}
            >
              <span>{tab.label}</span>
              {tab.badge ? (
                <span className="rounded-full bg-fill-ghost-hover px-1.5 text-2xs text-secondary">{tab.badge}</span>
              ) : null}
            </button>
          )
        })}
      </div>
      {activeTab ? (
        <div role="tabpanel" className="flex flex-col gap-3">
          {activeTab.children.map((child) => (
            <SurfaceNodeView key={child.id} node={child} ctx={ctx} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function SurfaceDisclosureNode({
  node,
  ctx,
}: {
  readonly node: Extract<SurfaceNode, { type: "Disclosure" }>
  readonly ctx: SurfaceRenderCtx
}) {
  const [open, setOpen] = useState(Boolean(node.defaultOpen))
  return (
    <div className="rounded-lg border border-line bg-surface-1/50">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-fill-ghost-hover"
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-footnote font-medium text-primary">{node.title}</span>
          {node.subtitle ? <span className="text-caption text-secondary">{node.subtitle}</span> : null}
        </div>
        {open ? <ChevronDown className="size-4 shrink-0 text-secondary" /> : <ChevronRight className="size-4 shrink-0 text-secondary" />}
      </button>
      {open ? (
        <div className="flex flex-col gap-3 border-t border-hairline px-3 py-3">
          {node.children.map((child) => (
            <SurfaceNodeView key={child.id} node={child} ctx={ctx} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function SurfaceModalNode({
  node,
  ctx,
}: {
  readonly node: Extract<SurfaceNode, { type: "Modal" }>
  readonly ctx: SurfaceRenderCtx
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        disabled={ctx.disabled}
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex h-8 w-fit cursor-pointer items-center rounded-md px-3 text-footnote font-medium transition-colors disabled:opacity-50",
          node.emphasis === "primary"
            ? "bg-fill-accent text-on-accent hover:bg-fill-accent-hover"
            : "border border-line bg-fill-control text-primary hover:bg-fill-control-hover",
        )}
      >
        {node.triggerLabel}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={node.title}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 dialog-backdrop"
          onClick={() => setOpen(false)}
        >
          <div
            className="glass-dialog flex max-h-[85vh] w-full max-w-lg flex-col gap-3 overflow-y-auto border border-line p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <h4 className="text-body font-semibold text-primary">{node.title}</h4>
                {node.description ? <p className="text-caption text-secondary">{node.description}</p> : null}
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-secondary hover:bg-fill-ghost-hover hover:text-primary"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="flex flex-col gap-3">
              {node.children.map((child) => (
                <SurfaceNodeView key={child.id} node={child} ctx={ctx} />
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}

// ── Lowercase / shorthand node runtime adapter ───────────────────────────────
// Supports compact lowercase layout nodes (`stack`, `row`, `text`, `metric`, `badge`,
// `divider`, `button`, `input`, `checklist`, `table`, `chart`, `sketch`) alongside
// canonical `@tock/protocol/surface` PascalCase `SurfaceNode`s.

function renderExtendedLowercaseNode(raw: Record<string, unknown>, ctx: SurfaceRenderCtx): ReactNode {
  const kind = typeof raw.type === "string" ? raw.type : ""
  const id = typeof raw.id === "string" ? raw.id : "node"
  const children = Array.isArray(raw.children) ? (raw.children as SurfaceNode[]) : []

  switch (kind) {
    case "stack":
      return (
        <div className="flex min-w-0 flex-col gap-3">
          {children.map((child, idx) => (
            <SurfaceNodeView key={child.id ?? `${id}-${idx}`} node={child} ctx={ctx} />
          ))}
        </div>
      )
    case "row":
      return (
        <div className="flex min-w-0 flex-row flex-wrap items-center gap-3">
          {children.map((child, idx) => (
            <SurfaceNodeView key={child.id ?? `${id}-${idx}`} node={child} ctx={ctx} />
          ))}
        </div>
      )
    case "text": {
      const text = typeof raw.text === "string" ? raw.text : typeof raw.value === "string" ? raw.value : ""
      return <p className="text-footnote leading-relaxed text-primary">{text}</p>
    }
    case "metric": {
      const label = typeof raw.label === "string" ? raw.label : "Metric"
      const value = typeof raw.value === "string" || typeof raw.value === "number" ? String(raw.value) : "—"
      const detail = typeof raw.detail === "string" ? raw.detail : undefined
      const tone = typeof raw.tone === "string" ? (raw.tone as SurfaceTone) : undefined
      return (
        <div className="flex flex-col gap-0.5 rounded-lg border border-hairline bg-surface-1/70 px-3 py-2">
          <span className="text-caption text-secondary">{label}</span>
          <span className={cn("text-heading font-semibold tabular-nums text-primary", tone && toneTextClass(tone))}>
            {value}
          </span>
          {detail ? <span className="text-caption text-secondary">{detail}</span> : null}
        </div>
      )
    }
    case "badge": {
      const label = typeof raw.label === "string" ? raw.label : typeof raw.text === "string" ? raw.text : ""
      const tone = typeof raw.tone === "string" ? (raw.tone as SurfaceTone) : undefined
      return (
        <span className={cn("inline-flex w-fit items-center rounded-full px-2 py-0.5 text-caption font-medium", toneBadgeClass(tone))}>
          {label}
        </span>
      )
    }
    case "divider":
      return <hr className="border-0 border-t border-line" />
    case "button": {
      const label = typeof raw.label === "string" ? raw.label : "Action"
      const action: SurfaceAction = isRecord(raw.action)
        ? (raw.action as unknown as SurfaceAction)
        : { kind: "event", event: typeof raw.event === "string" ? raw.event : id }
      const pending = ctx.pendingTarget === id
      return (
        <button
          type="button"
          disabled={ctx.disabled || pending}
          onClick={() => ctx.onAction(id, action)}
          className="inline-flex h-8 w-fit cursor-pointer items-center gap-1.5 rounded-md bg-fill-accent px-3 text-footnote font-medium text-on-accent hover:bg-fill-accent-hover disabled:opacity-50"
        >
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
          <span>{label}</span>
        </button>
      )
    }
    case "input": {
      const field = typeof raw.field === "string" ? raw.field : id
      const label = typeof raw.label === "string" ? raw.label : ""
      const placeholder = typeof raw.placeholder === "string" ? raw.placeholder : undefined
      const val = ctx.readField(field)
      return (
        <label className="flex flex-col gap-1">
          {label ? <span className="text-caption font-medium text-secondary">{label}</span> : null}
          <input
            type="text"
            disabled={ctx.disabled}
            placeholder={placeholder}
            value={typeof val === "string" || typeof val === "number" ? String(val) : ""}
            onChange={(e) => ctx.writeField(field, e.target.value)}
            className="h-8 rounded-md border border-line bg-fill-field px-2.5 text-footnote text-primary placeholder:text-secondary focus:border-fill-accent focus:outline-none disabled:opacity-50"
          />
        </label>
      )
    }
    case "checklist": {
      const rawItems = Array.isArray(raw.items) ? raw.items : []
      return (
        <div className="flex flex-col divide-y divide-hairline rounded-lg border border-line bg-surface-1/50">
          {rawItems.map((entry, idx) => {
            if (!isRecord(entry)) return null
            const stepKey = `${id}:${idx}`
            const serverDone = Boolean(entry.checked ?? entry.done)
            const done = ctx.stepTicks && stepKey in ctx.stepTicks ? Boolean(ctx.stepTicks[stepKey]) : serverDone
            const label = typeof entry.label === "string" ? entry.label : `Item ${idx + 1}`
            return (
              <button
                key={stepKey}
                type="button"
                disabled={ctx.disabled}
                onClick={() => ctx.toggleStep(stepKey, done)}
                className="flex items-center gap-2.5 px-3 py-2 text-left hover:bg-fill-ghost-hover"
              >
                <span
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center rounded-checkbox border",
                    done ? "border-fill-accent bg-fill-accent text-on-accent" : "border-strong",
                  )}
                >
                  {done ? <Check className="size-3 stroke-[2.5]" /> : null}
                </span>
                <span className={cn("text-footnote", done ? "text-secondary line-through" : "text-primary")}>{label}</span>
              </button>
            )
          })}
        </div>
      )
    }
    case "table": {
      const cols = Array.isArray(raw.columns) ? raw.columns : []
      const rows = Array.isArray(raw.rows) ? raw.rows : []
      return (
        <SurfaceTableNode
          node={{
            id,
            type: "Table",
            title: typeof raw.title === "string" ? raw.title : undefined,
            columns: cols.map((c) =>
              typeof c === "string"
                ? { label: c }
                : isRecord(c)
                  ? { label: String(c.label ?? ""), align: c.align === "end" ? "end" : "start" }
                  : { label: "" },
            ),
            rows: rows as readonly (readonly (string | { readonly text: string })[])[],
          }}
          ctx={ctx}
        />
      )
    }
    case "chart": {
      const variant = (typeof raw.variant === "string" ? raw.variant : "bar") as ChartVariant
      const labels = Array.isArray(raw.labels) ? raw.labels.map(String) : []
      const series = Array.isArray(raw.series) ? (raw.series as ChartSeries[]) : []
      return (
        <OpenUIChart
          variant={variant}
          title={typeof raw.title === "string" ? raw.title : undefined}
          labels={labels}
          series={series}
          unit={typeof raw.unit === "string" ? raw.unit : undefined}
          palette={ctx.surface.palette}
        />
      )
    }
    case "sketch": {
      const elements = Array.isArray(raw.elements) ? (raw.elements as SketchElement[]) : []
      return (
        <SurfaceSketch
          title={typeof raw.title === "string" ? raw.title : undefined}
          width={typeof raw.width === "number" ? raw.width : undefined}
          height={typeof raw.height === "number" ? raw.height : undefined}
          elements={elements}
          calloutText={typeof raw.text === "string" ? raw.text : undefined}
          palette={ctx.surface.palette}
        />
      )
    }
    default:
      return null
  }
}

// ── Canonical SurfaceNode dispatcher ─────────────────────────────────────────

function SurfaceNodeView({
  node,
  ctx,
}: {
  readonly node: SurfaceNode
  readonly ctx: SurfaceRenderCtx
}): ReactNode {
  if (!evaluateCondition(node.visibleWhen, ctx.surface, ctx.drafts)) return null

  switch (node.type) {
    case "Stats": {
      const items = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.items) ?? []
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {items.map((item, idx) => {
            const value = resolveSurfaceBindable(ctx.surface, ctx.drafts, item.value) ?? "—"
            const detail = resolveSurfaceBindable(ctx.surface, ctx.drafts, item.detail)
            return (
              <div
                key={idx}
                className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-hairline bg-surface-1/70 px-3 py-2.5"
              >
                <span className="truncate text-caption text-secondary">{item.label}</span>
                <span className={cn("truncate text-heading font-semibold tabular-nums text-primary", item.tone && toneTextClass(item.tone))}>
                  {value}
                </span>
                {detail ? <span className="truncate text-caption text-secondary">{detail}</span> : null}
                {item.hint ? <span className="truncate text-2xs text-secondary/80">{item.hint}</span> : null}
              </div>
            )
          })}
        </div>
      )
    }

    case "Chart": {
      const labels = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.labels) ?? []
      const series = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.series) ?? []
      const palette = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.palette) ?? ctx.surface.palette
      return (
        <OpenUIChart
          variant={node.variant}
          title={node.title}
          labels={labels}
          series={series}
          unit={node.unit}
          palette={palette}
        />
      )
    }

    case "Breakdown": {
      const items = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.items) ?? []
      const total = items.reduce((sum, item) => sum + Math.max(0, item.value), 0) || 1
      return (
        <div className="flex flex-col gap-2">
          {node.title ? <h4 className="text-footnote font-semibold text-primary">{node.title}</h4> : null}
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-fill-control">
            {items.map((item, idx) => {
              const pct = (Math.max(0, item.value) / total) * 100
              const color = ctx.paletteSwatches[idx % ctx.paletteSwatches.length] ?? "var(--cds-fill-accent)"
              return (
                <div
                  key={idx}
                  style={{ width: `${pct}%`, backgroundColor: color }}
                  title={`${item.label}: ${item.value}${node.unit ? ` ${node.unit}` : ""}`}
                />
              )
            })}
          </div>
          <div className="flex flex-col gap-1.5">
            {items.map((item, idx) => {
              const pct = Math.round((Math.max(0, item.value) / total) * 100)
              const color = ctx.paletteSwatches[idx % ctx.paletteSwatches.length] ?? "var(--cds-fill-accent)"
              return (
                <div key={idx} className="flex items-center justify-between gap-2 text-caption">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                    <span className="truncate text-primary">{item.label}</span>
                    {item.note ? <span className="truncate text-secondary">· {item.note}</span> : null}
                  </span>
                  <span className="shrink-0 tabular-nums text-secondary">
                    {item.value.toLocaleString()}
                    {node.unit ? ` ${node.unit}` : ""} ({pct}%)
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )
    }

    case "Diagram": {
      const source = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.source) ?? ""
      return (
        <div className="flex flex-col gap-1.5">
          {node.title ? <h4 className="text-footnote font-semibold text-primary">{node.title}</h4> : null}
          <pre className="overflow-x-auto rounded-lg border border-line bg-code p-3 font-mono text-caption text-secondary">
            <code>{source}</code>
          </pre>
        </div>
      )
    }

    case "Sketch": {
      const elements = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.elements) ?? []
      const palette = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.palette) ?? ctx.surface.palette
      return (
        <SurfaceSketch
          title={node.title}
          width={node.width}
          height={node.height}
          roughness={node.roughness}
          bowing={node.bowing}
          seed={node.seed}
          palette={palette}
          elements={elements}
        />
      )
    }

    case "List":
      return <SurfaceListNode node={node} ctx={ctx} />

    case "Table":
      return <SurfaceTableNode node={node} ctx={ctx} />

    case "Steps": {
      const items = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.items) ?? []
      return (
        <div className="flex flex-col divide-y divide-hairline rounded-lg border border-line bg-surface-1/50">
          {items.map((step, idx) => {
            const stepKey = `${node.id}:${idx}`
            const serverDone = step.state === "done"
            const isDone = ctx.stepTicks && stepKey in ctx.stepTicks ? Boolean(ctx.stepTicks[stepKey]) : serverDone
            const handleTick = () => {
              if (ctx.disabled) return
              const nextDone = ctx.toggleStep(stepKey, isDone)
              if (node.tick) {
                ctx.onAction(
                  stepKey,
                  { kind: "event", event: node.tick },
                  undefined,
                  { stepIndex: idx, label: step.label, done: nextDone },
                )
              }
            }
            return (
              <button
                key={stepKey}
                type="button"
                disabled={ctx.disabled}
                onClick={handleTick}
                className="flex w-full cursor-pointer items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-fill-ghost-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="mt-0.5 shrink-0">
                  {isDone ? (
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
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className={cn("text-footnote font-medium", isDone ? "text-secondary line-through" : "text-primary")}>
                    {step.label}
                  </span>
                  {step.detail ? <span className="text-caption text-secondary">{step.detail}</span> : null}
                </span>
              </button>
            )
          })}
        </div>
      )
    }

    case "Progress": {
      const rawVal = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.value)
      const detail = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.detail)
      const state = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.state) ?? "active"
      const pct = typeof rawVal === "number" ? Math.max(0, Math.min(100, rawVal)) : undefined
      const barTone =
        state === "done" ? "bg-fill-success" : state === "failed" ? "bg-fill-danger" : "bg-fill-accent"
      return (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-caption">
            <span className="font-medium text-primary">{node.label}</span>
            <span className="tabular-nums text-secondary">
              {detail ?? (pct !== undefined ? `${Math.round(pct)}%` : "")}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-fill-control">
            <div
              className={cn("h-full rounded-full transition-all", barTone, pct === undefined && "w-1/2 animate-pulse")}
              style={pct !== undefined ? { width: `${pct}%` } : undefined}
            />
          </div>
        </div>
      )
    }

    case "Callout": {
      const text = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.text) ?? ""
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
            <p className="text-footnote text-secondary">{text}</p>
          </div>
        </div>
      )
    }

    case "Code": {
      const code = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.code) ?? ""
      const copied = ctx.copiedTarget === node.id
      return (
        <div className="overflow-hidden rounded-lg border border-line bg-code">
          <div className="flex items-center justify-between border-b border-hairline px-3 py-1.5">
            <span className="font-mono text-2xs uppercase tracking-wider text-secondary">{node.language ?? "code"}</span>
            <button
              type="button"
              onClick={() => ctx.onAction(node.id, { kind: "copy", text: code })}
              className="inline-flex cursor-pointer items-center gap-1 rounded-sm px-1.5 py-0.5 text-2xs text-secondary hover:bg-fill-ghost-hover hover:text-primary"
            >
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
          <pre className="overflow-x-auto p-3 font-mono text-caption text-primary">
            <code>{code}</code>
          </pre>
        </div>
      )
    }

    case "Text": {
      const text = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.text) ?? ""
      const cls =
        node.role === "label"
          ? "text-caption font-medium text-secondary"
          : node.role === "subtle"
            ? "text-footnote text-secondary"
            : "text-footnote leading-relaxed text-primary"
      return <p className={cls}>{text}</p>
    }

    case "Media": {
      const rawSrc = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.src)
      const href = safeHref(rawSrc)
      if (!href) return null
      return (
        <figure className="flex flex-col gap-1.5">
          <img
            src={href}
            alt={node.alt}
            loading="lazy"
            className="max-h-96 w-full rounded-lg border border-line object-contain bg-surface-1"
          />
          {node.caption ? <figcaption className="text-caption text-secondary">{node.caption}</figcaption> : null}
        </figure>
      )
    }

    case "Section":
      return (
        <div className="flex min-w-0 flex-col gap-2.5">
          {node.title ? <h4 className="text-footnote font-semibold text-primary">{node.title}</h4> : null}
          {node.children.map((child) => (
            <SurfaceNodeView key={child.id} node={child} ctx={ctx} />
          ))}
        </div>
      )

    case "Split":
      return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <SurfaceNodeView node={node.children[0]} ctx={ctx} />
          </div>
          <div className="min-w-0">
            <SurfaceNodeView node={node.children[1]} ctx={ctx} />
          </div>
        </div>
      )

    case "Tabs":
      return <SurfaceTabsNode node={node} ctx={ctx} />

    case "Disclosure":
      return <SurfaceDisclosureNode node={node} ctx={ctx} />

    case "Modal":
      return <SurfaceModalNode node={node} ctx={ctx} />

    case "Form": {
      const fields = collectFormFields(node.children)
      const submitTarget = `${node.id}:submit`
      const pending = ctx.pendingTarget === submitTarget
      const handleSubmit = (e: FormEvent) => {
        e.preventDefault()
        ctx.onAction(submitTarget, node.submit.action, fields)
      }
      return (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 rounded-lg border border-line bg-surface-1/50 p-3">
          {node.title ? <h4 className="text-footnote font-semibold text-primary">{node.title}</h4> : null}
          <div className="flex flex-col gap-2.5">
            {node.children.map((child) => (
              <SurfaceNodeView key={child.id} node={child} ctx={ctx} />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {node.secondary ? (
              <button
                type="button"
                disabled={ctx.disabled}
                onClick={() => ctx.onAction(`${node.id}:secondary`, node.secondary!.action, fields)}
                className="inline-flex h-8 cursor-pointer items-center rounded-md border border-line bg-fill-control px-3 text-footnote font-medium text-primary hover:bg-fill-control-hover disabled:opacity-50"
              >
                {node.secondary.label}
              </button>
            ) : null}
            <button
              type="submit"
              disabled={ctx.disabled || pending}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-fill-accent px-3 text-footnote font-medium text-on-accent hover:bg-fill-accent-hover disabled:opacity-50"
            >
              {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
              <span>{node.submit.label}</span>
            </button>
          </div>
        </form>
      )
    }

    case "TextField": {
      const val = ctx.readField(node.field)
      const strVal = typeof val === "string" || typeof val === "number" ? String(val) : ""
      return (
        <label className="flex flex-col gap-1">
          <span className="text-caption font-medium text-secondary">
            {node.label}
            {node.required ? <span className="ml-0.5 text-danger">*</span> : null}
          </span>
          {node.multiline ? (
            <textarea
              rows={3}
              disabled={ctx.disabled}
              required={node.required}
              maxLength={node.max}
              placeholder={node.placeholder}
              value={strVal}
              onChange={(e) => ctx.writeField(node.field, e.target.value)}
              className="w-full rounded-md border border-line bg-fill-field px-2.5 py-1.5 text-footnote text-primary placeholder:text-secondary focus:border-fill-accent focus:outline-none disabled:opacity-50"
            />
          ) : (
            <input
              type={node.inputKind ?? "text"}
              disabled={ctx.disabled}
              required={node.required}
              maxLength={node.max}
              placeholder={node.placeholder}
              value={strVal}
              onChange={(e) =>
                ctx.writeField(
                  node.field,
                  node.inputKind === "number" && e.target.value !== "" ? Number(e.target.value) : e.target.value,
                )
              }
              className="h-8 w-full rounded-md border border-line bg-fill-field px-2.5 text-footnote text-primary placeholder:text-secondary focus:border-fill-accent focus:outline-none disabled:opacity-50"
            />
          )}
        </label>
      )
    }

    case "Choice": {
      const options: readonly ChoiceOption[] = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.options) ?? []
      const rawVal = ctx.readField(node.field)
      const selected = new Set(
        Array.isArray(rawVal) ? rawVal.map(String) : typeof rawVal === "string" && rawVal ? [rawVal] : [],
      )
      const toggle = (value: string) => {
        if (ctx.disabled) return
        if (node.multiple) {
          const next = new Set(selected)
          if (next.has(value)) next.delete(value)
          else next.add(value)
          ctx.writeField(node.field, [...next])
        } else {
          ctx.writeField(node.field, value)
        }
      }
      return (
        <div className="flex flex-col gap-1.5">
          <span className="text-caption font-medium text-secondary">
            {node.label}
            {node.required ? <span className="ml-0.5 text-danger">*</span> : null}
          </span>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {options.map((opt) => {
              const active = selected.has(opt.value)
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={ctx.disabled}
                  aria-pressed={active}
                  onClick={() => toggle(opt.value)}
                  className={cn(
                    "flex cursor-pointer flex-col gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-50",
                    active
                      ? "border-fill-accent bg-accent-muted text-primary"
                      : "border-line bg-surface-1/60 text-primary hover:bg-fill-ghost-hover",
                  )}
                >
                  <span className="text-footnote font-medium">{opt.label}</span>
                  {opt.detail ? <span className="text-caption text-secondary">{opt.detail}</span> : null}
                </button>
              )
            })}
          </div>
        </div>
      )
    }

    case "Select": {
      const options: readonly ChoiceOption[] = resolveSurfaceBindable(ctx.surface, ctx.drafts, node.options) ?? []
      const rawVal = ctx.readField(node.field)
      return (
        <label className="flex flex-col gap-1">
          <span className="text-caption font-medium text-secondary">
            {node.label}
            {node.required ? <span className="ml-0.5 text-danger">*</span> : null}
          </span>
          <select
            disabled={ctx.disabled}
            required={node.required}
            value={typeof rawVal === "string" ? rawVal : ""}
            onChange={(e) => ctx.writeField(node.field, e.target.value)}
            className="h-8 w-full rounded-md border border-line bg-fill-field px-2.5 text-footnote text-primary focus:border-fill-accent focus:outline-none disabled:opacity-50"
          >
            <option value="">{node.placeholder ?? "Select..."}</option>
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      )
    }

    case "Toggle": {
      const on = Boolean(ctx.readField(node.field))
      return (
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-footnote text-primary">{node.label}</span>
            {node.detail ? <span className="text-caption text-secondary">{node.detail}</span> : null}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            disabled={ctx.disabled}
            onClick={() => ctx.writeField(node.field, !on)}
            className={cn(
              "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50",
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
        </div>
      )
    }

    case "Slider": {
      const rawVal = ctx.readField(node.field)
      const numVal = typeof rawVal === "number" && Number.isFinite(rawVal) ? rawVal : node.min
      return (
        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-caption">
            <span className="font-medium text-secondary">{node.label}</span>
            <span className="tabular-nums text-primary">
              {numVal}
              {node.unit ? ` ${node.unit}` : ""}
            </span>
          </div>
          <input
            type="range"
            disabled={ctx.disabled}
            min={node.min}
            max={node.max}
            step={node.step ?? 1}
            value={numVal}
            onChange={(e) => ctx.writeField(node.field, Number(e.target.value))}
            className="w-full accent-(--cds-fill-accent)"
          />
        </label>
      )
    }

    case "DateField": {
      const rawVal = ctx.readField(node.field)
      return (
        <label className="flex flex-col gap-1">
          <span className="text-caption font-medium text-secondary">
            {node.label}
            {node.required ? <span className="ml-0.5 text-danger">*</span> : null}
          </span>
          <input
            type={node.time ? "datetime-local" : "date"}
            disabled={ctx.disabled}
            required={node.required}
            value={typeof rawVal === "string" ? rawVal : ""}
            onChange={(e) => ctx.writeField(node.field, e.target.value)}
            className="h-8 w-full rounded-md border border-line bg-fill-field px-2.5 text-footnote text-primary focus:border-fill-accent focus:outline-none disabled:opacity-50"
          />
        </label>
      )
    }

    case "Actions":
      return (
        <div className="flex flex-wrap items-center gap-2">
          {node.items.map((item, idx) => {
            const targetId = `${node.id}:${idx}`
            const pending = ctx.pendingTarget === targetId
            const copied = ctx.copiedTarget === targetId
            return (
              <button
                key={targetId}
                type="button"
                disabled={ctx.disabled || pending}
                onClick={() => ctx.onAction(targetId, item.action)}
                className={cn(
                  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 text-footnote font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                  item.emphasis === "primary"
                    ? "bg-fill-accent text-on-accent hover:bg-fill-accent-hover"
                    : item.emphasis === "quiet"
                      ? "bg-transparent text-secondary hover:bg-fill-ghost-hover hover:text-primary"
                      : "border border-line bg-fill-control text-primary hover:bg-fill-control-hover",
                )}
              >
                {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
                <span>{copied ? "Copied" : item.label}</span>
                {item.action.kind === "link" ? <ExternalLink className="size-3.5 opacity-75" /> : null}
                {item.action.kind === "copy" ? (
                  copied ? <Check className="size-3.5" /> : <Copy className="size-3.5 opacity-75" />
                ) : null}
              </button>
            )
          })}
        </div>
      )

    default: {
      // Allow lowercase/extended layout nodes gracefully if provided at runtime
      return renderExtendedLowercaseNode(node as unknown as Record<string, unknown>, ctx)
    }
  }
}

// ── Public SurfaceCard component ─────────────────────────────────────────────

export interface SurfaceCardProps {
  readonly sessionId: string
  readonly surface: SurfaceDocument
  readonly onSend?: (text: string) => void
  readonly className?: string
}

export function SurfaceCard({ sessionId, surface, onSend, className }: SurfaceCardProps) {
  const liveSurface = useSurfaceStore((s) => s.surfaces[surface.id])
  const current = liveSurface && liveSurface.version >= surface.version ? liveSurface : surface

  const drafts = useSurfaceStore((s) => s.drafts[current.id])
  const stepTicks = useSurfaceStore((s) => s.stepTicks[current.id])
  const pendingTarget = useSurfaceStore((s) => s.pendingTargets[current.id] ?? null)
  const storeError = useSurfaceStore((s) => s.errors[current.id] ?? null)

  const setDraftValue = useSurfaceStore((s) => s.setDraftValue)
  const toggleStepTick = useSurfaceStore((s) => s.toggleStepTick)
  const dispatchAction = useSurfaceStore((s) => s.dispatchAction)
  const clearError = useSurfaceStore((s) => s.clearError)

  const [confirming, setConfirming] = useState<PendingConfirm | null>(null)
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  const disabled = current.status === "closed"
  const activeError = localError ?? storeError

  const paletteSwatches = useMemo(() => {
    const scheme: "light" | "dark" =
      typeof document !== "undefined" && document.documentElement.classList.contains("light") ? "light" : "dark"
    return resolveVizPalette(current.palette as SurfacePalette | undefined, scheme, [])
  }, [current.palette])

  const readField = (field: string): unknown => {
    if (drafts && field in drafts && drafts[field] !== undefined) return drafts[field]
    return getPointer(current.data, field)
  }

  const executeEvent = async (
    target: string,
    action: SurfaceEventAction,
    formFields?: readonly string[],
    extraValues?: Readonly<Record<string, unknown>>,
  ) => {
    setConfirming(null)
    setLocalError(null)
    await dispatchAction({
      sessionId,
      surface: current,
      target,
      fields: action.fields ?? formFields,
      extraValues,
    })
  }

  const handleAction = (
    target: string,
    action: SurfaceAction,
    formFields?: readonly string[],
    extraValues?: Readonly<Record<string, unknown>>,
  ) => {
    setLocalError(null)
    if (action.kind === "copy") {
      void navigator.clipboard?.writeText(action.text).then(
        () => {
          setCopiedTarget(target)
          setTimeout(() => {
            setCopiedTarget((cur) => (cur === target ? null : cur))
          }, 1500)
        },
        () => setLocalError("Couldn't copy text to clipboard."),
      )
      return
    }
    if (action.kind === "link") {
      const safe = safeHref(action.url)
      if (safe) window.open(safe, "_blank", "noopener,noreferrer")
      else setLocalError("That link can't be opened.")
      return
    }
    if (disabled) return
    if (action.kind === "set") {
      setDraftValue(current.id, action.path, action.value)
      return
    }
    if (action.kind === "toggle") {
      const cur = Boolean(readField(action.path))
      setDraftValue(current.id, action.path, !cur)
      return
    }
    if (action.kind === "say") {
      onSend?.(action.text)
      return
    }
    if (action.confirm) {
      setConfirming({ target, action, formFields, extraValues })
      return
    }
    void executeEvent(target, action, formFields, extraValues)
  }

  const ctx: SurfaceRenderCtx = {
    surface: current,
    drafts,
    stepTicks,
    disabled,
    pendingTarget,
    copiedTarget,
    paletteSwatches,
    readField,
    writeField: (field, value) => setDraftValue(current.id, field, value),
    toggleStep: (stepKey, currentDone) => toggleStepTick(current.id, stepKey, currentDone),
    onAction: handleAction,
  }

  const accent1 = paletteSwatches[0] ?? "var(--cds-fill-accent)"
  const accent2 = paletteSwatches[1] ?? accent1
  const accent3 = paletteSwatches[2] ?? accent1

  return (
    <section
      className={cn(
        "tk-viz-in flex w-full max-w-190 min-w-0 flex-col gap-3 rounded-card border border-line bg-surface-panel p-4 shadow-sm",
        className,
      )}
      data-surface-id={current.id}
      data-surface-version={current.version}
      data-surface-streaming={current.streaming ? "true" : undefined}
    >
      {current.title || current.status === "closed" || current.streaming ? (
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
              <span className="size-2 rounded-full" style={{ backgroundColor: accent1 }} />
              <span className="size-2 rounded-full opacity-80" style={{ backgroundColor: accent2 }} />
              <span className="size-2 rounded-full opacity-60" style={{ backgroundColor: accent3 }} />
            </span>
            {current.title ? (
              <h3 className="truncate text-body font-semibold tracking-tight text-primary">{current.title}</h3>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {current.streaming ? (
              <span className="tk-shim rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-caption font-medium">
                Live
              </span>
            ) : null}
            {current.status === "closed" ? (
              <span className="rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-caption text-secondary">Closed</span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col gap-3">
        {current.layout.map((node, idx) => (
          <div key={node.id ?? `node-${idx}`} className="min-w-0 max-w-full">
            <SurfaceNodeView node={node} ctx={ctx} />
          </div>
        ))}
      </div>

      {current.streaming && (current.pendingTail || current.layout.length === 0) ? (
        <div className="flex flex-col gap-2 rounded-lg bg-surface-1 p-3">
          <div className="h-3.5 w-32 animate-pulse rounded-sm bg-fill-control" />
          <div className="h-20 w-full animate-pulse rounded-md bg-fill-control" />
        </div>
      ) : null}

      {confirming ? (
        <div
          role="status"
          aria-live="assertive"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-warning/70 px-3 py-2 text-footnote text-primary"
        >
          <span>{confirming.action.confirm}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="inline-flex h-7 cursor-pointer items-center rounded-md border border-line bg-surface-panel px-2.5 text-caption font-medium text-primary hover:bg-fill-ghost-hover"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() =>
                void executeEvent(
                  confirming.target,
                  confirming.action,
                  confirming.formFields,
                  confirming.extraValues,
                )
              }
              className="inline-flex h-7 cursor-pointer items-center rounded-md bg-fill-accent px-2.5 text-caption font-medium text-on-accent hover:bg-fill-accent-hover"
            >
              Confirm
            </button>
          </div>
        </div>
      ) : null}

      {activeError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-line bg-danger/70 px-3 py-2 text-caption text-danger"
        >
          <span>{activeError}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => {
              setLocalError(null)
              clearError(current.id)
            }}
            className="rounded-sm p-0.5 hover:bg-fill-ghost-hover"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}
    </section>
  )
}
