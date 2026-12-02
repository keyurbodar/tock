import type { JSX } from "@solidjs/web"
import { type Accessor, createContext, createEffect, createSignal, onCleanup, untrack, useContext } from "solid-js"
import { cn } from "~/lib/utils"

import { Tooltip, TooltipPopup, useTooltipScrollTracker } from "./tooltip"

// t3code:apps/web/src/components/ui/shared-tooltip.tsx @f0a25747. Base UI's tooltip timing: open after a rest, reopen
// at once right after another closed.
const OPEN_DELAY_MS = 600
const REOPEN_WINDOW_MS = 400
// Time to travel from the trigger into a hoverable popup.
const CLOSE_GRACE_MS = 100

export interface SharedTooltipContent {
  readonly render: () => JSX.Element
  /** Comparable key that changes whenever `render()` output changes while open. */
  readonly contentKey?: unknown
  readonly side?: "top" | "bottom" | "left" | "right"
  readonly align?: "start" | "center" | "end"
  readonly sideOffset?: number
  readonly variant?: "default" | "glass" | "code"
  readonly className?: string
}

interface SharedTooltipState extends SharedTooltipContent {
  readonly anchor: HTMLElement
  readonly open: boolean
}

interface HoveredTrigger {
  readonly content: SharedTooltipContent
  readonly onHover: () => void
}

interface SharedTooltipApi {
  hover(anchor: HTMLElement, content: SharedTooltipContent, onHover: () => void): void
  leave(anchor: HTMLElement, relatedTarget: EventTarget | null): void
  show(anchor: HTMLElement, content: SharedTooltipContent, immediate: boolean): void
  refresh(anchor: HTMLElement, content: SharedTooltipContent): void
  hide(anchor: HTMLElement): void
  /** A press closes it at once, as Base UI's closeOnClick does. */
  dismiss(anchor: HTMLElement): void
  /** An unmounting trigger drops its own pending open and closes the popup only if it is its. */
  release(anchor: HTMLElement): void
  holdOpen(): void
}

function setAriaDescribedBy(element: HTMLElement, id: string, present: boolean) {
  const tokens = (element.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)
  const next = present
    ? tokens.includes(id)
      ? tokens
      : [...tokens, id]
    : tokens.filter((token) => token !== id)
  if (next.length > 0) element.setAttribute("aria-describedby", next.join(" "))
  else element.removeAttribute("aria-describedby")
}

const SharedTooltipContext = createContext<SharedTooltipApi | null>(null)

/**
 * One tooltip for many triggers: a long message would otherwise mount a UI tooltip per link and file chip, and almost
 * none of them are ever hovered.
 */
export function SharedTooltipProvider(props: { children: JSX.Element }) {
  const popupId = `shared-tooltip-${Math.random().toString(36).slice(2, 10)}`
  const [state, setState] = createSignal<SharedTooltipState | null>(null, { equals: false })
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: SharedTooltipState | null = null
  let lastClosedAt = 0
  let current: SharedTooltipState | null = null
  const hovered = new WeakMap<HTMLElement, HoveredTrigger>()

  const commit = (next: SharedTooltipState | null) => {
    current = next
    setState(next)
  }
  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending = null
  }
  const findHoveredAncestor = (relatedTarget: EventTarget | null): [HTMLElement, HoveredTrigger] | null => {
    let node: Node | null = relatedTarget instanceof Node ? relatedTarget : null
    while (node) {
      if (node instanceof HTMLElement) {
        const entry = hovered.get(node)
        if (entry) return [node, entry]
      }
      node = node.parentNode
    }
    return null
  }

  const show: SharedTooltipApi["show"] = (anchor, content, immediate) => {
    clearTimer()
    // t3code flushes a first mount open through React so the popup does not slide in from (0,0); Solid writes the
    // closed state and opens in the same tick, which is the same thing.
    if (!current) commit({ ...content, anchor, open: false })
    const open = current?.open === true
    const reopen = performance.now() - lastClosedAt < REOPEN_WINDOW_MS
    if (immediate || open || reopen) {
      commit({ ...content, anchor, open: true })
      return
    }
    pending = { ...content, anchor, open: true }
    timer = setTimeout(() => {
      const next = pending
      pending = null
      if (next) commit(next)
    }, OPEN_DELAY_MS)
  }
  const hover: SharedTooltipApi["hover"] = (anchor, content, onHover) => {
    hovered.set(anchor, { content, onHover })
    show(anchor, content, false)
    onHover()
  }
  const hide: SharedTooltipApi["hide"] = (anchor) => {
    if (pending?.anchor === anchor) {
      clearTimer()
      return
    }
    if (current?.anchor !== anchor || !current.open) return
    clearTimer()
    timer = setTimeout(() => {
      if (current?.open) lastClosedAt = performance.now()
      if (current) commit({ ...current, open: false })
    }, CLOSE_GRACE_MS)
  }

  const api: SharedTooltipApi = {
    hover,
    leave(anchor, relatedTarget) {
      hovered.delete(anchor)
      const isOwnActive = current?.anchor === anchor && current.open
      const isOwnPending = pending?.anchor === anchor
      if (isOwnActive || isOwnPending) {
        // Moving back onto an enclosing trigger fires no pointerenter there, so restore it here.
        const ancestor = findHoveredAncestor(relatedTarget)
        if (ancestor) {
          const [parentAnchor, parentEntry] = ancestor
          hover(parentAnchor, parentEntry.content, parentEntry.onHover)
          return
        }
      }
      hide(anchor)
    },
    show,
    refresh(anchor, content) {
      const existingHover = hovered.get(anchor)
      if (existingHover) hovered.set(anchor, { ...existingHover, content })
      if (pending?.anchor === anchor) {
        pending = { ...pending, ...content }
      }
      const active = current
      if (!active || active.anchor !== anchor) return
      if (
        active.contentKey === content.contentKey &&
        active.side === content.side &&
        active.align === content.align &&
        active.sideOffset === content.sideOffset &&
        active.variant === content.variant &&
        active.className === content.className
      ) {
        return
      }
      commit({ ...active, ...content })
    },
    hide,
    dismiss(anchor) {
      clearTimer()
      if (current?.anchor !== anchor) return
      if (current.open) lastClosedAt = 0
      commit({ ...current, open: false })
    },
    release(anchor) {
      hovered.delete(anchor)
      if (pending?.anchor === anchor) clearTimer()
      if (current?.anchor === anchor && current.open) {
        commit({ ...current, open: false })
      }
    },
    holdOpen() {
      clearTimer()
    },
  }

  onCleanup(clearTimer)

  createEffect(
    () => (state()?.open ? state()!.anchor : null),
    (active) => {
      if (!active) return
      setAriaDescribedBy(active, popupId, true)
      onCleanup(() => setAriaDescribedBy(active, popupId, false))
    },
  )

  return (
    <SharedTooltipContext value={api}>
      {props.children}
      {(() => {
        const active = state()
        if (!active) return null
        return (
          <Tooltip
            open={active.open}
            onOpenChange={(open: boolean) => {
              if (!open) api.hide(active.anchor)
            }}
          >
            <TooltipPopup
              id={popupId}
              anchor={active.anchor}
              side={active.side ?? "top"}
              align={active.align ?? "center"}
              sideOffset={active.sideOffset ?? 4}
              variant={active.variant ?? "default"}
              class={cn("pointer-events-auto", active.className)}
              onMouseEnter={() => api.holdOpen()}
              onMouseLeave={() => api.hide(active.anchor)}
            >
              {active.render()}
            </TooltipPopup>
          </Tooltip>
        )
      })()}
    </SharedTooltipContext>
  )
}

export interface SharedTooltipTriggerProps {
  onPointerEnter: (event: PointerEvent & { currentTarget: HTMLElement; pointerType: string }) => void
  onPointerLeave: (event: PointerEvent & { currentTarget: HTMLElement; relatedTarget: EventTarget | null }) => void
  onFocus: (event: FocusEvent & { currentTarget: HTMLElement; target: EventTarget | null }) => void
  onBlur: (event: FocusEvent & { currentTarget: HTMLElement }) => void
  onPointerDown: (event: PointerEvent & { currentTarget: HTMLElement }) => void
}

/**
 * The handlers that show `content` on the shared tooltip, or null outside a SharedTooltipProvider.
 * A disabled trigger opens nothing, and closes the tooltip if it was showing.
 */
export function useSharedTooltip(getContent: Accessor<SharedTooltipContent>, getEnabled: Accessor<boolean> = () => true): SharedTooltipTriggerProps | null {
  const api = useContext(SharedTooltipContext)
  if (!api) return null
  const scrollTracker = useTooltipScrollTracker()
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null)
  // Refreshes an open shared tooltip when its trigger's label changes, and closes it when the trigger is disabled.
  createEffect(
    () => ({ element: anchor(), content: getContent(), enabled: getEnabled() }),
    ({ element, content, enabled }) => {
      if (!element) return
      if (enabled) api.refresh(element, content)
      // Only this trigger's own pending open or popup; another trigger's must survive.
      else api.release(element)
    },
  )
  // A removed trigger fires no pointerleave, so it must close the popup anchored to it.
  onCleanup(() => {
    const element = untrack(anchor)
    if (element) api.release(element)
  })
  return {
    // Touch never opens it, as Base UI's mouseOnly trigger; taps also send compatibility mouse events.
    onPointerEnter: (event) => {
      if (event.pointerType === "touch" || !getEnabled()) return
      const trigger = event.currentTarget
      setAnchor(trigger)
      // Scrolling the timeline closes it, as it does a TooltipTrigger's.
      api.hover(trigger, getContent(), () => scrollTracker?.hover(trigger, api, () => api.dismiss(trigger)))
    },
    onPointerLeave: (event) => api.leave(event.currentTarget, event.relatedTarget),
    // Keyboard focus shows it at once, as Base UI does.
    onFocus: (event) => {
      // A wrapper's handler sees focus bubble from the control inside it, so check the focused element.
      const focused = event.target instanceof Element ? event.target : event.currentTarget
      if (getEnabled() && focused.matches(":focus-visible")) {
        setAnchor(event.currentTarget)
        api.show(event.currentTarget, getContent(), true)
      }
    },
    onBlur: (event) => api.hide(event.currentTarget),
    onPointerDown: (event) => api.dismiss(event.currentTarget),
  }
}

/**
 * A tooltip on `render`: the shared one inside a SharedTooltipProvider, Base UI's otherwise. t3code clones the element
 * with the shared handlers, as React allows; Solid passes them to `render` to spread.
 */
export function SharedTooltipTrigger(props: {
  render: (trigger: SharedTooltipTriggerProps) => JSX.Element
  label: JSX.Element
  side?: SharedTooltipContent["side"]
  align?: SharedTooltipContent["align"]
  sideOffset?: SharedTooltipContent["sideOffset"]
  variant?: SharedTooltipContent["variant"]
  className?: SharedTooltipContent["className"]
  disabled?: boolean
}) {
  const content = (): SharedTooltipContent => ({
    render: () => props.label,
    contentKey: props.label,
    side: props.side,
    align: props.align,
    sideOffset: props.sideOffset,
    variant: props.variant,
    className: props.className,
  })
  const tooltip = useSharedTooltip(content, () => !props.disabled)
  if (tooltip) return props.render(tooltip)
  return (
    <Tooltip disabled={props.disabled}>
      <TooltipPopup side={props.side} align={props.align} sideOffset={props.sideOffset} variant={props.variant} class={props.className}>
        {props.label}
      </TooltipPopup>
    </Tooltip>
  )
}
