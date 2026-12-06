/**
 * OpenUI display renderer: editorial KPI, card, list, media, typography and layout components. Values come only from
 * tokens.css through semantic Tailwind classes; structure follows the Surface and t3code patterns. Unknown component
 * names return undefined so the surrounding renderer can hand interactive controls to its own dispatcher.
 */
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { ElementNode } from "@tock/protocol/openui"
import { Button, Pressable } from "~/components/ui/button"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { createCopy } from "~/components/ui/copy"
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog"
import { Icon } from "~/components/ui/icon"
import { ProgressBar } from "~/components/ui/progress"
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "~/components/ui/tabs"
import { toast } from "~/components/ui/toast"
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { openLightbox } from "~/chat/lightbox-state"
import { readAspectRatio, rememberAspectRatio } from "~/chat/visual-heights"
import { behavior } from "~/lib/behavior"
import { prefersReducedMotion, speed } from "~/lib/motion"
import { cn } from "~/lib/utils"
import {
  asElements,
  asString,
  normalizeTone,
  safeHref,
  toneChip,
  toneSurface,
  toneText,
  type OpenUIRenderContext,
} from "./context"

function text(value: unknown): string {
  return asString(value).trim()
}

type RichRun =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "bold"; readonly value: string }
  | { readonly kind: "italic"; readonly value: string }
  | { readonly kind: "code"; readonly value: string }
  | { readonly kind: "link"; readonly label: string; readonly href: string }

const INLINE_MD_RE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*]+)\*/g

function parseInlineRich(raw: string): readonly RichRun[] {
  if (!raw) return []
  const out: RichRun[] = []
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

/** One run of inline rich text. A run's kind can change in place while the text streams, so this is called from JSX, where it runs again. */
function renderRichRun(r: RichRun): JSX.Element {
  if (r.kind === "bold") return <strong class="font-semibold text-primary">{r.value}</strong>
  if (r.kind === "italic") return <em class="italic">{r.value}</em>
  if (r.kind === "code") return <code class="rounded-sm bg-fill-ghost-hover px-1 py-0.5 font-mono text-caption text-primary">{r.value}</code>
  if (r.kind === "link") {
    return (
      <a href={r.href} target="_blank" rel="noopener noreferrer" class="text-accent underline-offset-2 hover:underline">
        {r.label}
      </a>
    )
  }
  return <>{r.value}</>
}

function InlineRichText(props: { text: string }) {
  const runs = createMemo(() => parseInlineRich(props.text))
  return (
    <For each={runs()} keyed={false}>{(run) => <>{renderRichRun(run())}</>}</For>
  )
}

function InlineSparkline(props: { values: readonly number[]; tone: ReturnType<typeof normalizeTone> }) {
  const points = createMemo(() => {
    const vals = props.values
    if (vals.length < 2) return ""
    let min = Infinity
    let max = -Infinity
    for (const v of vals) {
      if (v < min) min = v
      if (v > max) max = v
    }
    const span = max - min || 1
    const w = 52
    const h = 18
    const pad = 2
    return vals
      .map((v, i) => {
        const x = pad + (i / (vals.length - 1)) * (w - pad * 2)
        const y = h - pad - ((v - min) / span) * (h - pad * 2)
        return `${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(" ")
  })
  const strokeClass = () => {
    if (props.tone === "good") return "text-success"
    if (props.tone === "warn") return "text-warning"
    if (props.tone === "bad") return "text-danger"
    const first = props.values[0] ?? 0
    const last = props.values[props.values.length - 1] ?? 0
    return last >= first ? "text-success" : "text-danger"
  }
  return (
    <Show when={points()}>
      {(pts) => (
        <svg
          width="52"
          height="18"
          viewBox="0 0 52 18"
          aria-hidden="true"
          class={cn("shrink-0 self-center", strokeClass())}
        >
          <polyline
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            points={pts()}
          />
        </svg>
      )}
    </Show>
  )
}

function figure(value: unknown): string {
  const raw = text(value)
  return raw === "" ? "—" : raw
}

function nodeKey(node: ElementNode): string {
  return node.componentId ?? node.statementId ?? node.typeName
}

/** Item props, whether the item is a component node (`{ type: "element", props }`) or an already-flat record. */
function asItemProps(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    if (typeof entry === "string" && entry.trim()) return [{ label: entry.trim() }]
    if (typeof entry !== "object" || entry === null) return []
    const record = entry as Record<string, unknown>
    if (record.type === "element" && typeof record.props === "object" && record.props !== null) {
      return [record.props as Record<string, unknown>]
    }
    return [record]
  })
}

function asSlides(raw: unknown): unknown[][] {
  return Array.isArray(raw) ? raw.filter((entry): entry is unknown[] => Array.isArray(entry)) : []
}

const statGrid = (count: number) =>
  count >= 4
    ? "grid grid-cols-2 gap-2 sm:grid-cols-4"
    : count === 3
      ? "grid grid-cols-1 gap-2 sm:grid-cols-3"
      : count === 2
        ? "grid grid-cols-2 gap-2"
        : "grid grid-cols-1 gap-2"

const factsGrid = (count: number) =>
  count >= 3 ? "grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" : "grid grid-cols-1 gap-2 sm:grid-cols-2"

const overviewGrid = (count: number) =>
  count >= 4
    ? "grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4"
    : count === 3
      ? "grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
      : "grid grid-cols-1 gap-2.5 sm:grid-cols-2"

const columnGrid = (count: number) =>
  count === 2 ? "grid grid-cols-1 gap-3 sm:grid-cols-2" : "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"

/** A quiet hint affordance: an info glyph that names its detail on hover and on focus. */
function HintIcon(props: { hint: string }) {
  return (
    <Show when={props.hint}>
      {(hint) => (
        <Tooltip>
          <TooltipTrigger
            render={(trigger) => (
              <span
                {...trigger}
                tabindex="0"
                aria-label={hint()}
                class="inline-flex shrink-0 cursor-help items-center rounded-xs text-muted transition-colors duration-snap ease-out hover:text-secondary"
              >
                <Icon name="info" class="size-3.5" />
              </span>
            )}
          />
          <TooltipPopup variant="glass">{hint()}</TooltipPopup>
        </Tooltip>
      )}
    </Show>
  )
}

function TagPill(props: { node: ElementNode }) {
  const label = () => text(props.node.props.label)
  return (
    <Show when={label()}>
      {(value) => (
        <span
          class={cn(
            "inline-flex items-center rounded-full px-2 py-0.5 text-caption font-medium whitespace-nowrap",
            toneChip(normalizeTone(props.node.props.tone)),
          )}
        >
          {value()}
        </span>
      )}
    </Show>
  )
}

// ── Hero, KPIs and cards ──

interface ParsedFigure {
  readonly prefix: string
  readonly num: number
  readonly decimals: number
  readonly grouped: boolean
  readonly suffix: string
}

function parseGlideFigure(raw: string): ParsedFigure | null {
  const m = /^([^0-9\-+]*?)([-+]?\d[\d,]*(?:\.\d+)?)(.*)$/.exec(raw)
  if (!m) return null
  const numStr = m[2]!
  const num = Number(numStr.replaceAll(",", ""))
  if (!Number.isFinite(num)) return null
  const dot = numStr.indexOf(".")
  return {
    prefix: m[1]!,
    num,
    decimals: dot >= 0 ? numStr.length - dot - 1 : 0,
    grouped: numStr.includes(","),
    suffix: m[3]!,
  }
}

function formatGlideFigure(parsed: ParsedFigure, value: number): string {
  const formatted = parsed.grouped
    ? value.toLocaleString("en-US", {
        minimumFractionDigits: parsed.decimals,
        maximumFractionDigits: parsed.decimals,
      })
    : value.toFixed(parsed.decimals)
  return `${parsed.prefix}${formatted}${parsed.suffix}`
}

/** Smoothly glides HeroMetric numbers on live `$state` updates; instant on first paint and reduced motion. */
function useGlidingFigure(getValue: () => string): () => string {
  const [shown, setShown] = createSignal(untrack(getValue))
  let lastTarget = untrack(getValue)
  let rafId = 0

  onCleanup(() => {
    if (rafId) cancelAnimationFrame(rafId)
  })

  createEffect(
    () => getValue(),
    (next) => {
      if (next === lastTarget) return
      lastTarget = next
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      const duration = speed("snap")
      if (prefersReducedMotion() || duration <= 0) {
        setShown(next)
        return
      }
      const from = parseGlideFigure(untrack(shown))
      const to = parseGlideFigure(next)
      if (!from || !to || from.prefix !== to.prefix || from.suffix !== to.suffix || from.num === to.num) {
        setShown(next)
        return
      }
      let start = -1
      const step = (now: number) => {
        if (start < 0) start = now
        const t = Math.max(0, Math.min(1, (now - start) / duration))
        const eased = 1 - Math.pow(1 - t, 3)
        if (t >= 1) {
          rafId = 0
          setShown(next)
          return
        }
        setShown(formatGlideFigure(to, from.num + (to.num - from.num) * eased))
        rafId = requestAnimationFrame(step)
      }
      rafId = requestAnimationFrame(step)
    },
  )
  return shown
}

function HeroMetricView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const tone = () => normalizeTone(props.node.props.tone)
  const delta = () => text(props.node.props.delta)
  const comparison = () => text(props.node.props.comparison)
  const subtitle = () => text(props.node.props.subtitle)
  const displayFigure = useGlidingFigure(() => figure(props.node.props.value))
  return (
    <div class={cn("flex flex-col gap-1", !props.ctx.inCard() && "rounded-2xl bg-surface-panel p-4 shadow-sm")}>
      <div class="flex items-center justify-between gap-2">
        <span class="truncate text-caption font-medium text-secondary">{text(props.node.props.label)}</span>
        <HintIcon hint={text(props.node.props.hint)} />
      </div>
      <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span class={cn("text-display font-semibold tracking-tight tabular-nums", toneText(tone()))}>
          {displayFigure()}
        </span>
        <Show when={comparison()}>
          {(value) => <span class="text-body text-secondary line-through tabular-nums">{value()}</span>}
        </Show>
        <Show when={delta()}>
          {(value) => (
            <span
              class={cn(
                "inline-flex items-baseline rounded-full px-2 py-0.5 text-caption font-semibold tabular-nums",
                toneChip(tone()),
              )}
            >
              {value()}
            </span>
          )}
        </Show>
      </div>
      <Show when={subtitle()}>
        {(value) => <span class="text-caption text-secondary">{value()}</span>}
      </Show>
    </div>
  )
}

function StatTile(props: { node: ElementNode; inCard: boolean }) {
  const detail = () => text(props.node.props.detail)
  const tone = () => normalizeTone(props.node.props.tone)
  const trend = createMemo(() => {
    const raw = props.node.props.trend
    if (!Array.isArray(raw)) return []
    return raw.filter((v): v is number => typeof v === "number" && Number.isFinite(v))
  })
  return (
    <div
      class={cn(
        "flex min-w-0 flex-col gap-0.5",
        !props.inCard && "rounded-xl bg-surface-panel px-3.5 py-3 shadow-sm",
      )}
    >
      <div class="flex items-center justify-between gap-1.5">
        <span class="truncate text-caption font-medium text-secondary">{text(props.node.props.label)}</span>
        <HintIcon hint={text(props.node.props.hint)} />
      </div>
      <div class="flex items-center gap-2">
        <span
          class={cn(
            "truncate font-semibold tracking-tight tabular-nums",
            props.inCard ? "text-page-title" : "text-title",
            toneText(tone()),
          )}
        >
          {figure(props.node.props.value)}
        </span>
        <Show when={trend().length >= 2}>
          <InlineSparkline values={trend()} tone={tone()} />
        </Show>
      </div>
      <Show when={detail()}>{(value) => <span class="truncate text-caption text-secondary">{value()}</span>}</Show>
    </div>
  )
}

function StatsView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const items = () => asElements(props.node.props.items)
  return (
    <div
      class={
        props.ctx.inCard()
          ? "flex flex-wrap items-start gap-x-8 gap-y-3"
          : statGrid(items().length)
      }
    >
      <For each={items()} keyed={false}>{(item) => <StatTile node={item()} inCard={props.ctx.inCard()} />}</For>
    </div>
  )
}

function SnippetCard(props: { node: ElementNode; inCard: boolean }) {
  const subtitle = () => text(props.node.props.subtitle)
  return (
    <div
      class={cn(
        "flex items-center justify-between gap-3 rounded-lg px-3 py-2.5",
        props.inCard ? "bg-neutral" : "rounded-xl bg-surface-panel px-3.5 py-3 shadow-sm",
      )}
    >
      <div class="flex min-w-0 flex-col gap-0.5">
        <span class="truncate text-body font-medium text-primary">{text(props.node.props.label)}</span>
        <Show when={subtitle()}>{(value) => <span class="truncate text-caption text-secondary">{value()}</span>}</Show>
      </div>
      <span
        class={cn(
          "shrink-0 font-semibold tabular-nums",
          toneText(normalizeTone(props.node.props.tone)),
        )}
      >
        {figure(props.node.props.value)}
      </span>
    </div>
  )
}

function SnippetCardBlockView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const items = () => asElements(props.node.props.items)
  return (
    <div class={factsGrid(items().length)}>
      <For each={items()} keyed={false}>{(item) => <SnippetCard node={item()} inCard={props.ctx.inCard()} />}</For>
    </div>
  )
}

function OverviewCard(props: { node: ElementNode; inCard: boolean }) {
  const tone = () => normalizeTone(props.node.props.tone)
  const delta = () => text(props.node.props.delta)
  const detail = () => text(props.node.props.detail)
  return (
    <div
      class={cn(
        "flex flex-col gap-1.5 rounded-lg px-3.5 py-3",
        props.inCard ? "bg-neutral" : "rounded-xl bg-surface-panel px-4 py-3.5 shadow-sm",
      )}
    >
      <div class="flex items-start justify-between gap-2">
        <span class="min-w-0 truncate text-caption font-medium text-secondary">{text(props.node.props.label)}</span>
        <Show when={delta()}>
          {(value) => (
            <span
              class={cn(
                "shrink-0 rounded-full px-1.5 py-0.5 text-caption font-medium tabular-nums",
                toneChip(tone()),
              )}
            >
              {value()}
            </span>
          )}
        </Show>
      </div>
      <span class={cn("text-page-title font-semibold tracking-tight tabular-nums", toneText(tone()))}>
        {figure(props.node.props.value)}
      </span>
      <Show when={detail()}>{(value) => <span class="text-caption text-secondary">{value()}</span>}</Show>
    </div>
  )
}

function OverviewCardBlockView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const items = () => asElements(props.node.props.items)
  return (
    <div class={overviewGrid(items().length)}>
      <For each={items()} keyed={false}>{(item) => <OverviewCard node={item()} inCard={props.ctx.inCard()} />}</For>
    </div>
  )
}

function CompositeCard(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const subtitle = () => text(props.node.props.subtitle)
  const badge = () => text(props.node.props.badge)
  const footerMetric = () => text(props.node.props.footerMetric)
  const actionLabel = () => text(props.node.props.actionLabel)
  const action = () => props.node.props.action
  return (
    <div
      class={cn(
        "flex flex-col gap-3 rounded-xl p-3.5",
        props.ctx.inCard() ? "bg-neutral" : "bg-surface-panel p-4 shadow-sm",
      )}
    >
      <div class="flex items-start justify-between gap-2">
        <div class="flex min-w-0 flex-col gap-0.5">
          <span class="text-body font-semibold text-primary">{text(props.node.props.title)}</span>
          <Show when={subtitle()}>{(value) => <span class="text-caption text-secondary">{value()}</span>}</Show>
        </div>
        <Show when={badge()}>
          {(value) => (
            <span class="shrink-0 rounded-full bg-fill-ghost-hover px-1.5 py-0.5 text-2xs font-medium text-secondary">
              {value()}
            </span>
          )}
        </Show>
      </div>
      <div class="flex flex-col gap-2.5">{props.ctx.renderValue(() => props.node.props.body)}</div>
      <Show when={footerMetric() || (actionLabel() && action())}>
        <div
          class={cn(
            "mt-auto flex items-center gap-3 rounded-lg bg-neutral px-3 py-2",
            footerMetric() ? "justify-between" : "justify-end",
          )}
        >
          <Show when={footerMetric()}>
            {(value) => <span class="text-body font-semibold text-primary tabular-nums">{value()}</span>}
          </Show>
          <Show when={actionLabel() && action()}>
            <Button
              type="button"
              size="sm-multiline"
              variant="secondary"
              onClick={() => props.ctx.runAction(action())}
            >
              {actionLabel()}
            </Button>
          </Show>
        </div>
      </Show>
    </div>
  )
}

function CompositeCardBlockView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const items = () => asElements(props.node.props.items)
  return (
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <For each={items()} keyed={false}>{(item) => <CompositeCard node={item()} ctx={props.ctx} />}</For>
    </div>
  )
}

function VisualCard(props: { node: ElementNode }) {
  const image = () => safeHref(props.node.props.image)
  const title = () => text(props.node.props.title)
  const caption = () => text(props.node.props.caption)
  const tag = () => text(props.node.props.tag)
  const link = () => safeHref(props.node.props.url)
  const open = (element: HTMLElement) => {
    const src = image()
    if (!src) return
    openLightbox([{ id: nodeKey(props.node), name: title() || "Image", src }], 0, element)
  }
  return (
    <div class="flex flex-col overflow-hidden rounded-xl bg-surface-panel shadow-sm">
      <Show
        when={image()}
        fallback={<div class="aspect-video w-full bg-neutral" />}
      >
        {(src) => (
          <Pressable
            type="button"
            aria-label={`Expand ${title() || "image"}`}
            class="group/visual block w-full cursor-zoom-in overflow-hidden bg-neutral"
            onClick={(event) => open(event.currentTarget)}
          >
            <img
              src={src()}
              alt={title()}
              loading="lazy"
              class="aspect-video w-full object-cover transition-opacity duration-snap ease-out group-hover/visual:opacity-90"
            />
          </Pressable>
        )}
      </Show>
      <div class="flex flex-col gap-1 p-3.5">
        <div class="flex items-start justify-between gap-2">
          <span class="min-w-0 text-body font-medium text-primary">{title()}</span>
          <Show when={link()}>
            {(href) => (
              <a
                href={href()}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open ${title() || "link"}`}
                class="shrink-0 rounded-sm text-muted transition-colors duration-snap ease-out hover:text-primary"
              >
                <Icon name="arrow-square-out" class="size-3.5" />
              </a>
            )}
          </Show>
        </div>
        <Show when={caption()}>{(value) => <span class="text-caption text-secondary">{value()}</span>}</Show>
        <Show when={tag()}>
          {(value) => (
            <span class="mt-0.5 w-fit rounded-full bg-fill-ghost-hover px-2 py-0.5 text-2xs font-medium text-secondary">
              {value()}
            </span>
          )}
        </Show>
      </div>
    </div>
  )
}

function VisualCardBlockView(props: { node: ElementNode }) {
  const items = () => asElements(props.node.props.items)
  return (
    <div class={columnGrid(items().length)}>
      <For each={items()} keyed={false}>{(item) => <VisualCard node={item()} />}</For>
    </div>
  )
}

// ── Lists and editorial rows ──

function EntityRowView(props: { node: ElementNode; inCard: boolean }) {
  const rank = () => text(props.node.props.rank)
  const badge = () => text(props.node.props.badge)
  const detail = () => text(props.node.props.detail)
  const highlight = () => props.node.props.highlight === true
  const tone = () => (highlight() ? "text-primary" : toneText(normalizeTone(props.node.props.tone)))
  return (
    <div
      class={cn(
        "flex items-center gap-3 py-2 text-body",
        props.inCard ? "border-b border-hairline last:border-b-0" /* lint-border-ok: row separators inside an entity list */ : "rounded-lg px-3",
        highlight() ? (props.inCard ? "-mx-2 rounded-lg bg-fill-ghost-hover px-2 font-medium text-primary" : "bg-fill-ghost-hover font-medium text-primary") : "text-primary",
      )}
    >
      <Show when={badge()}>
        {(value) => (
          <span class="grid size-7 shrink-0 place-items-center rounded-full bg-fill-ghost-hover text-2xs font-semibold text-secondary">
            {[...value()].slice(0, 3).join("")}
          </span>
        )}
      </Show>
      <Show when={!badge() && rank()}>
        {(value) => (
          <span class="w-5 shrink-0 text-right font-mono text-caption text-secondary tabular-nums">{value()}</span>
        )}
      </Show>
      <div class="flex min-w-0 flex-1 flex-col">
        <span class="truncate font-medium text-primary">{text(props.node.props.left)}</span>
        <Show when={detail()}>{(value) => <span class="truncate text-caption text-secondary">{value()}</span>}</Show>
      </div>
      <span class={cn("shrink-0 font-semibold tabular-nums", tone())}>{figure(props.node.props.right)}</span>
    </div>
  )
}

function EntityListView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const items = () => asElements(props.node.props.items)
  const title = () => text(props.node.props.title)
  const footer = () => text(props.node.props.footer)
  return (
    <div class="flex flex-col gap-1.5">
      <Show when={title()}>
        {(value) => <span class="text-caption font-medium text-secondary">{value()}</span>}
      </Show>
      <div class={cn("flex flex-col", !props.ctx.inCard() && "gap-0.5 rounded-xl bg-surface-panel p-1.5 shadow-sm")}>
        <For each={items()} keyed={false}>{(item) => <EntityRowView node={item()} inCard={props.ctx.inCard()} />}</For>
      </div>
      <Show when={footer()}>
        {(value) => <span class="text-caption text-secondary">{value()}</span>}
      </Show>
    </div>
  )
}

// ── Typography and media ──

function CardHeaderView(props: { node: ElementNode }) {
  const subtitle = () => text(props.node.props.subtitle)
  const badge = () => text(props.node.props.badge)
  return (
    <div class="flex items-start justify-between gap-3">
      <div class="flex min-w-0 flex-col gap-0.5">
        <span class="text-base font-semibold text-primary">{text(props.node.props.title)}</span>
        <Show when={subtitle()}>{(value) => <span class="text-body text-secondary">{value()}</span>}</Show>
      </div>
      <Show when={badge()}>
        {(value) => (
          <span class="shrink-0 rounded-full bg-fill-ghost-hover px-2 py-0.5 text-2xs font-medium text-secondary">
            {value()}
          </span>
        )}
      </Show>
    </div>
  )
}

function InlineHeaderView(props: { node: ElementNode }) {
  const description = () => text(props.node.props.description)
  return (
    <div class="flex flex-col gap-0.5">
      <span class="text-body font-medium text-primary">{text(props.node.props.title)}</span>
      <Show when={description()}>{(value) => <span class="text-caption text-secondary">{value()}</span>}</Show>
    </div>
  )
}

function TextContentView(props: { node: ElementNode }) {
  const role = () => text(props.node.props.role) || "body"
  const className = () => {
    if (role() === "subtle") return "text-caption text-secondary"
    if (role() === "label") return "text-caption font-medium text-secondary"
    if (role() === "lead") return "text-base text-primary"
    return "text-body text-primary"
  }
  return (
    <p class={className()}>
      <InlineRichText text={text(props.node.props.text)} />
    </p>
  )
}

function CalloutView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const title = () => text(props.node.props.title)
  const tone = () => normalizeTone(props.node.props.tone)
  return (
    <div
      class={cn(
        "flex flex-col gap-0.5 rounded-lg px-3 py-2.5 text-body",
        tone() === "neutral" && props.ctx.inCard() ? "bg-neutral text-primary" : toneSurface(tone()),
      )}
    >
      <Show when={title()}>{(value) => <span class="font-medium text-primary">{value()}</span>}</Show>
      <span class="leading-relaxed">
        <InlineRichText text={text(props.node.props.text)} />
      </span>
    </div>
  )
}

function TagBlockView(props: { node: ElementNode }) {
  return (
    <div class="flex flex-wrap items-center gap-1.5">
      <For each={asElements(props.node.props.tags)} keyed={false}>{(tag) => <TagPill node={tag()} />}</For>
    </div>
  )
}

function CodeBlockView(props: { node: ElementNode }) {
  const language = () => text(props.node.props.language) || "code"
  const code = () => asString(props.node.props.code)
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
        <span class="font-mono">{language()}</span>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          class="size-6 opacity-0 transition-opacity duration-snap ease-out group-hover/code:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          aria-label={copy.copied() ? "Copied code" : "Copy code"}
          title={copy.copied() ? "Copied" : "Copy code"}
          onClick={() => copy.copy(code())}
        >
          <Icon name={copy.copied() ? "check" : "copy"} class="size-3" />
        </Button>
      </div>
      <pre class="overflow-x-auto px-3 pt-1.5 pb-3 font-mono text-caption text-primary">
        <code>{code()}</code>
      </pre>
    </div>
  )
}

function ImageView(props: { node: ElementNode }) {
  const src = () => safeHref(props.node.props.src)
  const alt = () => text(props.node.props.alt) || "Image"
  const caption = () => text(props.node.props.caption)
  const open = (element: HTMLElement) => {
    const href = src()
    if (!href) return
    openLightbox([{ id: nodeKey(props.node), name: alt(), src: href }], 0, element)
  }
  return (
    <Show when={src()}>
      {(href) => (
        <figure class="flex flex-col gap-1.5">
          <Pressable
            type="button"
            aria-label={`Expand ${alt()}`}
            class="group/image block w-full cursor-zoom-in overflow-hidden rounded-xl bg-neutral"
            onClick={(event) => open(event.currentTarget)}
          >
            {/* The box takes the picture's shape before the picture loads, so nothing below it moves when it does. */}
            <img
              src={href()}
              alt={alt()}
              loading="lazy"
              style={{ "aspect-ratio": String(untrack(() => readAspectRatio(href()))) }}
              onLoad={(event) => rememberAspectRatio(href(), event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
              class="max-h-80 w-full object-contain transition-opacity duration-snap ease-out group-hover/image:opacity-90"
            />
          </Pressable>
          <Show when={caption()}>{(value) => <figcaption class="text-caption text-secondary">{value()}</figcaption>}</Show>
        </figure>
      )}
    </Show>
  )
}

function ImageGalleryView(props: { node: ElementNode }) {
  const tiles = () =>
    asElements(props.node.props.images).flatMap((entry, index) => {
      const src = safeHref(entry.props.src)
      return src ? [{ node: entry, src, index }] : []
    })
  const open = (index: number, element: HTMLElement) => {
    const items = tiles().map((tile) => ({
      id: `${nodeKey(props.node)}-${tile.index}`,
      name: text(tile.node.props.alt) || `Image ${tile.index + 1}`,
      src: tile.src,
    }))
    openLightbox(items, index, element)
  }
  return (
    <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      <For each={tiles()} keyed={false}>
        {(tile, index) => (
          <Pressable
            type="button"
            aria-label={`Expand ${text(tile().node.props.alt) || "image"}`}
            class="group/gallery block w-full cursor-zoom-in overflow-hidden rounded-lg bg-neutral"
            onClick={(event) => open(index, event.currentTarget)}
          >
            <img
              src={tile().src}
              alt={text(tile().node.props.alt)}
              loading="lazy"
              class="aspect-square w-full object-cover transition-opacity duration-snap ease-out group-hover/gallery:opacity-90"
            />
          </Pressable>
        )}
      </For>
    </div>
  )
}

function SeparatorView() {
  return <div aria-hidden="true" class="h-px w-full bg-neutral" />
}

// ── Status ──

function ProgressView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const value = () => {
    const raw = props.node.props.value
    const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : undefined
  }
  const pct = () => {
    const raw = value()
    return raw === undefined ? undefined : Math.round(raw * 100)
  }
  const state = () => text(props.node.props.state) || "active"
  const detail = () => text(props.node.props.detail)
  return (
    <div class={cn("flex flex-col gap-2", !props.ctx.inCard() && "rounded-xl bg-surface-panel px-4 py-3 shadow-sm")}>
      <div class="flex items-center justify-between gap-2 text-caption">
        <span class="font-medium text-primary">{text(props.node.props.label)}</span>
        <span class="font-mono text-secondary tabular-nums">
          <Show when={pct() !== undefined} fallback={detail()}>
            {`${pct()}%`}
          </Show>
        </span>
      </div>
      <ProgressBar value={value() ?? null} label={text(props.node.props.label) || "Progress"} tone={state() === "done" ? "done" : state() === "failed" ? "failed" : "active"} />
      <Show when={detail() && pct() !== undefined}>
        {(value) => <span class="text-caption text-secondary">{value()}</span>}
      </Show>
    </div>
  )
}

// ── Layout containers ──

function StackView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const direction = () => text(props.node.props.direction) || "column"
  const gap = () => {
    const raw = text(props.node.props.gap)
    if (raw === "sm") return "gap-1.5"
    if (raw === "lg") return "gap-4"
    return "gap-2.5"
  }
  return (
    <div
      class={cn(
        "flex",
        direction() === "row" ? "flex-row items-start" : "flex-col",
        props.node.props.wrap === true && "flex-wrap",
        gap(),
      )}
    >
      {props.ctx.renderValue(() => props.node.props.children)}
    </div>
  )
}

function GridView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const columns = () => {
    const raw = props.node.props.columns
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN
    return Number.isFinite(n) && n >= 2 && n <= 4 ? Math.round(n) : 2
  }
  const className = () => {
    if (columns() === 4) return "grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4"
    if (columns() === 3) return "grid grid-cols-1 gap-2.5 sm:grid-cols-3"
    return "grid grid-cols-1 gap-2.5 sm:grid-cols-2"
  }
  return <div class={className()}>{props.ctx.renderValue(() => props.node.props.children)}</div>
}

function CarouselView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  return (
    <div
      tabindex="0"
      aria-label="Carousel"
      class="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 [scrollbar-width:thin]"
    >
      <For each={asSlides(props.node.props.slides)} keyed={false}>
        {(slide) => (
          <div class="min-w-64 flex-none snap-start rounded-xl bg-surface-panel p-3.5 shadow-sm flex flex-col gap-2.5">
            {props.ctx.renderValue(slide)}
          </div>
        )}
      </For>
    </div>
  )
}

function TabsView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const tabs = createMemo(() => asElements(props.node.props.items, "TabItem"))
  const first = () => text(tabs()[0]?.props.value) || "tab-0"
  const field = createMemo(() =>
    props.ctx.resolveField<string>(nodeKey(props.node), "active", props.node.props.active, first()),
  )
  const [local, setLocal] = createSignal<string | undefined>(undefined)
  const hasTab = (val: string | undefined) =>
    typeof val === "string" && tabs().some((tab) => text(tab.props.value) === val)
  const active = () => {
    const value = field().value
    if (hasTab(value)) return value
    const loc = local()
    if (hasTab(loc)) return loc!
    return first()
  }
  const change = (next: string | null) => {
    if (!next) return
    setLocal(next)
    field().setValue(next)
  }
  return (
    <Tabs value={active()} onValueChange={change} class="flex flex-col gap-2.5">
      <TabsList aria-label="Sections">
        <TabsIndicator />
        <For each={tabs()} keyed={false}>
          {(tab) => (
            <TabsTab value={text(tab().props.value)}>
              <span>{text(tab().props.label)}</span>
              <Show when={text(tab().props.badge)}>
                {(badge) => (
                  <span class="rounded-sm bg-fill-ghost-hover px-1 py-0.5 font-mono text-2xs text-secondary">{badge()}</span>
                )}
              </Show>
            </TabsTab>
          )}
        </For>
      </TabsList>
      <For each={tabs()} keyed={false}>
        {(tab) => (
          <TabsPanel value={text(tab().props.value)} class="flex flex-col gap-2.5">
            {props.ctx.renderValue(() => tab().props.content)}
          </TabsPanel>
        )}
      </For>
    </Tabs>
  )
}

function SectionView(props: { node: ElementNode; ctx: OpenUIRenderContext; foldable: boolean }) {
  const title = () => text(props.node.props.title)
  const subtitle = () => text(props.node.props.subtitle)
  const surfaceClass = () => (props.ctx.inCard() ? "rounded-lg bg-neutral" : "rounded-xl bg-surface-panel shadow-sm")
  return (
    <Show
      when={props.foldable}
      fallback={
        <div class={cn("flex flex-col gap-2.5 px-3.5 py-3", surfaceClass())}>
          <div class="flex flex-col gap-0.5">
            <span class="text-body font-semibold text-primary">{title()}</span>
            <Show when={subtitle()}>{(value) => <span class="text-caption text-secondary">{value()}</span>}</Show>
          </div>
          <div class="flex flex-col gap-2.5">{props.ctx.renderValue(() => props.node.props.content)}</div>
        </div>
      }
    >
      <Collapsible defaultOpen class={surfaceClass()}>
        <CollapsibleTrigger class="group/section flex w-full items-center justify-between gap-3 rounded-lg px-3.5 py-2.5 text-left transition-colors duration-snap ease-out hover:bg-fill-ghost-hover">
          <div class="flex min-w-0 flex-col gap-0.5">
            <span class="truncate text-body font-medium text-primary">{title()}</span>
            <Show when={subtitle()}>{(value) => <span class="truncate text-caption text-secondary">{value()}</span>}</Show>
          </div>
          <Icon
            name="caret-down"
            class="size-3.5 shrink-0 text-secondary transition-transform duration-snap ease-out group-data-[open]/section:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div class="flex flex-col gap-2.5 px-3.5 pt-0.5 pb-3.5">
            {props.ctx.renderValue(() => props.node.props.content)}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </Show>
  )
}

function SectionBlockView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const foldable = () => props.node.props.foldable !== false
  return (
    <div class="flex flex-col gap-2">
      <For each={asElements(props.node.props.sections, "SectionItem")} keyed={false}>
        {(section) => <SectionView node={section()} ctx={props.ctx} foldable={foldable()} />}
      </For>
    </div>
  )
}

function DisclosureView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const title = () => text(props.node.props.title)
  const subtitle = () => text(props.node.props.subtitle)
  return (
    <Collapsible
      defaultOpen={props.node.props.defaultOpen === true}
      class={props.ctx.inCard() ? "rounded-lg bg-neutral" : "rounded-xl bg-surface-panel shadow-sm"}
    >
      <CollapsibleTrigger class="group/disclosure flex w-full items-center justify-between gap-3 rounded-lg px-3.5 py-2.5 text-left transition-colors duration-snap ease-out hover:bg-fill-ghost-hover">
        <div class="flex min-w-0 flex-col gap-0.5">
          <span class="truncate text-body font-medium text-primary">{title()}</span>
          <Show when={subtitle()}>{(value) => <span class="truncate text-caption text-secondary">{value()}</span>}</Show>
        </div>
        <Icon
          name="caret-down"
          class="size-3.5 shrink-0 text-secondary transition-transform duration-snap ease-out group-data-[open]/disclosure:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div class="flex flex-col gap-2.5 px-3.5 pt-0.5 pb-3.5">
          {props.ctx.renderValue(() => props.node.props.content)}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  )
}

function ModalView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  const emphasis = () => text(props.node.props.emphasis)
  const description = () => text(props.node.props.description)
  return (
    <Dialog>
      <DialogTrigger
        render={(trigger) => (
          <Button
            {...trigger}
            type="button"
            size="sm-multiline"
            variant={emphasis() === "primary" ? "default" : emphasis() === "quiet" ? "ghost" : "secondary"}
            class="w-fit gap-1.5"
          >
            <span>{text(props.node.props.triggerLabel)}</span>
            <Icon name="arrow-square-out" class="size-3.5" />
          </Button>
        )}
      />
      <DialogPopup class="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{text(props.node.props.title)}</DialogTitle>
          <Show when={description()}>{(value) => <DialogDescription>{value()}</DialogDescription>}</Show>
        </DialogHeader>
        <DialogPanel class="flex flex-col gap-3">
          {props.ctx.renderValue(() => props.node.props.content)}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  )
}

// ── Follow-ups ──

function FollowUpButtons(props: { items: readonly Record<string, unknown>[]; ctx: OpenUIRenderContext }) {
  return (
    <div class="flex flex-wrap items-center gap-1.5">
      <For each={props.items} keyed={false}>
        {(item) => {
          const label = () => text(item().label)
          const prompt = () => text(item().prompt) || label()
          return (
            <Show when={label()}>
              {(value) => (
                <Button
                  type="button"
                  size="sm-multiline"
                  variant="ghost"
                  class="gap-1.5 rounded-full bg-neutral px-3 py-1.5 text-left text-secondary hover:bg-fill-ghost-hover hover:text-primary"
                  onClick={() => {
                    const message = prompt()
                    if (message) props.ctx.onSend(message)
                  }}
                >
                  <span class="wrap-anywhere">{value()}</span>
                  <Icon name="arrow-up" class="size-3 shrink-0 rotate-90 text-muted" />
                </Button>
              )}
            </Show>
          )
        }}
      </For>
    </div>
  )
}

function FollowUpBlockView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  return <FollowUpButtons items={asItemProps(props.node.props.items)} ctx={props.ctx} />
}

function FollowUpItemView(props: { node: ElementNode; ctx: OpenUIRenderContext }) {
  return <FollowUpButtons items={[props.node.props]} ctx={props.ctx} />
}

const DISPLAY_COMPONENTS = new Set<string>([
  "HeroMetric",
  "Stats",
  "StatItem",
  "SnippetCardBlock",
  "SnippetCardItem",
  "OverviewCardBlock",
  "OverviewCardItem",
  "CompositeCardBlock",
  "CompositeCardItem",
  "VisualCardBlock",
  "VisualCardItem",
  "EntityList",
  "EntityRow",
  "CardHeader",
  "InlineHeader",
  "TextContent",
  "Callout",
  "TagBlock",
  "Tag",
  "CodeBlock",
  "Image",
  "ImageGallery",
  "Separator",
  "Progress",
  "Stack",
  "Grid",
  "Carousel",
  "Tabs",
  "TabItem",
  "SectionBlock",
  "SectionItem",
  "Disclosure",
  "Modal",
  "FollowUpBlock",
  "FollowUpItem",
])

export function renderDisplayNode(
  typeName: string,
  getNode: () => ElementNode,
  ctx: OpenUIRenderContext,
): JSX.Element | undefined {
  if (!DISPLAY_COMPONENTS.has(typeName)) return undefined
  switch (typeName) {
    case "HeroMetric":
      return <HeroMetricView node={getNode()} ctx={ctx} />
    case "Stats":
      return <StatsView node={getNode()} ctx={ctx} />
    case "StatItem":
      return <StatTile node={getNode()} inCard={ctx.inCard()} />
    case "SnippetCardBlock":
      return <SnippetCardBlockView node={getNode()} ctx={ctx} />
    case "SnippetCardItem":
      return <SnippetCard node={getNode()} inCard={ctx.inCard()} />
    case "OverviewCardBlock":
      return <OverviewCardBlockView node={getNode()} ctx={ctx} />
    case "OverviewCardItem":
      return <OverviewCard node={getNode()} inCard={ctx.inCard()} />
    case "CompositeCardBlock":
      return <CompositeCardBlockView node={getNode()} ctx={ctx} />
    case "CompositeCardItem":
      return <CompositeCard node={getNode()} ctx={ctx} />
    case "VisualCardBlock":
      return <VisualCardBlockView node={getNode()} />
    case "VisualCardItem":
      return <VisualCard node={getNode()} />
    case "EntityList":
      return <EntityListView node={getNode()} ctx={ctx} />
    case "EntityRow":
      return (
        <div class={cn(!ctx.inCard() && "rounded-xl bg-surface-panel p-1.5 shadow-sm")}>
          <EntityRowView node={getNode()} inCard={ctx.inCard()} />
        </div>
      )
    case "CardHeader":
      return <CardHeaderView node={getNode()} />
    case "InlineHeader":
      return <InlineHeaderView node={getNode()} />
    case "TextContent":
      return <TextContentView node={getNode()} />
    case "Callout":
      return <CalloutView node={getNode()} ctx={ctx} />
    case "TagBlock":
      return <TagBlockView node={getNode()} />
    case "Tag":
      return <TagPill node={getNode()} />
    case "CodeBlock":
      return <CodeBlockView node={getNode()} />
    case "Image":
      return <ImageView node={getNode()} />
    case "ImageGallery":
      return <ImageGalleryView node={getNode()} />
    case "Separator":
      return <SeparatorView />
    case "Progress":
      return <ProgressView node={getNode()} ctx={ctx} />
    case "Stack":
      return <StackView node={getNode()} ctx={ctx} />
    case "Grid":
      return <GridView node={getNode()} ctx={ctx} />
    case "Carousel":
      return <CarouselView node={getNode()} ctx={ctx} />
    case "Tabs":
      return <TabsView node={getNode()} ctx={ctx} />
    case "TabItem":
      return <div class="flex flex-col gap-2.5">{ctx.renderValue(() => getNode().props.content)}</div>
    case "SectionBlock":
      return <SectionBlockView node={getNode()} ctx={ctx} />
    case "SectionItem":
      return <SectionView node={getNode()} ctx={ctx} foldable />
    case "Disclosure":
      return <DisclosureView node={getNode()} ctx={ctx} />
    case "Modal":
      return <ModalView node={getNode()} ctx={ctx} />
    case "FollowUpBlock":
      return <FollowUpBlockView node={getNode()} ctx={ctx} />
    case "FollowUpItem":
      return <FollowUpItemView node={getNode()} ctx={ctx} />
  }
  return undefined
}
