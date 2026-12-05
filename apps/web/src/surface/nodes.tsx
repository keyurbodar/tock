import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import {
  collectFieldPointers,
  resolveBindable,
  toSketchElements,
  type ActionButton,
  type ChoiceOption,
  type StatItem,
  type StepState,
  type SurfaceAction,
  type SurfaceDocument,
  type SurfaceNode,
  type SurfaceTone,
} from "@tock/protocol/surface"
import { Button } from "~/components/ui/button"
import { CheckboxMark } from "~/components/ui/checkbox"
import { Input, Textarea } from "~/components/ui/field"
import { Morph } from "~/components/ui/morph"
import { Select } from "~/components/ui/select"
import { Slider } from "~/components/ui/slider"
import { Switch as UiSwitch } from "~/components/ui/switch"
import { cn } from "~/lib/utils"
import { PeleDiagram } from "~/chat/diagram"
import { SurfaceBreakdown, SurfaceChart } from "./chart"
import { SurfaceSketch } from "./sketch"
import { mergedSurfaceData, readDraftValue, writeDraftValue } from "./store"

export interface SurfaceRenderContext {
  readonly surface: () => SurfaceDocument
  readonly disabled: () => boolean
  readonly pendingTarget: () => string | null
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
      return "text-fg-strong"
  }
}

const toneChip = (tone?: SurfaceTone) => {
  switch (tone) {
    case "good":
      return "bg-success-tint text-success"
    case "warn":
      return "bg-warning-tint text-warning"
    case "bad":
      return "bg-danger-tint text-danger"
    default:
      return "bg-wash text-fg-muted"
  }
}

const calloutTone = (tone?: SurfaceTone) => {
  switch (tone) {
    case "good":
      return "bg-success-tint text-success"
    case "warn":
      return "bg-warning-tint text-warning"
    case "bad":
      return "bg-danger-tint text-danger"
    default:
      return "bg-wash text-fg"
  }
}

const stepDot = (state: StepState) => {
  switch (state) {
    case "done":
      return "bg-success"
    case "active":
      return "bg-accent"
    case "failed":
      return "bg-danger"
    case "skipped":
      return "bg-fg-faint"
    default:
      return "bg-surface-selected"
  }
}

/** Adaptive stat font size (coworkers statSize): keeps a row aligned to its longest figure. */
function statSizeClass(values: readonly string[]): string {
  const longest = values.reduce((max, v) => Math.max(max, v.length), 0)
  if (longest <= 7) return "text-lg"
  if (longest <= 12) return "text-base"
  return "text-sm"
}

function findMissingRequired(nodes: readonly SurfaceNode[], surface: SurfaceDocument): string | null {
  for (const node of nodes) {
    if (node.type === "Choice" && node.required) {
      const raw = readDraftValue(surface, node.field)
      const ok = node.multiple ? Array.isArray(raw) && raw.length > 0 : typeof raw === "string" && raw.trim().length > 0
      if (!ok) return `Please choose ${node.label}.`
    } else if (node.type === "Select" && node.required) {
      const raw = readDraftValue(surface, node.field)
      if (typeof raw !== "string" || raw.trim().length === 0) return `Please select ${node.label}.`
    } else if (node.type === "Section" || node.type === "Split") {
      const nested = findMissingRequired(node.children, surface)
      if (nested) return nested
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
      <For each={props.items}>
        {(item, idx) => {
          const target = () => `${props.nodeId}#${idx()}`
          const isPrimary = () => item.emphasis === "primary" || (!hasExplicitPrimary() && idx() === 0 && item.emphasis !== "quiet")
          const disabled = () => props.ctx.disabled() && item.action.kind === "event"
          const isPending = () => props.ctx.pendingTarget() === target()
          return (
            <Button
              size="sm"
              variant={isPrimary() ? "default" : "secondary"}
              disabled={disabled()}
              aria-busy={isPending() ? "true" : undefined}
              onClick={() => props.ctx.onAction(target(), item.action)}
            >
              {isPending() ? "Working…" : item.label}
            </Button>
          )
        }}
      </For>
    </div>
  )
}

export function SurfaceNodeView(props: { node: SurfaceNode; ctx: SurfaceRenderContext }) {
  const data = createMemo(() => mergedSurfaceData(props.ctx.surface()))
  const surfaceId = () => props.ctx.surface().id
  const disabled = () => props.ctx.disabled()

  return (
    <Switch>
      <Match when={props.node.type === "Stats" && props.node}>
        {(node) => {
          const items = () => resolveBindable(node().items, data()) ?? []
          const values = () => items().map((item) => String(resolveBindable(item.value, data()) ?? "—"))
          const sizeClass = () => statSizeClass(values())
          return (
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <For each={items()}>
                {(item: StatItem, idx) => {
                  const val = () => values()[idx()] ?? "—"
                  const detail = () => resolveBindable(item.detail, data())
                  return (
                    <div class="flex min-w-0 flex-col gap-0.5 rounded-8 bg-surface-raised px-3 py-2.5 shadow-xs">
                      <span class="truncate text-xs text-fg-muted">{item.label}</span>
                      <span class={cn("truncate font-mono font-medium tabular-nums", sizeClass(), toneText(item.tone))}>
                        <Morph text={val()} numbers key={`${surfaceId()}:${node().id}:${item.label}`} />
                      </span>
                      <Show when={detail()}>
                        {(d) => <span class="truncate text-xs text-fg-muted">{d()}</span>}
                      </Show>
                    </div>
                  )
                }}
              </For>
            </div>
          )
        }}
      </Match>

      <Match when={props.node.type === "Chart" && props.node}>
        {(node) => {
          const palette = () => resolveBindable(node().palette, data()) ?? props.ctx.surface().palette
          return (
            <div class="rounded-8 bg-surface-raised p-3 shadow-xs">
              <SurfaceChart
                title={node().title}
                variant={node().variant}
                labels={resolveBindable(node().labels, data()) ?? []}
                series={resolveBindable(node().series, data()) ?? []}
                unit={node().unit}
                palette={palette()}
              />
            </div>
          )
        }}
      </Match>

      <Match when={props.node.type === "Breakdown" && props.node}>
        {(node) => {
          const palette = () => resolveBindable(node().palette, data()) ?? props.ctx.surface().palette
          return (
            <div class="rounded-8 bg-surface-raised p-3 shadow-xs">
              <SurfaceBreakdown
                title={node().title}
                unit={node().unit}
                palette={palette()}
                items={resolveBindable(node().items, data()) ?? []}
                disabled={disabled()}
                readValue={(field, fallback) => {
                  const v = readDraftValue(props.ctx.surface(), field)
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
          const palette = () => resolveBindable(node().palette, data()) ?? props.ctx.surface().palette
          const handDrawn = () => resolveBindable(node().handDrawn, data()) === true
          const source = () => resolveBindable(node().source, data()) ?? ""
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
          const palette = () => resolveBindable(node().palette, data()) ?? props.ctx.surface().palette
          const elements = () => toSketchElements(resolveBindable(node().elements, data()))
          return (
            <div class="rounded-8 bg-surface-raised p-3 shadow-xs">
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

      <Match when={props.node.type === "List" && props.node}>
        {(node) => {
          const items = () => resolveBindable(node().items, data()) ?? []
          return (
            <div class="flex flex-col gap-1.5">
              <Show when={node().title}>
                <span class="text-xs font-medium text-fg-muted">{node().title}</span>
              </Show>
              <div class="flex flex-col gap-1">
                <For each={items()}>
                  {(item) => {
                    const rowClass =
                      "flex items-center justify-between gap-3 rounded-8 bg-surface-raised px-3 py-2 text-sm shadow-xs transition-colors duration-(--speed-feedback) ease-out-quint"
                    const content = (
                      <>
                        <div class="flex min-w-0 items-center gap-2.5">
                          <Show when={item.image}>
                            {(src) => <img src={src()} alt="" class="size-8 shrink-0 rounded-6 object-cover" loading="lazy" />}
                          </Show>
                          <div class="flex min-w-0 flex-col">
                            <span class="truncate font-medium text-fg-strong">{item.label}</span>
                            <Show when={item.detail}>
                              <span class="truncate text-xs text-fg-muted">{item.detail}</span>
                            </Show>
                          </div>
                        </div>
                        <div class="flex shrink-0 items-center gap-2">
                          <Show when={item.tag}>
                            <span class={cn("rounded-6 px-1.5 py-0.5 text-xs font-medium", toneChip(item.tone))}>{item.tag}</span>
                          </Show>
                          <Show when={item.value}>
                            <span class="font-mono text-xs font-medium text-fg tabular-nums">{item.value}</span>
                          </Show>
                        </div>
                      </>
                    )
                    return item.url ? (
                      <a href={item.url} target="_blank" rel="noopener noreferrer" class={cn(rowClass, "hover:bg-surface-hover")}>
                        {content}
                      </a>
                    ) : (
                      <div class={rowClass}>{content}</div>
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
          const rows = () => resolveBindable(node().rows, data()) ?? []
          return (
            <div class="flex flex-col gap-1.5">
              <Show when={node().title}>
                <span class="text-xs font-medium text-fg-muted">{node().title}</span>
              </Show>
              <div class="overflow-x-auto rounded-8 bg-surface-raised shadow-xs">
                <table class="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr class="bg-wash text-xs text-fg-muted">
                      <For each={node().columns}>
                        {(col) => (
                          <th
                            scope="col"
                            class={cn("px-3 py-2 font-medium", col.align === "end" && "text-right font-mono")}
                          >
                            {col.label}
                          </th>
                        )}
                      </For>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={rows()}>
                      {(row, ri) => (
                        <tr class={cn(ri() % 2 === 1 && "bg-wash-faint")}>
                          <For each={row}>
                            {(cell, ci) => {
                              const align = () => node().columns[ci()]?.align
                              const text = () => (typeof cell === "string" ? cell : cell.text)
                              const tone = () => (typeof cell === "string" ? undefined : cell.tone)
                              const url = () => (typeof cell === "string" ? undefined : cell.url)
                              return (
                                <td class={cn("px-3 py-2 tabular-nums", align() === "end" && "text-right font-mono", toneText(tone()))}>
                                  <Show when={url()} fallback={text()}>
                                    {(href) => (
                                      <a href={href()} target="_blank" rel="noopener noreferrer" class="text-link underline-offset-2 hover:underline">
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
          const items = () => resolveBindable(node().items, data()) ?? []
          return (
            <div class="flex flex-col gap-1">
              <For each={items()}>
                {(step, idx) => {
                  const tick = () => node().tick
                  const isDone = () => step.state === "done"
                  return (
                    <Show
                      when={tick()}
                      fallback={
                        <div class="flex items-start gap-2.5 rounded-8 bg-surface-raised px-3 py-2 text-sm shadow-xs">
                          <span class={cn("mt-1.5 size-2 shrink-0 rounded-rounded", stepDot(step.state))} />
                          <div class="flex min-w-0 flex-col">
                            <span class={cn("text-fg", isDone() && "text-fg-muted line-through")}>{step.label}</span>
                            <Show when={step.detail}>
                              <span class="text-xs text-fg-muted">{step.detail}</span>
                            </Show>
                          </div>
                        </div>
                      }
                    >
                      {(eventName) => (
                        <Button
                          variant="ghost"
                          disabled={disabled()}
                          aria-pressed={isDone() ? "true" : "false"}
                          onClick={() =>
                            props.ctx.onAction(
                              `${node().id}#${idx()}`,
                              { kind: "event", event: eventName() },
                              undefined,
                              { step: idx(), label: step.label, done: !isDone() },
                            )
                          }
                          class="hit-coarse relative !h-auto w-full items-start justify-start gap-2.5 rounded-8 bg-surface-raised px-3 py-2.5 text-left text-sm font-normal shadow-xs hover:bg-surface-hover"
                        >
                          <span class="mt-0.5">
                            <CheckboxMark checked={isDone()} />
                          </span>
                          <div class="flex min-w-0 flex-col">
                            <span class={cn("text-fg", isDone() && "text-fg-muted line-through")}>{step.label}</span>
                            <Show when={step.detail}>
                              <span class="text-xs text-fg-muted">{step.detail}</span>
                            </Show>
                          </div>
                        </Button>
                      )}
                    </Show>
                  )
                }}
              </For>
            </div>
          )
        }}
      </Match>

      <Match when={props.node.type === "Progress" && props.node}>
        {(node) => {
          const val = () => resolveBindable(node().value, data())
          const detail = () => resolveBindable(node().detail, data())
          const state = () => resolveBindable(node().state, data()) ?? "active"
          const pct = () => (typeof val() === "number" ? Math.round(Math.max(0, Math.min(1, val()!)) * 100) : null)
          return (
            <div class="flex flex-col gap-1.5 rounded-8 bg-surface-raised px-3 py-2.5 shadow-xs">
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-medium text-fg-strong">{node().label}</span>
                <span class="font-mono text-fg-muted tabular-nums">
                  <Show when={pct() !== null} fallback={detail() ?? ""}>
                    <Morph text={`${pct()}%`} numbers />
                  </Show>
                </span>
              </div>
              <div class="h-1.5 w-full overflow-hidden rounded-rounded bg-wash">
                <div
                  class={cn(
                    "h-full rounded-rounded transition-[width] duration-(--speed-feedback) ease-out-quint",
                    state() === "done" ? "bg-success" : state() === "failed" ? "bg-danger" : "bg-accent",
                    pct() === null && "w-full animate-pulse",
                  )}
                  style={pct() !== null ? { width: `${pct()}%` } : undefined}
                />
              </div>
              <Show when={detail() && pct() !== null}>
                <span class="text-xs text-fg-muted">{detail()}</span>
              </Show>
            </div>
          )
        }}
      </Match>

      <Match when={props.node.type === "Callout" && props.node}>
        {(node) => {
          const text = () => String(resolveBindable(node().text, data()) ?? "")
          return (
            <div class={cn("flex flex-col gap-0.5 rounded-8 px-3 py-2.5 text-sm", calloutTone(node().tone))}>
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
          <pre class="overflow-x-auto rounded-8 bg-code-block p-3 font-mono text-xs text-fg">
            <code>{String(resolveBindable(node().code, data()) ?? "")}</code>
          </pre>
        )}
      </Match>

      <Match when={props.node.type === "Text" && props.node}>
        {(node) => {
          const text = () => String(resolveBindable(node().text, data()) ?? "")
          return (
            <Show when={text()}>
              <p
                class={cn(
                  node().role === "subtle"
                    ? "text-xs text-fg-muted"
                    : node().role === "label"
                      ? "text-xs font-medium text-fg-strong"
                      : "text-sm text-fg",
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
          const src = () => resolveBindable(node().src, data())
          return (
            <Show when={src()}>
              {(url) => (
                <figure class="flex flex-col gap-1.5">
                  <img src={url()} alt={node().alt} loading="lazy" class="max-h-80 w-full rounded-8 bg-surface-sunken object-contain" />
                  <Show when={node().caption}>
                    <figcaption class="text-xs text-fg-muted">{node().caption}</figcaption>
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
              <h4 class="text-xs font-medium text-fg-muted">{node().title}</h4>
            </Show>
            <For each={node().children}>{(child) => <SurfaceNodeView node={child} ctx={props.ctx} />}</For>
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
          return (
            <form
              class="flex flex-col gap-3 rounded-8 bg-surface-raised p-3.5 shadow-xs"
              onSubmit={(e) => {
                e.preventDefault()
                if (disabled()) return
                const missing = findMissingRequired(node().children, props.ctx.surface())
                if (missing) {
                  setFormError(missing)
                  return
                }
                setFormError(null)
                props.ctx.onAction(submitTarget(), node().submit.action, fields())
              }}
            >
              <Show when={node().title}>
                <span class="text-sm font-medium text-fg-strong">{node().title}</span>
              </Show>
              <For each={node().children}>{(child) => <SurfaceNodeView node={child} ctx={props.ctx} />}</For>
              <Show when={formError()}>
                {(err) => <p role="alert" class="text-xs text-danger">{err()}</p>}
              </Show>
              <div class="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="submit"
                  size="sm"
                  variant="default"
                  disabled={disabled()}
                  aria-busy={props.ctx.pendingTarget() === submitTarget() ? "true" : undefined}
                >
                  {props.ctx.pendingTarget() === submitTarget() ? "Submitting…" : node().submit.label}
                </Button>
                <Show when={node().secondary}>
                  {(sec) => (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={disabled() && sec().action.kind === "event"}
                      aria-busy={props.ctx.pendingTarget() === secTarget() ? "true" : undefined}
                      onClick={() => props.ctx.onAction(secTarget(), sec().action, fields())}
                    >
                      {props.ctx.pendingTarget() === secTarget() ? "Working…" : sec().label}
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
            const raw = readDraftValue(props.ctx.surface(), node().field)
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
              <span class="text-xs font-medium text-fg-muted">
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
          const options = () => resolveBindable(node().options, data()) ?? []
          const hasDetails = () => options().some((o) => Boolean(o.detail))
          const selected = () => {
            const raw = readDraftValue(props.ctx.surface(), node().field)
            if (node().multiple) return Array.isArray(raw) ? raw.map(String) : []
            return typeof raw === "string" ? [raw] : []
          }
          const toggle = (value: string) => {
            if (disabled()) return
            if (node().multiple) {
              const cur = selected()
              const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value]
              writeDraftValue(surfaceId(), node().field, next)
            } else {
              writeDraftValue(surfaceId(), node().field, value)
            }
          }
          return (
            <div class="flex flex-col gap-1.5">
              <span class="text-xs font-medium text-fg-muted">
                {node().label}
                <Show when={node().required}>
                  <span class="ml-0.5 text-danger">*</span>
                </Show>
              </span>
              <div class={cn(hasDetails() ? "flex flex-col gap-1" : "flex flex-wrap gap-1.5")}>
                <For each={options()}>
                  {(opt: ChoiceOption) => {
                    const active = () => selected().includes(opt.value)
                    return (
                      <Button
                        variant={active() ? "secondary" : "ghost"}
                        disabled={disabled()}
                        aria-pressed={active() ? "true" : "false"}
                        onClick={() => toggle(opt.value)}
                        class={cn(
                          "hit-coarse relative h-auto justify-start rounded-8 px-3 py-1.5 text-left text-sm",
                          active() ? "bg-surface-selected text-fg-strong" : "bg-control text-fg hover:bg-control-hover",
                        )}
                      >
                        <div class="flex items-center gap-2">
                          <Show when={node().multiple}>
                            <CheckboxMark checked={active()} />
                          </Show>
                          <div class="flex min-w-0 flex-col">
                            <span class="font-medium">{opt.label}</span>
                            <Show when={opt.detail}>
                              <span class="text-xs text-fg-muted">{opt.detail}</span>
                            </Show>
                          </div>
                        </div>
                      </Button>
                    )
                  }}
                </For>
              </div>
            </div>
          )
        }}
      </Match>

      <Match when={props.node.type === "Select" && props.node}>
        {(node) => {
          const options = () => resolveBindable(node().options, data()) ?? []
          const val = () => {
            const raw = readDraftValue(props.ctx.surface(), node().field)
            return typeof raw === "string" ? raw : ""
          }
          return (
            <div class="flex flex-col gap-1">
              <span class="text-xs font-medium text-fg-muted">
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
          const checked = () => Boolean(readDraftValue(props.ctx.surface(), node().field))
          return (
            <label class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-8 bg-control px-3 py-2 text-sm">
              <div class="flex min-w-0 flex-col">
                <span class="font-medium text-fg-strong">{node().label}</span>
                <Show when={node().detail}>
                  <span class="text-xs text-fg-muted">{node().detail}</span>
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
            const raw = readDraftValue(props.ctx.surface(), node().field)
            return typeof raw === "number" && Number.isFinite(raw) ? raw : node().min
          }
          return (
            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-fg-muted">{node().label}</span>
                <span class="font-mono text-fg-strong tabular-nums">
                  <Morph text={node().unit ? `${val()} ${node().unit}` : String(val())} numbers />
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
            const raw = readDraftValue(props.ctx.surface(), node().field)
            return typeof raw === "string" ? raw : ""
          }
          return (
            <label class="flex flex-col gap-1">
              <span class="text-xs font-medium text-fg-muted">
                {node().label}
                <Show when={node().required}>
                  <span class="ml-0.5 text-danger">*</span>
                </Show>
              </span>
              <Input
                type={node().time ? "datetime-local" : "date"}
                value={val()}
                required={node().required}
                disabled={disabled()}
                onInput={(e) => writeDraftValue(surfaceId(), node().field, e.currentTarget.value)}
              />
            </label>
          )
        }}
      </Match>

      <Match when={props.node.type === "Actions" && props.node}>
        {(node) => <ActionRow nodeId={node().id} items={node().items} ctx={props.ctx} />}
      </Match>
    </Switch>
  )
}
