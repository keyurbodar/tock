import { createMemo, createSignal, createUniqueId, For, Match, Show, Switch, untrack } from "solid-js"
import {
  collectFieldPointers,
  isBinding,
  toSketchElements,
  type ActionButton,
  type ChoiceOption,
  type SurfaceAction,
  type SurfaceCondition,
  type SurfaceDocument,
  type SurfaceNode,
  type SurfaceTone,
  type TableCell,
} from "@tock/protocol/surface"
import { Button, buttonClass } from "~/components/ui/button"
import { Choice, ChoiceGroup, Toggle } from "~/components/ui/choice"
import { CheckboxMark } from "~/components/ui/checkbox"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { createCopy } from "~/components/ui/copy"
import { DateInput } from "~/components/ui/date-input"
import { ProgressBar } from "~/components/ui/progress"
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle, DialogTrigger } from "~/components/ui/dialog"
import { Input, Textarea } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { Select } from "~/components/ui/select"
import { Slider } from "~/components/ui/slider"
import { Switch as UiSwitch } from "~/components/ui/switch"
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "~/components/ui/tabs"
import { toast } from "~/components/ui/toast"
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { behavior } from "~/lib/behavior"
import { cn } from "~/lib/utils"
import { safeHref } from "~/lib/safe-href"
import { PeleDiagram } from "~/chat/diagram"
import { readAspectRatio, rememberAspectRatio } from "~/chat/visual-heights"
import { SurfaceBreakdown, SurfaceChart } from "./chart"
import { SurfaceSketch } from "./sketch"
import {
  isTargetPending,
  readBindableValue,
  readDraftValue,
  readStepDone,
  toggleStepDone,
  writeDraftValue,
} from "./store"

export interface SurfaceRenderContext {
  readonly surface: () => SurfaceDocument
  readonly disabled: () => boolean
  readonly pendingTarget: () => string | null
  readonly copiedTarget: () => string | null
  readonly onAction: (
    target: string,
    action: SurfaceAction,
    formFields?: readonly string[],
    extraValues?: Readonly<Record<string, unknown>>,
  ) => void
}

const toneText = (tone?: SurfaceTone) => {
  switch (tone) {
    case "good":
      return "text-success"
    case "warn":
      return "text-warning"
    case "bad":
      return "text-danger"
    default:
      return "text-primary"
  }
}

const toneChip = (tone?: SurfaceTone) => {
  switch (tone) {
    case "good":
      return "bg-tint-green text-success"
    case "warn":
      return "bg-tint-yellow text-warning"
    case "bad":
      return "bg-tint-red text-danger"
    default:
      return "bg-fill-ghost-hover text-secondary"
  }
}

const calloutTone = (tone?: SurfaceTone) => {
  switch (tone) {
    case "good":
      return "bg-tint-green text-success"
    case "warn":
      return "bg-tint-yellow text-warning"
    case "bad":
      return "bg-tint-red text-danger"
    default:
      return "bg-fill-ghost-hover text-primary"
  }
}

/** Adaptive stat font size (coworkers statSize): keeps a row aligned to its longest figure. */
function statSizeClass(values: readonly string[]): string {
  const longest = values.reduce((max, v) => Math.max(max, v.length), 0)
  if (longest <= 7) return "text-heading"
  if (longest <= 12) return "text-base"
  return "text-body"
}

function cellText(cell: TableCell | undefined): string {
  if (!cell) return ""
  return typeof cell === "string" ? cell : cell.text
}

function compareCells(a: TableCell | undefined, b: TableCell | undefined): number {
  const ta = cellText(a).trim()
  const tb = cellText(b).trim()
  const na = Number(ta.replace(/[$€£,%\s]/g, ""))
  const nb = Number(tb.replace(/[$€£,%\s]/g, ""))
  if (ta !== "" && tb !== "" && Number.isFinite(na) && Number.isFinite(nb)) {
    return na - nb
  }
  return ta.localeCompare(tb, undefined, { numeric: true, sensitivity: "base" })
}

function matchesCondition(surface: SurfaceDocument, cond: SurfaceCondition | undefined): boolean {
  if (!cond) return true
  const val = readDraftValue(surface, cond.path)
  if ("equals" in cond && cond.equals !== undefined && !Object.is(val, cond.equals)) return false
  if ("notEquals" in cond && cond.notEquals !== undefined && Object.is(val, cond.notEquals)) return false
  if (cond.truthy !== undefined && Boolean(val) !== cond.truthy) return false
  return true
}

function findMissingRequired(nodes: readonly SurfaceNode[], surface: SurfaceDocument): string | null {
  for (const node of nodes) {
    if (!matchesCondition(surface, node.visibleWhen)) continue
    if (node.type === "Choice" && node.required) {
      const raw = readDraftValue(surface, node.field)
      const ok = node.multiple ? Array.isArray(raw) && raw.length > 0 : typeof raw === "string" && raw.trim().length > 0
      if (!ok) return `Please choose ${node.label}.`
    } else if (node.type === "Select" && node.required) {
      const raw = readDraftValue(surface, node.field)
      if (typeof raw !== "string" || raw.trim().length === 0) return `Please select ${node.label}.`
    } else if (node.type === "Section" || node.type === "Split" || node.type === "Disclosure" || node.type === "Modal") {
      const nested = findMissingRequired(node.children, surface)
      if (nested) return nested
    } else if (node.type === "Tabs") {
      for (const tab of node.items) {
        const nested = findMissingRequired(tab.children, surface)
        if (nested) return nested
      }
    }
  }
  return null
}

function ActionRow(props: {
  nodeId: string
  items: readonly ActionButton[]
  ctx: SurfaceRenderContext
}) {
  const hasExplicitPrimary = createMemo(() => props.items.some((item) => item.emphasis === "primary"))
  return (
    <div class="flex flex-wrap items-center gap-2">
      <For each={props.items} keyed={false}>
        {(item, idx) => {
          const target = () => `${props.nodeId}#${idx}`
          const isPrimary = () => item().emphasis === "primary" || (!hasExplicitPrimary() && idx === 0 && item().emphasis !== "quiet")
          const isPending = () => props.ctx.pendingTarget() === target()
          const isCopied = () => props.ctx.copiedTarget() === target()
          const disabled = () => (props.ctx.disabled() || isPending()) && item().action.kind === "event"
          return (
            <Button
              size="sm-multiline"
              variant={isPrimary() ? "default" : "secondary"}
              disabled={disabled()}
              aria-busy={isPending() ? "true" : undefined}
              onClick={() => props.ctx.onAction(target(), item().action)}
            >
              {isPending() ? "Working…" : isCopied() ? "Copied" : item().label}
            </Button>
          )
        }}
      </For>
    </div>
  )
}

function CopyableCode(props: { language?: string; code: string }) {
  const copy = createCopy({
    timeout: behavior.ackMs,
    onError: (message) => toast.error(message),
    target: {
      target: "code",
      unavailable: "Copying needs a secure page (https) or a newer browser.",
      failure: "Couldn't copy code.",
    },
  })
  return (
    <div class="group/code relative rounded-lg bg-code shadow-sm">
      <div class="flex items-center justify-between gap-2 px-3 pt-2 text-caption text-secondary">
        <span class="font-mono">{props.language || "code"}</span>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          class="size-6 opacity-0 transition-opacity duration-snap ease-out group-hover/code:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          aria-label={copy.copied() ? "Copied code" : "Copy code"}
          title={copy.copied() ? "Copied" : "Copy code"}
          onClick={() => copy.copy(props.code)}
        >
          <Icon name={copy.copied() ? "check" : "copy"} class="size-3" />
        </Button>
      </div>
      <pre class="overflow-x-auto px-3 pt-1.5 pb-3 font-mono text-caption text-primary">
        <code>{props.code}</code>
      </pre>
    </div>
  )
}

export function SurfaceNodeView(props: { node: SurfaceNode; ctx: SurfaceRenderContext }) {
  const surf = () => props.ctx.surface()
  const surfaceId = () => surf().id
  const disabled = () => props.ctx.disabled()
  const visible = createMemo(() => matchesCondition(surf(), props.node.visibleWhen))

  return (
    <Show when={visible()}>
      <Switch>
        <Match when={props.node.type === "Stats" && props.node}>
          {(node) => {
            const items = createMemo(() => readBindableValue(surf(), node().items) ?? [])
            const values = createMemo(() => items().map((item) => String(readBindableValue(surf(), item.value) ?? "—")))
            const sizeClass = () => statSizeClass(values())
            return (
              <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <For each={items()} keyed={false}>
                  {(item, idx) => {
                    const val = () => values()[idx] ?? "—"
                    const detail = () => readBindableValue(surf(), item().detail)
                    const tile = (
                      <div class="flex min-w-0 flex-col gap-0.5 rounded-lg bg-surface-panel px-3 py-2.5 shadow-sm">
                        <div class="flex items-center justify-between gap-1">
                          <span class="truncate text-caption text-secondary">{item().label}</span>
                          <Show when={item().hint}>
                            <Icon name="info" class="size-3 shrink-0 text-muted" />
                          </Show>
                        </div>
                        <span class={cn("truncate font-mono font-medium tabular-nums", sizeClass(), toneText(item().tone))}>
                          {val()}
                        </span>
                        <Show when={detail()}>
                          {(d) => <span class="truncate text-caption text-secondary">{d()}</span>}
                        </Show>
                      </div>
                    )
                    return (
                      <Show when={item().hint} fallback={tile}>
                        {(hint) => (
                          <Tooltip>
                            <TooltipTrigger render={(trigger) => <div {...trigger}>{tile}</div>} />
                            <TooltipPopup variant="glass">{hint()}</TooltipPopup>
                          </Tooltip>
                        )}
                      </Show>
                    )
                  }}
                </For>
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Chart" && props.node}>
          {(node) => {
            const palette = createMemo(() => readBindableValue(surf(), node().palette) ?? surf().palette)
            const labels = createMemo(() => readBindableValue(surf(), node().labels) ?? [])
            const series = createMemo(() => readBindableValue(surf(), node().series) ?? [])
            return (
              <div class="rounded-lg bg-surface-panel p-3.5 shadow-sm">
                <SurfaceChart
                  title={node().title}
                  variant={node().variant}
                  labels={labels()}
                  series={series()}
                  unit={node().unit}
                  palette={palette()}
                />
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Breakdown" && props.node}>
          {(node) => {
            const palette = createMemo(() => readBindableValue(surf(), node().palette) ?? surf().palette)
            const items = createMemo(() => readBindableValue(surf(), node().items) ?? [])
            return (
              <div class="rounded-lg bg-surface-panel p-3.5 shadow-sm">
                <SurfaceBreakdown
                  title={node().title}
                  unit={node().unit}
                  palette={palette()}
                  items={items()}
                  disabled={disabled()}
                  readValue={(field, fallback) => {
                    const v = readDraftValue(surf(), field)
                    return typeof v === "number" && Number.isFinite(v) ? v : fallback
                  }}
                  onChangeValue={(field, value) => writeDraftValue(surfaceId(), field, value)}
                />
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Diagram" && props.node}>
          {(node) => {
            const palette = createMemo(() => readBindableValue(surf(), node().palette) ?? surf().palette)
            const handDrawn = createMemo(() => readBindableValue(surf(), node().handDrawn) === true)
            const source = createMemo(() => readBindableValue(surf(), node().source) ?? "")
            return (
              <PeleDiagram
                embedded
                title={node().title}
                source={source()}
                palette={palette()}
                handDrawn={handDrawn()}
              />
            )
          }}
        </Match>

        <Match when={props.node.type === "Sketch" && props.node}>
          {(node) => {
            const palette = createMemo(() => readBindableValue(surf(), node().palette) ?? surf().palette)
            const elements = createMemo(() => toSketchElements(readBindableValue(surf(), node().elements)))
            return (
              <div class="rounded-lg bg-surface-panel p-3.5 shadow-sm">
                <SurfaceSketch
                  id={`${surfaceId()}:${node().id}`}
                  title={node().title}
                  width={node().width}
                  height={node().height}
                  roughness={node().roughness}
                  bowing={node().bowing}
                  seed={node().seed}
                  palette={palette()}
                  elements={elements()}
                />
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Tabs" && props.node}>
          {(node) => {
            const defaultTab = () => node().items[0]?.id ?? "tab-0"
            const [localTab, setLocalTab] = createSignal<string>(defaultTab())
            const activeTab = () => {
              const field = node().field
              if (field) {
                const raw = readDraftValue(surf(), field)
                if (typeof raw === "string" && node().items.some((t) => t.id === raw)) return raw
              }
              return localTab()
            }
            const onTabChange = (next: string | null) => {
              if (!next) return
              setLocalTab(next)
              const field = node().field
              if (field) writeDraftValue(surfaceId(), field, next)
            }
            return (
              <Tabs value={activeTab()} onValueChange={onTabChange} class="flex flex-col gap-2.5">
                <TabsList aria-label="Surface sections">
                  <TabsIndicator />
                  <For each={node().items} keyed={false}>
                    {(tab) => (
                      <TabsTab value={tab().id}>
                        <span>{tab().label}</span>
                        <Show when={tab().badge}>
                          <span class="rounded-sm bg-fill-ghost-hover px-1 py-0.5 font-mono text-2xs text-secondary">{tab().badge}</span>
                        </Show>
                      </TabsTab>
                    )}
                  </For>
                </TabsList>
                <For each={node().items} keyed={false}>
                  {(tab) => (
                    <TabsPanel value={tab().id} class="flex flex-col gap-2.5">
                      <For each={tab().children} keyed={(child) => child.id}>{(child) => <SurfaceNodeView node={child()} ctx={props.ctx} />}</For>
                    </TabsPanel>
                  )}
                </For>
              </Tabs>
            )
          }}
        </Match>

        <Match when={props.node.type === "Disclosure" && props.node}>
          {(node) => (
            <Collapsible
              defaultOpen={Boolean(node().defaultOpen)}
              class="rounded-lg bg-surface-panel shadow-sm"
            >
              <CollapsibleTrigger class="group/disc flex w-full items-center justify-between gap-2 rounded-lg px-3.5 py-2.5 text-left transition-colors duration-snap ease-out hover:bg-fill-ghost-hover">
                <div class="flex min-w-0 flex-col">
                  <span class="truncate text-body font-medium text-primary">{node().title}</span>
                  <Show when={node().subtitle}>
                    <span class="truncate text-caption text-secondary">{node().subtitle}</span>
                  </Show>
                </div>
                <Icon
                  name="caret-down"
                  class="size-3.5 shrink-0 text-secondary transition-transform duration-snap ease-out group-data-[open]/disc:rotate-180"
                />
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <div class="flex flex-col gap-2.5 px-3.5 pt-1 pb-3.5">
                  <For each={node().children} keyed={(child) => child.id}>{(child) => <SurfaceNodeView node={child()} ctx={props.ctx} />}</For>
                </div>
              </CollapsiblePanel>
            </Collapsible>
          )}
        </Match>

        <Match when={props.node.type === "Modal" && props.node}>
          {(node) => (
            <Dialog>
              <DialogTrigger
                render={(trigger) => (
                  <Button
                    {...trigger}
                    type="button"
                    size="sm-multiline"
                    variant={node().emphasis === "primary" ? "default" : "secondary"}
                    class="w-fit gap-1.5"
                  >
                    <span>{node().triggerLabel}</span>
                    <Icon name="arrow-square-out" class="size-3.5" />
                  </Button>
                )}
              />
              <DialogPopup class="max-w-2xl">
                <DialogHeader>
                  <DialogTitle>{node().title}</DialogTitle>
                  <Show when={node().description}>
                    <DialogDescription>{node().description}</DialogDescription>
                  </Show>
                </DialogHeader>
                <DialogPanel class="flex flex-col gap-3">
                  <For each={node().children} keyed={(child) => child.id}>{(child) => <SurfaceNodeView node={child()} ctx={props.ctx} />}</For>
                </DialogPanel>
              </DialogPopup>
            </Dialog>
          )}
        </Match>

        <Match when={props.node.type === "List" && props.node}>
          {(node) => {
            const isBoundList = () => isBinding(node().items)
            const allItems = createMemo(() => {
              const raw = readBindableValue(surf(), node().items)
              return Array.isArray(raw) ? raw : []
            })
            const [query, setQuery] = createSignal("")
            const showSearch = () => node().searchable ?? allItems().length >= 6
            const items = createMemo(() => {
              const indexed = allItems().map((item, origIndex) => ({ item, origIndex }))
              const q = query().trim().toLowerCase()
              if (!q) return indexed
              return indexed.filter(
                ({ item }) =>
                  String(item.label ?? "").toLowerCase().includes(q) ||
                  item.detail?.toLowerCase().includes(q) ||
                  item.tag?.toLowerCase().includes(q) ||
                  item.value?.toLowerCase().includes(q),
              )
            })
            return (
              <div class="flex flex-col gap-1.5">
                <Show when={node().title || showSearch()}>
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <Show when={node().title} fallback={<span />}>
                      <span class="text-caption font-medium text-secondary">{node().title}</span>
                    </Show>
                    <Show when={showSearch()}>
                      <Input
                        type="search"
                        value={query()}
                        placeholder="Filter items…"
                        aria-label={`Filter ${node().title ?? "list"}`}
                        onInput={(e) => setQuery(e.currentTarget.value)}
                        class="h-7 w-44 text-caption"
                      />
                    </Show>
                  </div>
                </Show>
                <div class="flex flex-col gap-1">
                  {/* Keyed by the item's place in the unfiltered list: typing in the search keeps each row mounted. */}
                  <For each={items()} keyed={(entry) => entry.origIndex}>
                    {(entry) => {
                      const item = () => entry().item
                      const origIndex = () => entry().origIndex
                      const rowClass =
                        "flex w-full items-center justify-between gap-3 rounded-lg bg-surface-panel px-3 py-2 text-left text-body shadow-sm transition-colors duration-snap ease-out"
                      const safeImg = () => safeHref(item().image)
                      const safeLink = () => safeHref(item().url)
                      // Never execute unvalidated actions injected from raw bound data; use original array index so search filtering never targets the wrong server item.
                      const rowAction = () => (isBoundList() ? undefined : item().action)
                      const content = (
                        <>
                          <div class="flex min-w-0 items-center gap-2.5">
                            <Show when={safeImg()}>
                              {(src) => (
                                <img src={src()} alt="" loading="lazy" class="size-7 shrink-0 rounded-md bg-neutral object-cover" />
                              )}
                            </Show>
                            <div class="flex min-w-0 flex-col">
                              <span class="truncate font-medium text-primary">{item().label}</span>
                              <Show when={item().detail}>
                                <span class="truncate text-caption text-secondary">{item().detail}</span>
                              </Show>
                            </div>
                          </div>
                          <div class="flex shrink-0 items-center gap-2">
                            <Show when={item().tag}>
                              <span class={cn("rounded-md px-1.5 py-0.5 text-caption font-medium", toneChip(item().tone))}>
                                {item().tag}
                              </span>
                            </Show>
                            <Show when={item().value}>
                              <span class={cn("font-mono text-caption font-medium tabular-nums", toneText(item().tone))}>
                                {item().value}
                              </span>
                            </Show>
                          </div>
                        </>
                      )
                      return (
                        <Show
                          when={rowAction()}
                          fallback={
                            <Show when={safeLink()} fallback={<div class={rowClass}>{content}</div>}>
                              {(url) => (
                                <a
                                  href={url()}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  class={cn(rowClass, "hover:bg-fill-ghost-hover")}
                                >
                                  {content}
                                </a>
                              )}
                            </Show>
                          }
                        >
                          {(act) => (
                            <Button
                              type="button"
                              size="block"
                              variant="ghost"
                              disabled={disabled() && act().kind !== "copy" && act().kind !== "link"}
                              onClick={() => props.ctx.onAction(`${node().id}#${origIndex()}`, act())}
                              class={cn(rowClass, "overflow-hidden font-normal hover:bg-fill-ghost-hover")}
                            >
                              {content}
                            </Button>
                          )}
                        </Show>
                      )
                    }}
                  </For>
                </div>
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Table" && props.node}>
          {(node) => {
            const rawRows = createMemo<readonly (readonly TableCell[])[]>(() => {
              const raw = readBindableValue(surf(), node().rows)
              return Array.isArray(raw) ? (raw as readonly (readonly TableCell[])[]) : []
            })
            const [sortCol, setSortCol] = createSignal<number | null>(null)
            const [sortDir, setSortDir] = createSignal<"asc" | "desc">("asc")
            const [query, setQuery] = createSignal("")
            const showSearch = () => node().searchable ?? rawRows().length >= 6

            const rows = createMemo(() => {
              const q = query().trim().toLowerCase()
              const filtered = q
                ? rawRows().filter((row) => row.some((cell) => cellText(cell).toLowerCase().includes(q)))
                : rawRows()
              const col = sortCol()
              if (col === null) return filtered
              const dir = sortDir() === "asc" ? 1 : -1
              return [...filtered].sort((a, b) => compareCells(a[col], b[col]) * dir)
            })

            const toggleSort = (colIdx: number) => {
              if (sortCol() !== colIdx) {
                setSortCol(colIdx)
                setSortDir("asc")
              } else if (sortDir() === "asc") {
                setSortDir("desc")
              } else {
                setSortCol(null)
              }
            }

            return (
              <div class="flex flex-col gap-1.5">
                <Show when={node().title || showSearch()}>
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <Show when={node().title} fallback={<span />}>
                      <span class="text-caption font-medium text-secondary">{node().title}</span>
                    </Show>
                    <Show when={showSearch()}>
                      <Input
                        type="search"
                        value={query()}
                        placeholder="Filter rows…"
                        aria-label={`Filter ${node().title ?? "table"}`}
                        onInput={(e) => setQuery(e.currentTarget.value)}
                        class="h-7 w-44 text-caption"
                      />
                    </Show>
                  </div>
                </Show>
                <div class="min-w-0 max-w-full overflow-x-auto rounded-lg bg-surface-panel shadow-sm">
                  <table class="w-full border-collapse text-left text-body">
                    <thead>
                      <tr class="bg-fill-ghost-hover text-caption text-secondary">
                        <For each={node().columns} keyed={false}>
                          {(col, ci) => {
                            const active = () => sortCol() === ci
                            return (
                              <th
                                scope="col"
                                aria-sort={active() ? (sortDir() === "asc" ? "ascending" : "descending") : "none"}
                                class={cn("p-0 font-medium", col().align === "end" && "text-right font-mono")}
                              >
                                <Button
                                  type="button"
                                  size="block"
                                  variant="ghost-muted"
                                  onClick={() => toggleSort(ci)}
                                  class={cn(
                                    "rounded-none px-3 py-2 text-caption font-medium",
                                    col().align === "end" ? "justify-end text-right" : "justify-start text-left",
                                    active() && "text-primary",
                                  )}
                                >
                                  <span>{col().label}</span>
                                  <Show when={active()}>
                                    <Icon
                                      name={sortDir() === "asc" ? "caret-up" : "caret-down"}
                                      class="size-3 shrink-0"
                                    />
                                  </Show>
                                </Button>
                              </th>
                            )
                          }}
                        </For>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={rows()} keyed={false}>
                        {(row, ri) => (
                          <tr class={cn(ri % 2 === 1 && "bg-neutral")}>
                            <For each={row()} keyed={false}>
                              {(cell, ci) => {
                                const align = () => node().columns[ci]?.align
                                const text = () => {
                                  const value = cell()
                                  return typeof value === "string" ? value : value.text
                                }
                                const tone = () => {
                                  const value = cell()
                                  return typeof value === "string" ? undefined : value.tone
                                }
                                const url = () => {
                                  const value = cell()
                                  return typeof value === "string" ? undefined : safeHref(value.url)
                                }
                                return (
                                  <td class={cn("px-3 py-2 tabular-nums", align() === "end" && "text-right font-mono", toneText(tone()))}>
                                    <Show when={url()} fallback={text()}>
                                      {(href) => (
                                        <a href={href()} target="_blank" rel="noopener noreferrer" class="text-accent underline-offset-2 hover:underline">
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
          }}
        </Match>

        <Match when={props.node.type === "Steps" && props.node}>
          {(node) => {
            const items = createMemo(() => {
              const raw = readBindableValue(surf(), node().items)
              return Array.isArray(raw) ? raw : []
            })
            const doneCount = createMemo(() =>
              items().reduce((count, step, i) => count + (readStepDone(surfaceId(), `${node().id}:${i}`, step.state === "done") ? 1 : 0), 0),
            )
            return (
              <div class="flex flex-col gap-1.5">
                <div class="flex items-center justify-between gap-2 px-0.5 text-caption text-secondary">
                  <span>Checklist</span>
                  <span class="rounded-md bg-fill-ghost-hover px-1.5 py-0.5 font-mono tabular-nums">
                    {`${doneCount()}/${items().length} done`}
                  </span>
                </div>
                <div class="flex flex-col gap-1">
                  <For each={items()} keyed={false}>
                    {(step, idx) => {
                      const stepKey = () => `${node().id}:${idx}`
                      const isDone = () => readStepDone(surfaceId(), stepKey(), step().state === "done")
                      const isActive = () => !isDone() && step().state === "active"
                      const isFailed = () => !isDone() && step().state === "failed"
                      const eventName = () => node().tick
                      return (
                        <Toggle
                          disabled={disabled()}
                          pressed={isDone()}
                          onPressedChange={() => {
                            if (disabled()) return
                            const ev = eventName()
                            const target = `${node().id}#${idx}`
                            if (ev && isTargetPending(surfaceId(), target)) return
                            const nextDone = toggleStepDone(surfaceId(), stepKey(), isDone())
                            if (ev) {
                              props.ctx.onAction(
                                target,
                                { kind: "event", event: ev },
                                undefined,
                                { step: idx, label: step().label, done: nextDone },
                              )
                            }
                          }}
                          class={buttonClass("ghost", "block", "hit-coarse relative items-start gap-2.5 rounded-lg bg-surface-panel px-3 py-2.5 text-body font-normal shadow-sm transition-colors duration-snap ease-out hover:bg-fill-ghost-hover")}
                        >
                          <span class="mt-0.5 shrink-0">
                            <CheckboxMark checked={isDone()} />
                          </span>
                          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                            <div class="flex min-w-0 flex-wrap items-center gap-2">
                              <span class={cn("min-w-0 wrap-anywhere text-primary", isDone() && "text-secondary line-through")}>{step().label}</span>
                              <Show when={isActive()}>
                                <span class="size-1.5 shrink-0 rounded-full bg-(--surface-accent,var(--cds-fill-accent))" />
                              </Show>
                              <Show when={isFailed()}>
                                <span class="rounded-sm bg-tint-red px-1.5 py-0.5 text-caption font-medium text-danger">Failed</span>
                              </Show>
                            </div>
                            <Show when={step().detail}>
                              <span class="wrap-anywhere text-caption leading-relaxed text-secondary">{step().detail}</span>
                            </Show>
                          </div>
                        </Toggle>
                      )
                    }}
                  </For>
                </div>
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Progress" && props.node}>
          {(node) => {
            const val = () => readBindableValue(surf(), node().value)
            const detail = () => readBindableValue(surf(), node().detail)
            const state = () => readBindableValue(surf(), node().state) ?? "active"
            const pct = () => (typeof val() === "number" ? Math.round(Math.max(0, Math.min(1, val()!)) * 100) : null)
            return (
              <div class="flex flex-col gap-1.5 rounded-lg bg-surface-panel px-3 py-2.5 shadow-sm">
                <div class="flex items-center justify-between gap-2 text-caption">
                  <span class="font-medium text-primary">{node().label}</span>
                  <span class="font-mono text-secondary tabular-nums">
                    <Show when={pct() !== null} fallback={detail() ?? ""}>
                      {`${pct()}%`}
                    </Show>
                  </span>
                </div>
                <ProgressBar value={typeof val() === "number" ? Math.max(0, Math.min(1, val()!)) : null} label={node().label || "Progress"} tone={state() === "done" ? "done" : state() === "failed" ? "failed" : "active"} />
                <Show when={detail() && pct() !== null}>
                  <span class="text-caption text-secondary">{detail()}</span>
                </Show>
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Callout" && props.node}>
          {(node) => {
            const text = () => String(readBindableValue(surf(), node().text) ?? "")
            return (
              <div class={cn("flex flex-col gap-0.5 rounded-lg px-3 py-2.5 text-body", calloutTone(node().tone))}>
                <Show when={node().title}>
                  <span class="font-medium">{node().title}</span>
                </Show>
                <span>{text()}</span>
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Code" && props.node}>
          {(node) => (
            <CopyableCode language={node().language} code={String(readBindableValue(surf(), node().code) ?? "")} />
          )}
        </Match>

        <Match when={props.node.type === "Text" && props.node}>
          {(node) => {
            const text = () => String(readBindableValue(surf(), node().text) ?? "")
            return (
              <Show when={text()}>
                <p
                  class={cn(
                    node().role === "subtle"
                      ? "text-caption text-secondary"
                      : node().role === "label"
                        ? "text-caption font-medium text-primary"
                        : "text-body text-primary",
                  )}
                >
                  {text()}
                </p>
              </Show>
            )
          }}
        </Match>

        <Match when={props.node.type === "Media" && props.node}>
          {(node) => {
            const src = () => safeHref(readBindableValue(surf(), node().src))
            return (
              <Show when={src()}>
                {(url) => (
                  <figure class="flex flex-col gap-1.5">
                    {/* The box takes the picture's shape before the picture loads, so nothing below it moves when it does. */}
                    <img
                      src={url()}
                      alt={node().alt}
                      loading="lazy"
                      style={{ "aspect-ratio": String(untrack(() => readAspectRatio(url()))) }}
                      onLoad={(event) => rememberAspectRatio(url(), event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
                      class="max-h-80 w-full rounded-lg bg-neutral object-contain"
                    />
                    <Show when={node().caption}>
                      <figcaption class="text-caption text-secondary">{node().caption}</figcaption>
                    </Show>
                  </figure>
                )}
              </Show>
            )
          }}
        </Match>

        <Match when={props.node.type === "Section" && props.node}>
          {(node) => (
            <div class="flex flex-col gap-2.5">
              <Show when={node().title}>
                <h4 class="text-caption font-medium text-secondary">{node().title}</h4>
              </Show>
              <For each={node().children} keyed={(child) => child.id}>{(child) => <SurfaceNodeView node={child()} ctx={props.ctx} />}</For>
            </div>
          )}
        </Match>

        <Match when={props.node.type === "Split" && props.node}>
          {(node) => (
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <SurfaceNodeView node={node().children[0]} ctx={props.ctx} />
              <SurfaceNodeView node={node().children[1]} ctx={props.ctx} />
            </div>
          )}
        </Match>

        <Match when={props.node.type === "Form" && props.node}>
          {(node) => {
            const fields = () => collectFieldPointers(node().children)
            const [formError, setFormError] = createSignal<string | null>(null)
            const submitTarget = () => `${node().id}#submit`
            const secTarget = () => `${node().id}#secondary`
            const submitPending = () => props.ctx.pendingTarget() === submitTarget()
            const secPending = () => props.ctx.pendingTarget() === secTarget()
            return (
              <form
                class="flex flex-col gap-3 rounded-lg bg-surface-panel p-3.5 shadow-sm"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (disabled() || submitPending()) return
                  const missing = findMissingRequired(node().children, surf())
                  if (missing) {
                    setFormError(missing)
                    return
                  }
                  setFormError(null)
                  props.ctx.onAction(submitTarget(), node().submit.action, fields())
                }}
              >
                <Show when={node().title}>
                  <span class="text-body font-medium text-primary">{node().title}</span>
                </Show>
                <For each={node().children} keyed={(child) => child.id}>{(child) => <SurfaceNodeView node={child()} ctx={props.ctx} />}</For>
                <Show when={formError()}>
                  {(err) => <p role="alert" class="text-caption text-danger">{err()}</p>}
                </Show>
                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="submit"
                    size="sm"
                    variant="default"
                    disabled={disabled() || submitPending()}
                    aria-busy={submitPending() ? "true" : undefined}
                  >
                    {submitPending() ? "Submitting…" : node().submit.label}
                  </Button>
                  <Show when={node().secondary}>
                    {(sec) => (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={(disabled() || secPending()) && sec().action.kind === "event"}
                        aria-busy={secPending() ? "true" : undefined}
                        onClick={() => props.ctx.onAction(secTarget(), sec().action, fields())}
                      >
                        {secPending() ? "Working…" : sec().label}
                      </Button>
                    )}
                  </Show>
                </div>
              </form>
            )
          }}
        </Match>

        <Match when={props.node.type === "TextField" && props.node}>
          {(node) => {
            const val = () => {
              const raw = readDraftValue(surf(), node().field)
              return raw === undefined || raw === null ? "" : String(raw)
            }
            const onChange = (next: string) => {
              if (node().inputKind === "number") {
                const parsed = Number(next)
                writeDraftValue(surfaceId(), node().field, next === "" ? "" : Number.isFinite(parsed) ? parsed : next)
                return
              }
              writeDraftValue(surfaceId(), node().field, next)
            }
            return (
              <label class="flex flex-col gap-1">
                <span class="text-caption font-medium text-secondary">
                  {node().label}
                  <Show when={node().required}>
                    <span class="ml-0.5 text-danger">*</span>
                  </Show>
                </span>
                <Show
                  when={node().multiline}
                  fallback={
                    <Input
                      type={node().inputKind ?? "text"}
                      value={val()}
                      placeholder={node().placeholder}
                      required={node().required}
                      maxlength={node().max}
                      disabled={disabled()}
                      onInput={(e) => onChange(e.currentTarget.value)}
                    />
                  }
                >
                  <Textarea
                    rows={3}
                    value={val()}
                    placeholder={node().placeholder}
                    required={node().required}
                    maxlength={node().max}
                    disabled={disabled()}
                    onInput={(e) => onChange(e.currentTarget.value)}
                  />
                </Show>
              </label>
            )
          }}
        </Match>

        <Match when={props.node.type === "Choice" && props.node}>
          {(node) => {
            const options = createMemo(() => readBindableValue(surf(), node().options) ?? [])
            const hasDetails = () => options().some((o) => Boolean(o.detail))
            const selected = () => {
              const raw = readDraftValue(surf(), node().field)
              if (node().multiple) return Array.isArray(raw) ? raw.map(String) : []
              return typeof raw === "string" ? [raw] : []
            }
            /** ChoiceGroup reports the chosen values: several of them, or the one (a pick-one group never goes back to none). */
            const choose = (values: string[]) => {
              if (disabled()) return
              if (node().multiple) writeDraftValue(surfaceId(), node().field, values)
              else if (values[0] !== undefined) writeDraftValue(surfaceId(), node().field, values[0])
            }
            const labelId = createUniqueId()
            return (
              <div class="flex flex-col gap-1.5">
                <span id={labelId} class="text-caption font-medium text-secondary">
                  {node().label}
                  <Show when={node().required}>
                    <span class="ml-0.5 text-danger">*</span>
                  </Show>
                </span>
                <ChoiceGroup multiple={node().multiple === true} value={selected()} onValueChange={choose} disabled={disabled()} aria-labelledby={labelId} class={cn(hasDetails() ? "flex flex-col gap-1" : "flex flex-wrap gap-1.5")}>
                  <For each={options()} keyed={(opt: ChoiceOption) => opt.value}>
                    {(option) => {
                      const opt = (): ChoiceOption => option()
                      const active = () => selected().includes(opt().value)
                      return (
                        <Choice
                          value={opt().value}
                          disabled={disabled()}
                          class={buttonClass(
                            active() ? "secondary" : "ghost",
                            hasDetails() ? "block" : "sm-multiline",
                            cn(
                              "hit-coarse relative justify-start rounded-lg px-3 py-1.5 text-left text-body",
                              active() ? "bg-fill-ghost-selected text-primary" : "bg-fill-control text-primary hover:bg-fill-control-hover",
                            ),
                          )}
                        >
                          <div class="flex min-w-0 items-start gap-2">
                            <Show when={node().multiple}>
                              <span class="mt-0.5 shrink-0">
                                <CheckboxMark checked={active()} />
                              </span>
                            </Show>
                            <div class="flex min-w-0 flex-1 flex-col">
                              <span class="wrap-anywhere font-medium">{opt().label}</span>
                              <Show when={opt().detail}>
                                <span class="wrap-anywhere text-caption text-secondary">{opt().detail}</span>
                              </Show>
                            </div>
                          </div>
                        </Choice>
                      )
                    }}
                  </For>
                </ChoiceGroup>
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Select" && props.node}>
          {(node) => {
            const options = createMemo(() => readBindableValue(surf(), node().options) ?? [])
            const val = () => {
              const raw = readDraftValue(surf(), node().field)
              return typeof raw === "string" ? raw : ""
            }
            return (
              <div class="flex flex-col gap-1">
                <span class="text-caption font-medium text-secondary">
                  {node().label}
                  <Show when={node().required}>
                    <span class="ml-0.5 text-danger">*</span>
                  </Show>
                </span>
                <Select
                  label={node().label}
                  value={val()}
                  options={options()}
                  placeholder={node().placeholder}
                  disabled={disabled()}
                  onValueChange={(next) => writeDraftValue(surfaceId(), node().field, next)}
                />
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Toggle" && props.node}>
          {(node) => {
            const checked = () => Boolean(readDraftValue(surf(), node().field))
            return (
              <label class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg bg-fill-control px-3 py-2 text-body">
                <div class="flex min-w-0 flex-col">
                  <span class="font-medium text-primary">{node().label}</span>
                  <Show when={node().detail}>
                    <span class="text-caption text-secondary">{node().detail}</span>
                  </Show>
                </div>
                <UiSwitch
                  label={node().label}
                  checked={checked()}
                  disabled={disabled()}
                  onCheckedChange={(next) => writeDraftValue(surfaceId(), node().field, next)}
                />
              </label>
            )
          }}
        </Match>

        <Match when={props.node.type === "Slider" && props.node}>
          {(node) => {
            const val = () => {
              const raw = readDraftValue(surf(), node().field)
              return typeof raw === "number" && Number.isFinite(raw) ? raw : node().min
            }
            return (
              <div class="flex flex-col gap-1">
                <div class="flex items-center justify-between text-caption">
                  <span class="font-medium text-secondary">{node().label}</span>
                  <span class="font-mono text-primary tabular-nums">
                    {node().unit ? `${val()} ${node().unit}` : String(val())}
                  </span>
                </div>
                <Slider
                  label={node().label}
                  min={node().min}
                  max={node().max}
                  step={node().step}
                  value={val()}
                  disabled={disabled()}
                  onValueChange={(next) => !disabled() && writeDraftValue(surfaceId(), node().field, next)}
                />
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "DateField" && props.node}>
          {(node) => {
            const val = () => {
              const raw = readDraftValue(surf(), node().field)
              return typeof raw === "string" ? raw : ""
            }
            const labelId = createUniqueId()
            return (
              <div class="flex flex-col gap-1">
                <span id={labelId} class="text-caption font-medium text-secondary">
                  {node().label}
                  <Show when={node().required}>
                    <span class="ml-0.5 text-danger">*</span>
                  </Show>
                </span>
                <DateInput value={val()} time={node().time === true} required={node().required} disabled={disabled()} aria-labelledby={labelId} onValueChange={(next) => writeDraftValue(surfaceId(), node().field, next)} />
              </div>
            )
          }}
        </Match>

        <Match when={props.node.type === "Actions" && props.node}>
          {(node) => <ActionRow nodeId={node().id} items={node().items} ctx={props.ctx} />}
        </Match>
      </Switch>
    </Show>
  )
}
