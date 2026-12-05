/**
 * Native 0 ms interactive controls and visual adapters for Tock's Solid 2.0 OpenUI Engine.
 * Every control binds reactively to `$state` via `ctx.resolveField` and executes OpenUI actions
 * (`@Set`, `@Reset`, `@Copy`, `@OpenUrl`, `@ToAssistant`, `Action([...])`) locally without
 * server round-trips. Components receive a reactive `props.node` so `$state` updates never
 * unmount active inputs, tables, or ECharts instances.
 */
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { ElementNode } from "@tock/protocol/openui"
import {
  normalizePalette,
  toSketchElements,
  type BreakdownItem,
  type ChartSeries,
  type ChartVariant,
  type SurfacePalette,
} from "@tock/protocol/surface"
import { PeleDiagram } from "~/chat/diagram"
import { Button } from "~/components/ui/button"
import { Input, Textarea } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { Select } from "~/components/ui/select"
import { Slider } from "~/components/ui/slider"
import { Switch as UiSwitch } from "~/components/ui/switch"
import { cn } from "~/lib/utils"
import { SurfaceBreakdown, SurfaceChart } from "~/surface/chart"
import { SurfaceSketch } from "~/surface/sketch"
import {
  asElements,
  asNumber,
  asString,
  normalizeTone,
  safeHref,
  toneChip,
  toneText,
  type OpenUIRenderContext,
} from "./context"

const CHART_VARIANTS = new Set<ChartVariant>([
  "bar",
  "stacked-bar",
  "horizontal-bar",
  "line",
  "area",
  "stacked-area",
  "pie",
  "donut",
  "radial-bar",
  "radar",
  "scatter",
  "funnel",
  "gauge",
  "treemap",
  "sparkline",
])

function nodeKey(node: ElementNode): string {
  return node.componentId ?? node.statementId ?? node.typeName
}

function asItemRecords(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return []
    const rec = entry as Record<string, unknown>
    if (rec.type === "element" && typeof rec.props === "object" && rec.props !== null) {
      return [rec.props as Record<string, unknown>]
    }
    return [rec]
  })
}

function paletteOf(raw: unknown, fallback: SurfacePalette | undefined): SurfacePalette | undefined {
  return normalizePalette(raw) ?? fallback
}

// ── OptionCards (Video 2 tactile choice tiles bound to $state) ──

function OptionCardsView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const multiple = () => Boolean(props.node.props.multiple)
  const columns = () => asNumber(props.node.props.columns, 2)
  const items = createMemo(() => asItemRecords(props.node.props.items))
  const field = () =>
    props.ctx.resolveField<string | string[]>(
      nodeKey(props.node),
      "value",
      props.node.props.value,
      multiple() ? [] : "",
    )

  const selectedSet = createMemo(() => {
    const val = field().value
    if (Array.isArray(val)) return new Set(val.map(String))
    return typeof val === "string" && val ? new Set([val]) : new Set<string>()
  })

  const toggle = (val: string) => {
    if (!val) return
    const f = field()
    if (multiple()) {
      const cur = Array.isArray(f.value) ? f.value.map(String) : typeof f.value === "string" && f.value ? [f.value] : []
      const next = new Set(cur)
      if (next.has(val)) next.delete(val)
      else next.add(val)
      f.setValue([...next])
    } else {
      f.setValue(val)
    }
  }

  const listStyle = () => columns() === 1 && props.ctx.inCard()

  const gridClass = () => {
    const cols = columns()
    if (cols === 1) return listStyle() ? "flex flex-col" : "flex flex-col gap-2"
    if (cols >= 3) return "grid grid-cols-1 gap-2 sm:grid-cols-3"
    return "grid grid-cols-1 gap-2 sm:grid-cols-2"
  }

  return (
    <div class={gridClass()}>
      <For each={items()} keyed={false}>
        {(item) => {
          const val = () => asString(item().value)
          const title = () => asString(item().title) || asString(item().label) || val()
          const subtitle = () => asString(item().subtitle)
          const badge = () => asString(item().badge)
          const active = () => selectedSet().has(val())
          return (
            <Show
              when={listStyle()}
              fallback={
                <Button
                  type="button"
                  size="block"
                  variant="ghost"
                  aria-pressed={active() ? "true" : "false"}
                  onClick={() => toggle(val())}
                  class={cn(
                    "flex-col items-stretch gap-1 rounded-10 p-3 font-normal transition-colors duration-(--speed-feedback) ease-out-quint",
                    active()
                      ? "bg-surface-hover ring-1 ring-inset ring-(--surface-accent,var(--color-accent))"
                      : props.ctx.inCard()
                        ? "bg-wash-faint hover:bg-wash"
                        : "bg-surface-raised shadow-xs hover:bg-surface-hover",
                  )}
                >
                  <div class="flex w-full min-w-0 items-center justify-between gap-2">
                    <div class="flex min-w-0 items-center gap-2">
                      <span class="truncate text-sm font-medium text-fg-strong">{title()}</span>
                      <Show when={badge()}>
                        {(b) => (
                          <span class="shrink-0 rounded-rounded bg-wash px-1.5 py-0.5 text-2xs font-medium text-fg-muted">
                            {b()}
                          </span>
                        )}
                      </Show>
                    </div>
                    <span
                      class={cn(
                        "grid size-4 shrink-0 place-items-center rounded-rounded transition-colors duration-(--speed-feedback)",
                        active()
                          ? "bg-(--surface-accent,var(--color-accent)) text-accent-fg"
                          : "bg-wash",
                      )}
                      aria-hidden="true"
                    >
                      <Show when={active()}>
                        <Icon name="check" class="size-2.5 text-accent-fg" />
                      </Show>
                    </span>
                  </div>
                  <Show when={subtitle()}>
                    {(sub) => <span class="wrap-anywhere text-xs leading-snug text-fg-muted">{sub()}</span>}
                  </Show>
                </Button>
              }
            >
              <Button
                type="button"
                size="block"
                variant="ghost"
                aria-pressed={active() ? "true" : "false"}
                onClick={() => toggle(val())}
                class={cn(
                  "items-center justify-between gap-3 rounded-none border-b border-border-faint px-0 py-2.5 font-normal last:border-b-0 hover:bg-wash-faint" /* lint-border-ok: row separators inside an option list */,
                )}
              >
                <div class="flex min-w-0 items-center gap-2.5">
                  <span
                    class={cn(
                      "grid size-4 shrink-0 place-items-center rounded-rounded transition-colors duration-(--speed-feedback)",
                      active()
                        ? "bg-(--surface-accent,var(--color-accent)) text-accent-fg"
                        : "ring-1 ring-inset ring-fg-faint",
                    )}
                    aria-hidden="true"
                  >
                    <Show when={active()}>
                      <Icon name="check" class="size-2.5 text-accent-fg" />
                    </Show>
                  </span>
                  <div class="flex min-w-0 flex-col">
                    <span class={cn("truncate text-sm", active() ? "font-medium text-fg-strong" : "text-fg")}>{title()}</span>
                    <Show when={subtitle()}>
                      {(sub) => <span class="wrap-anywhere text-xs text-fg-muted">{sub()}</span>}
                    </Show>
                  </div>
                </div>
                <Show when={badge()}>
                  {(b) => (
                    <span class="shrink-0 rounded-rounded bg-wash px-1.5 py-0.5 text-2xs font-medium text-fg-muted">
                      {b()}
                    </span>
                  )}
                </Show>
              </Button>
            </Show>
          )
        }}
      </For>
    </div>
  )
}

// ── Chips (pill filters driving @Filter / @Sort in 0 ms) ──

function ChipsView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const multiple = () => Boolean(props.node.props.multiple)
  const items = createMemo(() => asItemRecords(props.node.props.items))
  const field = () =>
    props.ctx.resolveField<string | string[]>(
      nodeKey(props.node),
      "value",
      props.node.props.value,
      multiple() ? [] : "",
    )

  const selectedSet = createMemo(() => {
    const val = field().value
    if (Array.isArray(val)) return new Set(val.map(String))
    return typeof val === "string" && val ? new Set([val]) : new Set<string>()
  })

  const toggle = (val: string) => {
    if (!val) return
    const f = field()
    if (multiple()) {
      const cur = Array.isArray(f.value) ? f.value.map(String) : typeof f.value === "string" && f.value ? [f.value] : []
      const next = new Set(cur)
      if (next.has(val)) next.delete(val)
      else next.add(val)
      f.setValue([...next])
    } else {
      f.setValue(val)
    }
  }

  return (
    <div class="flex flex-wrap items-center gap-1.5">
      <For each={items()} keyed={false}>
        {(item) => {
          const val = () => asString(item().value)
          const label = () => asString(item().label) || val()
          const active = () => selectedSet().has(val())
          return (
            <Button
              type="button"
              size="sm-multiline"
              variant="ghost"
              aria-pressed={active() ? "true" : "false"}
              onClick={() => toggle(val())}
              class={cn(
                "min-h-6 rounded-rounded px-2.5 py-0.5 text-xs font-medium transition-colors duration-(--speed-feedback) ease-out-quint",
                active()
                  ? "bg-accent text-accent-fg hover:bg-accent-hover"
                  : props.ctx.inCard()
                    ? "bg-wash-faint text-fg-muted hover:bg-wash hover:text-fg"
                    : "bg-surface-raised text-fg-muted shadow-xs hover:bg-surface-hover hover:text-fg",
              )}
            >
              {label()}
            </Button>
          )
        }}
      </For>
    </div>
  )
}

// ── Button & Buttons ──

function ActionButtonView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const targetKey = () => `btn:${nodeKey(props.node)}`
  const copied = () => props.ctx.copiedTarget() === targetKey()
  const emphasis = () => asString(props.node.props.emphasis)
  const variant = () => (emphasis() === "primary" ? "default" : "secondary")
  return (
    <Button
      type="button"
      size="sm-multiline"
      variant={variant()}
      class={cn(emphasis() === "quiet" && "bg-wash-faint text-fg-muted hover:bg-wash hover:text-fg")}
      onClick={() => props.ctx.runAction(props.node.props.action, targetKey())}
    >
      <Show when={copied()} fallback={asString(props.node.props.label) || "Run"}>
        <Icon name="check" class="size-3.5" />
        <span>Copied</span>
      </Show>
    </Button>
  )
}

function ButtonsView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const items = createMemo(() => asElements(props.node.props.items))
  const hasPrimary = createMemo(() => items().some((item) => asString(item.props.emphasis) === "primary"))
  return (
    <div class={cn("flex flex-wrap items-center gap-2", props.ctx.inCard() && hasPrimary() && "justify-end")}>
      <For each={items()}>{(item) => <ActionButtonView node={item} ctx={props.ctx} />}</For>
    </div>
  )
}

// ── Reactive Inputs (TextField, Select, Toggle, Slider, DatePicker) ──

function TextFieldView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const label = () => asString(props.node.props.label)
  const placeholder = () => asString(props.node.props.placeholder)
  const multiline = () => Boolean(props.node.props.multiline)
  const field = () => props.ctx.resolveField<string | number>(nodeKey(props.node), "value", props.node.props.value, "")
  const [draft, setDraft] = createSignal(asString(field().value))
  const [focused, setFocused] = createSignal(false)

  createEffect(
    () => asString(field().value),
    (next) => {
      if (!focused()) setDraft(next)
    },
  )

  const onInput = (raw: string) => {
    setDraft(raw)
    const cur = field().value
    if (typeof cur === "number") {
      if (raw.trim() === "") {
        field().setValue("")
        return
      }
      const n = Number(raw)
      if (Number.isFinite(n)) field().setValue(n)
    } else {
      field().setValue(raw)
    }
  }

  const onBlur = () => {
    setFocused(false)
    setDraft(asString(field().value))
  }

  return (
    <div class="flex flex-col gap-1.5">
      <Show when={label()}>
        <span class="text-xs font-medium text-fg-muted">{label()}</span>
      </Show>
      <Show
        when={multiline()}
        fallback={
          <Input
            type="text"
            value={draft()}
            placeholder={placeholder()}
            aria-label={label() || "Input"}
            onFocus={() => setFocused(true)}
            onBlur={onBlur}
            onInput={(e) => onInput(e.currentTarget.value)}
          />
        }
      >
        <Textarea
          value={draft()}
          placeholder={placeholder()}
          aria-label={label() || "Input"}
          rows={3}
          onFocus={() => setFocused(true)}
          onBlur={onBlur}
          onInput={(e) => onInput(e.currentTarget.value)}
        />
      </Show>
    </div>
  )
}

function SelectView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const label = () => asString(props.node.props.label)
  const placeholder = () => asString(props.node.props.placeholder) || "Select…"
  const options = createMemo(() => {
    const raw = props.node.props.options
    if (!Array.isArray(raw)) return []
    return raw.flatMap((opt) => {
      if (typeof opt === "string" && opt.trim()) return [{ value: opt, label: opt }]
      if (typeof opt === "object" && opt !== null) {
        const rec = opt as Record<string, unknown>
        const value = asString(rec.value || rec.label)
        const optLabel = asString(rec.label || rec.value)
        if (value) return [{ value, label: optLabel || value }]
      }
      return []
    })
  })
  const field = () => props.ctx.resolveField<string>(nodeKey(props.node), "value", props.node.props.value, "")
  return (
    <div class="flex flex-col gap-1.5">
      <Show when={label()}>
        <span class="text-xs font-medium text-fg-muted">{label()}</span>
      </Show>
      <Select
        value={asString(field().value)}
        placeholder={placeholder()}
        label={label() || "Select"}
        options={options()}
        onValueChange={(next) => field().setValue(next)}
      />
    </div>
  )
}

function ToggleView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const label = () => asString(props.node.props.label)
  const detail = () => asString(props.node.props.detail)
  const field = () => props.ctx.resolveField<boolean>(nodeKey(props.node), "value", props.node.props.value, false)
  const checked = () => {
    const raw: unknown = field().value
    if (typeof raw === "boolean") return raw
    if (typeof raw === "string") return raw.toLowerCase() === "true" || raw === "1"
    return Boolean(raw)
  }
  return (
    <div
      class={cn(
        "flex items-center justify-between gap-3",
        props.ctx.inCard() ? "py-1" : "rounded-12 bg-surface-raised px-3.5 py-2.5 shadow-xs",
      )}
    >
      <div class="flex min-w-0 flex-col">
        <span class="text-sm font-medium text-fg-strong">{label()}</span>
        <Show when={detail()}>
          <span class="text-xs text-fg-muted">{detail()}</span>
        </Show>
      </div>
      <UiSwitch
        checked={checked()}
        label={label() || "Toggle"}
        onCheckedChange={(next) => field().setValue(Boolean(next))}
      />
    </div>
  )
}

function SliderView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const label = () => asString(props.node.props.label)
  const unit = () => asString(props.node.props.unit)
  const min = () => asNumber(props.node.props.min, 0)
  const max = () => Math.max(min() + 1, asNumber(props.node.props.max, 100))
  const step = () => Math.max(0.01, asNumber(props.node.props.step, 1))
  const field = () => props.ctx.resolveField<number>(nodeKey(props.node), "value", props.node.props.value, min())
  const val = () => Math.max(min(), Math.min(max(), asNumber(field().value, min())))
  return (
    <div
      class={cn(
        "flex flex-col gap-2",
        props.ctx.inCard() ? "py-0.5" : "rounded-12 bg-surface-raised px-3.5 py-3 shadow-xs",
      )}
    >
      <div class="flex items-baseline justify-between gap-2 text-xs">
        <span class="font-medium text-fg-muted">{label()}</span>
        <span class="font-mono font-semibold text-fg-strong tabular-nums">
          {unit() ? `${val()} ${unit()}` : String(val())}
        </span>
      </div>
      <Slider
        value={val()}
        min={min()}
        max={max()}
        step={step()}
        label={label() || "Slider"}
        onValueChange={(next) => field().setValue(next)}
      />
    </div>
  )
}

function DatePickerView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const label = () => asString(props.node.props.label)
  const field = () => props.ctx.resolveField<string>(nodeKey(props.node), "value", props.node.props.value, "")
  const dateValue = () => {
    const raw = asString(field().value).trim()
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw)
    return match ? match[1]! : raw
  }
  return (
    <div class="flex flex-col gap-1.5">
      <Show when={label()}>
        <span class="text-xs font-medium text-fg-muted">{label()}</span>
      </Show>
      <Input
        type="date"
        value={dateValue()}
        aria-label={label() || "Date"}
        onInput={(e) => field().setValue(e.currentTarget.value)}
      />
    </div>
  )
}

// ── EditableTable (inline editing updating $state in 0 ms) ──

interface EditableCol {
  readonly key: string
  readonly header: string
  readonly type: "text" | "number" | "select"
  readonly options: readonly string[]
}

function EditableCellInput(props: {
  type: "text" | "number"
  value: unknown
  label: string
  onCommit: (next: string | number) => void
}) {
  const [text, setText] = createSignal(asString(props.value))
  const [focused, setFocused] = createSignal(false)

  createEffect(
    () => asString(props.value),
    (next) => {
      if (!focused()) setText(next)
    },
  )

  return (
    <Input
      type="text"
      inputmode={props.type === "number" ? "decimal" : undefined}
      value={text()}
      aria-label={props.label}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false)
        if (props.type === "number") {
          const trimmed = text().trim()
          if (trimmed === "") {
            props.onCommit("")
            setText("")
            return
          }
          const parsed = Number(trimmed)
          if (Number.isFinite(parsed)) {
            setText(String(parsed))
            props.onCommit(parsed)
          } else {
            setText(asString(props.value))
          }
        } else {
          setText(asString(props.value))
        }
      }}
      onInput={(e) => {
        const raw = e.currentTarget.value
        setText(raw)
        if (props.type === "number") {
          if (raw.trim() === "") {
            props.onCommit("")
            return
          }
          const parsed = Number(raw)
          if (Number.isFinite(parsed)) props.onCommit(parsed)
        } else {
          props.onCommit(raw)
        }
      }}
      class={cn("h-7 bg-transparent px-2 text-xs shadow-none", props.type === "number" && "text-right font-mono tabular-nums")}
    />
  )
}

function EditableTableView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const title = () => asString(props.node.props.title)
  const columns = createMemo<readonly EditableCol[]>(() => {
    const raw = props.node.props.columns
    if (!Array.isArray(raw)) return []
    return raw.flatMap((c) => {
      if (typeof c !== "object" || c === null) return []
      const rec = c as Record<string, unknown>
      const key = asString(rec.key)
      if (!key) return []
      const colType = rec.type === "number" || rec.type === "select" ? rec.type : "text"
      const options = Array.isArray(rec.options) ? rec.options.map((o) => asString(o)).filter(Boolean) : []
      return [{ key, header: asString(rec.header) || key, type: colType, options }]
    })
  })

  const field = () =>
    props.ctx.resolveField<readonly Record<string, unknown>[]>(nodeKey(props.node), "rows", props.node.props.rows, [])
  const rows = createMemo(() => (Array.isArray(field().value) ? field().value : []))

  const updateCell = (rowIndex: number, colKey: string, nextVal: unknown) => {
    const nextRows = rows().map((row, idx) => (idx === rowIndex ? { ...row, [colKey]: nextVal } : row))
    field().setValue(nextRows)
  }

  const inCard = () => props.ctx.inCard()

  return (
    <div class={cn("flex flex-col gap-2", !inCard() && "rounded-16 bg-surface-raised p-4 shadow-xs")}>
      <Show when={title()}>
        <span class="text-xs font-medium text-fg-muted">{title()}</span>
      </Show>
      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-left text-xs">
          <thead>
            <tr /* lint-border-ok: header rule inside an editable data table */ class="border-b border-border-faint text-fg-muted">
              <For each={columns()} keyed={false}>
                {(col) => (
                  <th class={cn("px-2.5 py-2 font-medium first:pl-0 last:pr-0", col().type === "number" && "text-right")}>
                    {col().header}
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={rows()} keyed={false}>
              {(row, ri) => (
                <tr /* lint-border-ok: row separators inside an editable data table */ class="border-b border-border-faint last:border-b-0">
                  <For each={columns()} keyed={false}>
                    {(col) => (
                      <td class="px-1 py-1 first:pl-0 last:pr-0">
                        <Show
                          when={col().type === "select" && col().options.length > 0}
                          fallback={
                            <EditableCellInput
                              type={col().type === "number" ? "number" : "text"}
                              value={row()[col().key]}
                              label={`${col().header} row ${ri + 1}`}
                              onCommit={(val) => updateCell(ri, col().key, val)}
                            />
                          }
                        >
                          <Select
                            value={asString(row()[col().key])}
                            label={`${col().header} row ${ri + 1}`}
                            options={col().options.map((o) => ({ value: o, label: o }))}
                            onValueChange={(val) => updateCell(ri, col().key, val)}
                          />
                        </Show>
                      </td>
                    )}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <Show when={props.node.props.onSave}>
        <div class="flex justify-end">
          <Button
            type="button"
            size="sm"
            variant="default"
            onClick={() => props.ctx.runAction(props.node.props.onSave)}
          >
            {asString(props.node.props.saveLabel) || "Save changes"}
          </Button>
        </div>
      </Show>
    </div>
  )
}

// ── Sortable + Searchable Table ──

function TableView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const title = () => asString(props.node.props.title)
  const columns = createMemo(() => {
    const raw = props.node.props.columns
    if (!Array.isArray(raw)) return []
    return raw.map((c, i) => {
      if (typeof c === "string") return { label: c, align: "start" as const }
      if (typeof c === "object" && c !== null) {
        const rec = c as Record<string, unknown>
        return {
          label: asString(rec.label) || `Col ${i + 1}`,
          align: rec.align === "end" ? ("end" as const) : ("start" as const),
        }
      }
      return { label: `Col ${i + 1}`, align: "start" as const }
    })
  })

  const rawRows = createMemo<readonly (readonly unknown[])[]>(() => {
    const raw = props.node.props.rows
    if (!Array.isArray(raw)) return []
    return raw.filter(Array.isArray) as readonly (readonly unknown[])[]
  })

  const [sortCol, setSortCol] = createSignal<number | null>(null)
  const [sortDir, setSortDir] = createSignal<"asc" | "desc">("asc")
  const [query, setQuery] = createSignal("")
  const showSearch = () =>
    typeof props.node.props.searchable === "boolean" ? props.node.props.searchable : rawRows().length >= 6

  const cellText = (cell: unknown): string => {
    if (typeof cell === "object" && cell !== null) return asString((cell as Record<string, unknown>).text)
    return asString(cell)
  }

  const rows = createMemo(() => {
    const q = query().trim().toLowerCase()
    const filtered = q
      ? rawRows().filter((row) => row.some((cell) => cellText(cell).toLowerCase().includes(q)))
      : rawRows()
    const col = sortCol()
    if (col === null) return filtered
    const dir = sortDir() === "asc" ? 1 : -1
    const parseStrictNumber = (raw: string): number | null => {
      let s = raw.trim()
      if (!s || s === "—" || s === "-" || s.toLowerCase() === "n/a") return null
      let neg = false
      if (s.startsWith("(") && s.endsWith(")")) {
        neg = true
        s = s.slice(1, -1).trim()
      }
      s = s.replace(/^[€$£¥₹+\s]+/, "").replace(/[%\s]+$/, "").replaceAll(",", "")
      if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null
      const n = Number(s)
      if (!Number.isFinite(n)) return null
      return neg ? -Math.abs(n) : n
    }
    return [...filtered].sort((a, b) => {
      const sa = cellText(a[col]).trim()
      const sb = cellText(b[col]).trim()
      const aEmpty = !sa || sa === "—" || sa.toLowerCase() === "n/a"
      const bEmpty = !sb || sb === "—" || sb.toLowerCase() === "n/a"
      if (aEmpty && bEmpty) return 0
      if (aEmpty) return 1
      if (bEmpty) return -1
      const na = parseStrictNumber(sa)
      const nb = parseStrictNumber(sb)
      if (na !== null && nb !== null) return (na - nb) * dir
      return sa.localeCompare(sb) * dir
    })
  })

  const toggleSort = (idx: number) => {
    if (sortCol() === idx) {
      if (sortDir() === "asc") setSortDir("desc")
      else setSortCol(null)
    } else {
      setSortCol(idx)
      setSortDir("asc")
    }
  }

  const inCard = () => props.ctx.inCard()

  return (
    <div class={cn("flex flex-col gap-2", !inCard() && "rounded-16 bg-surface-raised p-4 shadow-xs")}>
      <Show when={title() || showSearch()}>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <Show when={title()} fallback={<span />}>
            <span class="text-xs font-medium text-fg-muted">{title()}</span>
          </Show>
          <Show when={showSearch()}>
            <Input
              type="search"
              value={query()}
              placeholder="Filter rows…"
              aria-label={`Filter ${title() || "table"}`}
              onInput={(e) => setQuery(e.currentTarget.value)}
              class="h-7 w-44 text-xs"
            />
          </Show>
        </div>
      </Show>
      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-left text-xs">
          <thead>
            <tr /* lint-border-ok: header rule inside a data table */ class="border-b border-border-faint text-fg-muted">
              <For each={columns()}>
                {(col, ci) => {
                  const sorted = () => sortCol() === ci()
                  return (
                    <th
                      aria-sort={sorted() ? (sortDir() === "asc" ? "ascending" : "descending") : "none"}
                      class={cn("px-3 py-2 font-medium first:pl-0 last:pr-0", col.align === "end" && "text-right")}
                    >
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost-muted"
                        onClick={() => toggleSort(ci())}
                        class={cn("h-5 gap-1 px-0 text-xs font-medium hover:bg-transparent hover:text-fg", col.align === "end" && "ml-auto")}
                      >
                        <span>{col.label}</span>
                        <Show when={sorted()}>
                          <Icon name={sortDir() === "asc" ? "caret-up" : "caret-down"} class="size-3" />
                        </Show>
                      </Button>
                    </th>
                  )
                }}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {(row) => (
                <tr /* lint-border-ok: row separators inside a data table */ class="border-b border-border-faint transition-colors duration-(--speed-feedback) last:border-b-0 hover:bg-wash-faint">
                  <For each={row}>
                    {(cell, ci) => {
                      const col = () => columns()[ci()]
                      const rec = () => (typeof cell === "object" && cell !== null ? (cell as Record<string, unknown>) : null)
                      const text = () => cellText(cell)
                      const tone = () => (rec() ? normalizeTone(rec()!.tone) : undefined)
                      const href = () => (rec() ? safeHref(rec()!.url) : undefined)
                      return (
                        <td
                          class={cn(
                            "px-3 py-2.5 text-sm text-fg tabular-nums first:pl-0 last:pr-0",
                            col()?.align === "end" && "text-right",
                            tone() && tone() !== "neutral" && toneText(tone()),
                          )}
                        >
                          <Show when={href()} fallback={text()}>
                            {(url) => (
                              <a
                                href={url()}
                                target="_blank"
                                rel="noopener noreferrer"
                                class="text-link underline-offset-2 hover:underline"
                              >
                                {text()}
                              </a>
                            )}
                          </Show>
                        </td>
                      )
                    }}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── ListBlock ──

function ListBlockView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const title = () => asString(props.node.props.title)
  const allItems = createMemo(() => asItemRecords(props.node.props.items))
  const [query, setQuery] = createSignal("")
  const showSearch = () =>
    typeof props.node.props.searchable === "boolean" ? props.node.props.searchable : allItems().length >= 6

  const items = createMemo(() => {
    const q = query().trim().toLowerCase()
    if (!q) return allItems()
    return allItems().filter(
      (item) =>
        asString(item.label).toLowerCase().includes(q) ||
        asString(item.detail).toLowerCase().includes(q) ||
        asString(item.tag).toLowerCase().includes(q) ||
        asString(item.value).toLowerCase().includes(q),
    )
  })

  return (
    <div class={cn("flex flex-col gap-1.5", !props.ctx.inCard() && "rounded-16 bg-surface-raised p-4 shadow-xs")}>
      <Show when={title() || showSearch()}>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <Show when={title()} fallback={<span />}>
            <span class="text-xs font-medium text-fg-muted">{title()}</span>
          </Show>
          <Show when={showSearch()}>
            <Input
              type="search"
              value={query()}
              placeholder="Filter items…"
              aria-label={`Filter ${title() || "list"}`}
              onInput={(e) => setQuery(e.currentTarget.value)}
              class="h-7 w-44 text-xs"
            />
          </Show>
        </div>
      </Show>
      <div class="flex flex-col">
        <For each={items()} keyed={false}>
          {(item) => {
            const label = () => asString(item().label)
            const detail = () => asString(item().detail)
            const tag = () => asString(item().tag)
            const value = () => asString(item().value)
            const tone = () => normalizeTone(item().tone)
            const href = () => safeHref(item().url)
            const action = () => item().action
            const rowClass =
              "flex w-full items-center justify-between gap-3 border-b border-border-faint py-2.5 text-left text-sm last:border-b-0 transition-colors duration-(--speed-feedback) ease-out-quint" /* lint-border-ok: row separators inside a unified list */
            const body = (
              <>
                <div class="flex min-w-0 flex-col">
                  <span class="truncate font-medium text-fg-strong">{label()}</span>
                  <Show when={detail()}>
                    <span class="truncate text-xs text-fg-muted">{detail()}</span>
                  </Show>
                </div>
                <div class="flex shrink-0 items-center gap-2">
                  <Show when={tag()}>
                    <span class={cn("rounded-rounded px-2 py-0.5 text-xs font-medium", toneChip(tone()))}>
                      {tag()}
                    </span>
                  </Show>
                  <Show when={value()}>
                    <span class={cn("font-mono text-xs font-medium tabular-nums", toneText(tone()))}>
                      {value()}
                    </span>
                  </Show>
                </div>
              </>
            )
            return (
              <Show
                when={action()}
                fallback={
                  <Show when={href()} fallback={<div class={rowClass}>{body}</div>}>
                    {(url) => (
                      <a href={url()} target="_blank" rel="noopener noreferrer" class={cn(rowClass, "hover:bg-wash-faint")}>
                        {body}
                      </a>
                    )}
                  </Show>
                }
              >
                <Button
                  type="button"
                  size="block"
                  variant="ghost"
                  onClick={() => props.ctx.runAction(action())}
                  class={cn(rowClass, "overflow-hidden rounded-none px-0 font-normal hover:bg-wash-faint")}
                >
                  {body}
                </Button>
              </Show>
            )
          }}
        </For>
      </div>
    </div>
  )
}

// ── Steps (0 ms optimistic checklist) ──

function StepsView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const title = () => asString(props.node.props.title)
  const items = createMemo(() => {
    const seen = new Map<string, number>()
    return asItemRecords(props.node.props.items).map((item) => {
      const label = asString(item.label)
      const count = seen.get(label) ?? 0
      seen.set(label, count + 1)
      return { item, key: `${label}#${count}`, serverState: asString(item.state) }
    })
  })
  const [overrides, setOverrides] = createSignal<Readonly<Record<string, { readonly done: boolean; readonly baseState: string }>>>({})

  const isDone = (key: string, serverState: string) => {
    const entry = overrides()[key]
    if (entry && entry.baseState === serverState) return entry.done
    return serverState === "done"
  }

  const doneCount = createMemo(() =>
    items().reduce((acc, row) => acc + (isDone(row.key, row.serverState) ? 1 : 0), 0),
  )

  return (
    <div class={cn("flex flex-col gap-1", !props.ctx.inCard() && "rounded-16 bg-surface-raised p-4 shadow-xs")}>
      <div class="flex items-center justify-between gap-2 text-xs text-fg-muted">
        <span class="font-medium">{title() || "Checklist"}</span>
        <span class="font-mono text-2xs tabular-nums">
          {`${doneCount()}/${items().length}`}
        </span>
      </div>
      <div class="flex flex-col">
        <For each={items()} keyed={false}>
          {(row) => {
            const state = () => row().serverState
            const done = () => isDone(row().key, state())
            const active = () => !done() && state() === "active"
            const failed = () => !done() && state() === "failed"
            const detail = () => asString(row().item.detail)
            return (
              <Button
                type="button"
                size="block"
                variant="ghost"
                aria-pressed={done() ? "true" : "false"}
                onClick={() =>
                  setOverrides((prev) => ({
                    ...prev,
                    [row().key]: { done: !done(), baseState: state() },
                  }))
                }
                class="hit-coarse relative items-start gap-2.5 rounded-none border-b border-border-faint px-0 py-2.5 text-sm font-normal transition-colors duration-(--speed-feedback) ease-out-quint last:border-b-0 hover:bg-wash-faint" /* lint-border-ok: row separators inside a unified checklist */
              >
                <span
                  aria-hidden="true"
                  class={cn(
                    "mt-0.5 grid size-4 shrink-0 place-items-center rounded-4 transition-colors duration-(--speed-feedback)",
                    done()
                      ? "bg-(--surface-accent,var(--color-accent)) text-accent-fg"
                      : "bg-wash ring-1 ring-inset ring-border",
                  )}
                >
                  <Show when={done()}>
                    <Icon name="check" class="size-2.5 text-accent-fg" />
                  </Show>
                </span>
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div class="flex min-w-0 flex-wrap items-center gap-2">
                    <span class={cn("min-w-0 wrap-anywhere text-fg", done() && "text-fg-muted line-through")}>{asString(row().item.label)}</span>
                    <Show when={active()}>
                      <span class="size-1.5 shrink-0 rounded-rounded bg-(--surface-accent,var(--color-accent))" />
                    </Show>
                    <Show when={failed()}>
                      <span class="rounded-rounded bg-danger-tint px-1.5 py-0.5 text-2xs font-medium text-danger">
                        Failed
                      </span>
                    </Show>
                  </div>
                  <Show when={detail()}>
                    <span class="wrap-anywhere text-xs leading-snug text-fg-muted">{detail()}</span>
                  </Show>
                </div>
              </Button>
            )
          }}
        </For>
      </div>
    </div>
  )
}

// ── Visual Adapters (15 EvilCharts, Breakdown, Pele Diagram, Rough.js Sketch) ──

function OpenUIChartView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const variant = createMemo<ChartVariant>(() => {
    const v = asString(props.node.props.variant)
    return CHART_VARIANTS.has(v as ChartVariant) ? (v as ChartVariant) : "bar"
  })
  const labels = createMemo<readonly string[]>(() => {
    const raw = props.node.props.labels
    return Array.isArray(raw) ? raw.map((l) => asString(l)) : []
  })
  const series = createMemo<readonly ChartSeries[]>(() =>
    asItemRecords(props.node.props.series).map((rec, i) => ({
      name: asString(rec.name) || `Series ${i + 1}`,
      values: Array.isArray(rec.values) ? rec.values.map((v) => asNumber(v, 0)) : [],
    })),
  )
  const palette = () => paletteOf(props.node.props.palette, props.ctx.palette())
  return (
    <div class={cn(!props.ctx.inCard() && "rounded-16 bg-surface-raised p-4 shadow-xs")}>
      <SurfaceChart
        title={asString(props.node.props.title) || undefined}
        variant={variant()}
        labels={labels()}
        series={series()}
        unit={asString(props.node.props.unit) || undefined}
        palette={palette()}
        hidePalettePill
      />
    </div>
  )
}

function OpenUIBreakdownView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const items = createMemo<readonly BreakdownItem[]>(() =>
    asItemRecords(props.node.props.items).map((rec) => ({
      label: asString(rec.label),
      value: Math.max(0, asNumber(rec.value, 0)),
      ...(asString(rec.note) ? { note: asString(rec.note) } : {}),
    })),
  )
  const palette = () => paletteOf(props.node.props.palette, props.ctx.palette())
  return (
    <div class={cn(!props.ctx.inCard() && "rounded-16 bg-surface-raised p-4 shadow-xs")}>
      <SurfaceBreakdown
        title={asString(props.node.props.title) || undefined}
        unit={asString(props.node.props.unit) || undefined}
        palette={palette()}
        items={items()}
        disabled
        readValue={(_f, fallback) => fallback}
        onChangeValue={() => undefined}
      />
    </div>
  )
}

function OpenUIDiagramView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const source = () => asString(props.node.props.source)
  const title = () => asString(props.node.props.title) || undefined
  const palette = () => paletteOf(props.node.props.palette, props.ctx.palette())
  const handDrawn = () =>
    typeof props.node.props.handDrawn === "boolean" ? props.node.props.handDrawn : undefined
  return (
    <Show when={source().trim()}>
      <PeleDiagram source={source()} title={title()} palette={palette()} handDrawn={handDrawn()} embedded />
    </Show>
  )
}

function OpenUISketchView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const elements = createMemo(() => toSketchElements(props.node.props.elements))
  const palette = () => paletteOf(props.node.props.palette, props.ctx.palette())
  return (
    <Show when={elements().length > 0}>
      <SurfaceSketch
        id={`openui-${nodeKey(props.node)}`}
        title={asString(props.node.props.title) || undefined}
        width={
          props.node.props.width !== undefined
            ? Math.max(200, Math.min(1200, Math.round(asNumber(props.node.props.width, 680))))
            : undefined
        }
        height={
          props.node.props.height !== undefined
            ? Math.max(120, Math.min(900, Math.round(asNumber(props.node.props.height, 360))))
            : undefined
        }
        roughness={
          props.node.props.roughness !== undefined
            ? Math.max(0, Math.min(4, asNumber(props.node.props.roughness, 1.35)))
            : undefined
        }
        palette={palette()}
        elements={elements()}
      />
    </Show>
  )
}

const INTERACTIVE_COMPONENTS = new Set([
  "OptionCards",
  "Chips",
  "Button",
  "Buttons",
  "TextField",
  "Select",
  "Toggle",
  "Slider",
  "DatePicker",
  "EditableTable",
  "Table",
  "ListBlock",
  "Steps",
  "Chart",
  "Breakdown",
  "Diagram",
  "Sketch",
])

export function renderInteractiveNode(
  typeName: string,
  getNode: () => ElementNode,
  ctx: OpenUIRenderContext,
): JSX.Element | undefined {
  if (!INTERACTIVE_COMPONENTS.has(typeName)) return undefined
  switch (typeName) {
    case "OptionCards":
      return <OptionCardsView node={getNode()} ctx={ctx} />
    case "Chips":
      return <ChipsView node={getNode()} ctx={ctx} />
    case "Button":
      return <ActionButtonView node={getNode()} ctx={ctx} />
    case "Buttons":
      return <ButtonsView node={getNode()} ctx={ctx} />
    case "TextField":
      return <TextFieldView node={getNode()} ctx={ctx} />
    case "Select":
      return <SelectView node={getNode()} ctx={ctx} />
    case "Toggle":
      return <ToggleView node={getNode()} ctx={ctx} />
    case "Slider":
      return <SliderView node={getNode()} ctx={ctx} />
    case "DatePicker":
      return <DatePickerView node={getNode()} ctx={ctx} />
    case "EditableTable":
      return <EditableTableView node={getNode()} ctx={ctx} />
    case "Table":
      return <TableView node={getNode()} ctx={ctx} />
    case "ListBlock":
      return <ListBlockView node={getNode()} ctx={ctx} />
    case "Steps":
      return <StepsView node={getNode()} ctx={ctx} />
    case "Chart":
      return <OpenUIChartView node={getNode()} ctx={ctx} />
    case "Breakdown":
      return <OpenUIBreakdownView node={getNode()} ctx={ctx} />
    case "Diagram":
      return <OpenUIDiagramView node={getNode()} ctx={ctx} />
    case "Sketch":
      return <OpenUISketchView node={getNode()} ctx={ctx} />
  }
  return undefined
}
