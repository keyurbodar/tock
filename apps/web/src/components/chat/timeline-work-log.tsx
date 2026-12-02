import type { JSX } from "@solidjs/web"
import { createContext, createSignal, createUniqueId, onCleanup, onSettled, Show, useContext } from "solid-js"
import type { ToolActivityIcon } from "@tock/client/contracts/index"
import type { WorkEntryIconName } from "@tock/client/timeline/TimelineToolActivityIcon"
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import { m } from "@tock/client/i18n"
import { Icon, type IconName } from "~/components/ui/icon"
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { Pressable } from "~/components/ui/button"
import { cn } from "~/lib/utils"

/**
 * t3code's work log parts (t3code:apps/web/src/components/chat/WorkLog.tsx, TimelineRowParts.tsx,
 * TimelineToolActivityIcon.tsx and components/AnimatedHeight.tsx @f0a25747) in Solid. Structure and class strings
 * are t3code's; icons are Tock's own (Phosphor), sized by t3code's classes.
 */

export const ariaBool = (value: boolean | undefined) => (value === undefined ? undefined : value ? "true" : "false")

export const ChevronRightIcon = (props: { class?: string }) => <Icon name="caret-right" class={props.class} />
export const CircleAlertIcon = (props: { class?: string }) => <Icon name="warning-circle" class={props.class} />
export const XIcon = (props: { class?: string }) => <Icon name="x" class={props.class} />

// ---- WorkLog.tsx ----

const GroupedRows = createContext(false)

/** Groups may span virtualized timeline items. Each part owns its trailing space. */
export function WorkLogBlock(props: { layout?: "standalone" | "group-header" | "group-content"; continues?: boolean | undefined; children: JSX.Element }) {
  return <div class={props.continues || props.layout === "group-header" ? "pb-0" : props.layout === "group-content" ? "pb-1" : "pb-2"}>{props.children}</div>
}

export function WorkLogList(props: { children: JSX.Element }) {
  return (
    <GroupedRows value>
      <div class="flex min-w-0 flex-col">{props.children}</div>
    </GroupedRows>
  )
}

type RowContent = { icon?: JSX.Element; label: JSX.Element; trailing?: JSX.Element; wrapLabel?: boolean }

const focusRingClassName = "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"

export type LineProps = { role?: "button"; tabIndex?: 0; "aria-label"?: string; "aria-expanded"?: boolean; "aria-controls"?: string; onKeyDown?: (event: KeyboardEvent) => void }

function WorkLogLine(props: RowContent & LineProps) {
  return (
    <div
      role={props.role}
      tabindex={props.tabIndex}
      aria-label={props["aria-label"]}
      aria-expanded={ariaBool(props["aria-expanded"])}
      aria-controls={props["aria-controls"]}
      onKeyDown={(event) => props.onKeyDown?.(event)}
      class={cn("flex min-h-6 min-w-0 gap-1.5 text-sm leading-relaxed select-none [&_*]:select-none", props.wrapLabel ? "items-start" : "items-center", props.role === "button" && focusRingClassName)}
    >
      <div class="flex min-w-0 flex-1 items-baseline gap-1.5">
        <Show when={props.icon}>
          <span class="relative w-6 shrink-0 leading-0">
            <span class="inline-block size-6 overflow-hidden align-[calc(0.5cap_-_0.75rem)]">
              <span class="flex size-full items-center justify-center">{props.icon}</span>
            </span>
          </span>
        </Show>
        <div class={cn("min-w-0 flex-1 text-secondary-label", !props.wrapLabel && "truncate [&_*]:whitespace-nowrap")}>{props.label}</div>
      </div>
      {props.trailing}
    </div>
  )
}

function rowClassName(grouped: boolean, interactive: boolean, focusable = interactive) {
  return cn("group/timeline-row relative w-full min-w-0 rounded-md px-0.5 text-left transition-colors", grouped ? "py-0" : "py-0.5", interactive && "cursor-pointer", focusable && focusRingClassName)
}

/** t3code renders a plain button here; Tock's press targets are ui-sdk's Button. */
export function WorkLogButton(props: RowContent & { "aria-label"?: string; "aria-expanded"?: boolean; onClick: () => void }) {
  const grouped = useContext(GroupedRows)
  return (
    <Pressable class={rowClassName(grouped, true)} aria-label={props["aria-label"]} aria-expanded={ariaBool(props["aria-expanded"])} onClick={() => props.onClick()}>
      <WorkLogLine icon={props.icon} label={props.label} trailing={props.trailing} wrapLabel={props.wrapLabel} />
    </Pressable>
  )
}

/**
 * Div disclosure permits selectable detail and nested actions. `toggle` goes on
 * the header line only: assistive tech hides a button's children.
 */
export function WorkLogRow(props: RowContent & { toggle?: LineProps | undefined; onClick?: (() => void) | undefined; children?: JSX.Element; entryId?: string; itemType?: string; visibility?: string; role?: "group"; "aria-label"?: string }) {
  const grouped = useContext(GroupedRows)
  const detailsId = createUniqueId()
  return (
    <div role={props.role} aria-label={props["aria-label"]} class={rowClassName(grouped, props.onClick !== undefined, false)} onClick={() => props.onClick?.()} data-work-entry-id={props.entryId} data-v2-item-type={props.itemType} data-v2-item-visibility={props.visibility}>
      <WorkLogLine aria-controls={props.toggle ? detailsId : undefined} {...props.toggle} icon={props.icon} label={props.label} trailing={props.trailing} wrapLabel={props.wrapLabel} />
      <Show when={props.toggle} fallback={props.children}>
        <div id={detailsId}>
          <AnimatedHeight>{props.children}</AnimatedHeight>
        </div>
      </Show>
    </div>
  )
}

const LIVE_EDGE_PX = 4

export function WorkLogDetails(props: { children: JSX.Element; kind?: "text" | "panel" | "media"; followLive?: boolean }) {
  let scroller: HTMLDivElement | undefined
  let atLiveEdge = true
  const pin = () => {
    if (props.followLive && atLiveEdge && scroller) scroller.scrollTop = scroller.scrollHeight
  }
  onSettled(() => {
    if (!scroller) return
    const observer = new MutationObserver(pin)
    observer.observe(scroller, { childList: true, subtree: true, characterData: true })
    pin()
    return () => observer.disconnect()
  })
  const kind = () => props.kind ?? "text"
  return (
    <div
      ref={(el: HTMLDivElement) => (scroller = el)}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
        atLiveEdge = scrollHeight - scrollTop - clientHeight <= LIVE_EDGE_PX
      }}
      class={cn("cursor-auto", kind() === "text" ? "ms-7 flex max-h-96 flex-col gap-3 overflow-auto [scrollbar-width:thin] px-0.5 py-1 select-text" : kind() === "panel" ? "mt-0.5 mb-1.5 pb-2" : "mt-1")}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {props.children}
    </div>
  )
}

// ---- TimelineRowParts.tsx ----

export const MESSAGE_HEADING_LEVEL = 3

/** Tock has no timestamp-format setting, so rows use t3code's default ("locale"). */
export function TimelineRowTimestamp(props: { createdAt: string; class?: string; alwaysVisible?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={(trigger) => <span {...(trigger as object)} />}
        class={cn(
          "pointer-events-none absolute me-1 shrink-0 whitespace-nowrap rounded-md text-muted-foreground text-xs tabular-nums opacity-0 group-hover/timeline-row:pointer-events-auto group-hover/timeline-row:static group-hover/timeline-row:opacity-100 group-focus-within/timeline-row:pointer-events-auto group-focus-within/timeline-row:static group-focus-within/timeline-row:opacity-100",
          props.alwaysVisible && "pointer-events-auto static opacity-100",
          props.class,
        )}
      >
        {formatDayAwareTimestamp(props.createdAt, "locale", undefined, undefined, m)}
      </TooltipTrigger>
      <TooltipPopup>{formatChatTimestampTooltip(props.createdAt, "locale", m)}</TooltipPopup>
    </Tooltip>
  )
}

export function ActivityShimmerOverlay(props: { children: JSX.Element; class?: string }) {
  return (
    <span aria-hidden="true" class="live-activity-focus pointer-events-none absolute inset-y-0 select-none">
      <span class="live-activity-focus-counter block">
        <span class={cn("live-activity-focus-aligned block text-foreground", props.class)}>{props.children}</span>
      </span>
    </span>
  )
}

// ---- TimelineToolActivityIcon.tsx ----

export const failedToolIconClassName = "text-tool-error-icon/40"

export function toolIconAcceptsTint(toolIcon: ToolActivityIcon | undefined): boolean {
  return toolIcon === undefined
}

/**
 * Tock's tools carry no website, logo or native-app icon (t3code's image icons), so the named icon always draws, as
 * Tock's glyph for t3code's lucide one. Tock's set has no hammer, bot or T3 mark: those take its wrench and sparkle.
 */
export function ToolActivityIconView(props: { icon: ToolActivityIcon | undefined; fallbackName: WorkEntryIconName; class: string; muted: boolean }) {
  return <Icon name={WORK_ENTRY_ICONS[props.fallbackName]} class={cn(props.class, props.muted && "opacity-70 light:brightness-60")} />
}

const WORK_ENTRY_ICONS: Record<WorkEntryIconName, IconName> = {
  bot: "sparkle",
  brain: "brain",
  browser: "browser",
  check: "check",
  "list-todo": "list-checks",
  "circle-alert": "warning-circle",
  computer: "browser",
  code: "code",
  device: "device-mobile",
  eye: "eye",
  globe: "globe",
  hammer: "wrench",
  "message-circle": "chat-circle",
  search: "magnifying-glass",
  "square-pen": "note-pencil",
  terminal: "terminal-window",
  "pull-request": "git-branch",
  "t3-code": "sparkle",
  wrench: "wrench",
  x: "x",
  zap: "lightning",
}

// ---- components/AnimatedHeight.tsx ----

const HEIGHT_TRANSITION_FALLBACK_MS = 250

export function AnimatedHeight(props: { children: JSX.Element; holdHeight?: boolean }) {
  let content: HTMLDivElement | undefined
  const [state, setState] = createSignal<{ readonly height: number | null; readonly isClipping: boolean }>({ height: null, isClipping: false })
  let fallback = 0
  const endClip = () => setState((current) => (current.isClipping ? { ...current, isClipping: false } : current))
  onSettled(() => {
    if (props.holdHeight || !content) return
    const element = content
    let first = 0
    let second = 0
    const update = () => {
      const next = Math.ceil(element.scrollHeight || element.getBoundingClientRect().height)
      const current = state()
      if (current.height === next) return
      clearTimeout(fallback)
      if (current.height !== null) fallback = window.setTimeout(endClip, HEIGHT_TRANSITION_FALLBACK_MS)
      setState({ height: next, isClipping: current.height !== null })
    }
    const afterPaint = () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
      update()
      first = requestAnimationFrame(() => {
        update()
        second = requestAnimationFrame(update)
      })
    }
    afterPaint()
    const observer = new ResizeObserver(afterPaint)
    observer.observe(element)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  })
  onCleanup(() => clearTimeout(fallback))
  return (
    <div
      data-slot="animated-height"
      class="transition-[height] duration-200 ease-out motion-reduce:transition-none [overflow-clip-margin:2px]"
      style={state().height === null ? undefined : { height: state().height + "px", overflow: props.holdHeight || state().isClipping ? "clip" : "visible" }}
      onTransitionEnd={(event) => {
        if (event.target !== event.currentTarget || event.propertyName !== "height") return
        endClip()
      }}
    >
      <div ref={(el: HTMLDivElement) => (content = el)} style={props.holdHeight ? { height: "100%" } : undefined}>
        {props.children}
      </div>
    </div>
  )
}
