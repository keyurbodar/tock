import type { JSX } from "@solidjs/web"
import { createContext, type ComponentProps, omit, onCleanup, untrack, useContext } from "solid-js"
import * as T from "@ui-sdk/solid/tooltip"
import { cn } from "~/lib/utils"

/**
 * Tooltips, t3code's (t3code:apps/web/src/components/ui/tooltip.tsx @f0a25747) on ui-sdk Tooltip. ui-sdk opens after
 * Base UI's 600 ms rest, groups like t3code's shared tooltip (once one is open, or just was, the next opens at once and
 * gets data-instant) and draws positioner and popup as one element, so t3code's two class lists sit on it together.
 * Its scale-and-fade is t3code's, so it opts into motion.
 *
 * The scroll tracker is t3code's too (tooltip.tsx:23-88): a tooltip whose trigger scrolls out from under the pointer
 * closes, unless keyboard focus is on it, and a TooltipScrollDismissArea is the scroller that does it.
 */
export const { createTooltipController } = T

type TooltipActionsRef = { close: () => void }

// The compiler freezes context values; update hovered tooltips through calls instead of shared ref writes.
function createTooltipHoverTracker() {
  let hovered: { trigger: HTMLElement; owner: object; close: () => void } | null = null
  return {
    hover(trigger: HTMLElement, owner: object, close: () => void) {
      hovered = { trigger, owner, close }
    },
    release(owner: object) {
      if (hovered?.owner === owner) hovered = null
    },
    dismissUnfocused() {
      const tooltip = hovered
      if (!tooltip) return
      const focused = tooltip.trigger.ownerDocument.activeElement
      if (focused && tooltip.trigger.contains(focused) && focused.matches(":focus-visible")) {
        return
      }
      hovered = null
      tooltip.close()
    },
  }
}

export type TooltipHoverTracker = ReturnType<typeof createTooltipHoverTracker>

const TooltipHoverContext = createContext<(() => TooltipActionsRef) | null>(null)
const TooltipScrollContext = createContext<{ tracker: TooltipHoverTracker; holdPositionOnExit: boolean } | null>(null)

/** t3code's TooltipScrollDismissArea: the scroller whose scroll closes the tooltip its pointer is on. */
export function TooltipScrollDismissArea(
  props: JSX.HTMLAttributes<HTMLDivElement> & { holdPositionOnExit?: boolean; onScrollCapture?: (event: Event) => void },
) {
  const tracker = untrack(createTooltipHoverTracker)
  let el: HTMLDivElement | undefined
  const dismiss = (event: Event) => {
    ;(props.onScrollCapture as ((event: Event) => void) | undefined)?.(event)
    tracker.dismissUnfocused()
  }
  onCleanup(() => el?.removeEventListener("scroll", dismiss, { capture: true }))
  return (
    <TooltipScrollContext value={{ tracker, holdPositionOnExit: props.holdPositionOnExit ?? false }}>
      <div
        {...omit(props, "onScrollCapture", "holdPositionOnExit", "children")}
        ref={(node) => {
          el = node
          // t3code's onScrollCapture: scroll does not bubble, so the area listens in the capture phase.
          node.addEventListener("scroll", dismiss, { capture: true, passive: true })
        }}
      >
        {props.children}
      </div>
    </TooltipScrollContext>
  )
}

/** The enclosing TooltipScrollDismissArea's tracker, for triggers that bypass TooltipTrigger. */
export const useTooltipScrollTracker = () => useContext(TooltipScrollContext)?.tracker ?? null

type TooltipProps = ComponentProps<typeof T.Tooltip>

/** t3code's Tooltip: a tooltip inside a scroll area reports the hover it owns, so a scroll can close it. */
export function Tooltip(props: TooltipProps) {
  const tracker = useTooltipScrollTracker()
  if (!tracker) return <T.Tooltip {...props} />
  const controller = untrack(() => props.controller) ?? T.createTooltipController()
  const actions = { close: () => void controller.close() }
  onCleanup(() => tracker.release(actions))
  return (
    <TooltipHoverContext value={() => actions}>
      <T.Tooltip
        {...props}
        controller={controller}
        onOpenChange={(open: boolean, details: Parameters<NonNullable<TooltipProps["onOpenChange"]>>[1]) => {
          props.onOpenChange?.(open, details)
          if (!open && !details.canceled) tracker.release(actions)
        }}
      />
    </TooltipHoverContext>
  )
}

export function TooltipTrigger(props: ComponentProps<typeof T.TooltipTrigger>) {
  const tracker = useTooltipScrollTracker()
  const actions = useContext(TooltipHoverContext)
  if (!tracker || !actions) return <T.TooltipTrigger data-slot="tooltip-trigger" {...props} />
  return (
    <T.TooltipTrigger
      data-slot="tooltip-trigger"
      {...props}
      onPointerEnter={(event: PointerEvent & { currentTarget: HTMLElement }) => {
        ;(props.onPointerEnter as ((event: PointerEvent) => void) | undefined)?.(event)
        // Base UI also cancels delayed hover opens through this action.
        tracker.hover(event.currentTarget, actions(), () => actions().close())
      }}
    />
  )
}

const positioner = "pointer-events-none z-[140] max-w-(--available-width)"
const popup =
  "relative flex origin-(--transform-origin) rounded-6 text-labelBase text-mini transition-[scale,opacity,filter] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-6)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:blur-reveal data-starting-style:blur-reveal duration-(--speed-spring) ease-spring data-ending-style:duration-(--menu-duration) data-ending-style:ease-in-out-quad data-instant:duration-(--speed-highlightFadeIn) dark:before:shadow-[0_-1px_--theme(--color-white/6%)]"
const variants = {
  default: "border bg-conversationCardBg not-dark:bg-clip-padding shadow-medium/5",
  glass: "bg-conversationCardBg border border-bgBorder shadow-high  before:hidden",
  code: "border bg-conversationCardBg not-dark:bg-clip-padding shadow-medium/5",
} as const

export function TooltipPopup(props: {
  variant?: keyof typeof variants
  side?: "top" | "bottom" | "left" | "right"
  align?: "start" | "center" | "end"
  sideOffset?: number
  anchor?: ComponentProps<typeof T.TooltipContent>["anchor"]
  id?: string
  class?: string
  children: JSX.Element
  onMouseEnter?: () => void
  onMouseLeave?: () => void
}) {
  const variant = () => props.variant ?? "default"
  // t3code's TooltipPositioner defers repositioning until the popup's fade finishes when its trigger scrolls away.
  const holdPositionOnExit = () => useContext(TooltipScrollContext)?.holdPositionOnExit ?? false
  return (
    <T.TooltipContent
      side={props.side ?? "top"}
      align={props.align ?? "center"}
      sideOffset={props.sideOffset ?? 4}
      anchor={props.anchor}
      id={props.id}
      data-slot="tooltip-popup"
      data-motion=""
      class={cn(
        positioner,
        popup,
        "transition-[top,left,right,bottom,transform] data-instant:transition-none",
        holdPositionOnExit() && "data-closed:delay-(--default-transition-duration)",
        variants[variant()],
        variant() === "code" ? "max-w-120 wrap-anywhere text-left font-monospace text-micro leading-relaxed" : "max-w-80 wrap-anywhere whitespace-normal leading-snug",
        props.class,
      )}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
    >
      <div class="min-w-0 px-2 py-1" data-slot="tooltip-viewport">
        {props.children}
      </div>
    </T.TooltipContent>
  )
}

/** t3code's SharedTooltipTrigger: `render` is the trigger element, `label` the tooltip it names. */
export function TooltipLabel(props: { label: JSX.Element; side?: "top" | "bottom" | "left" | "right"; variant?: keyof typeof variants; class?: string; render: (trigger: object) => JSX.Element }) {
  return (
    <Tooltip closeOnPress={false}>
      <TooltipTrigger render={(trigger) => props.render(trigger as object)} />
      <TooltipPopup side={props.side} variant={props.variant} class={props.class}>
        {props.label}
      </TooltipPopup>
    </Tooltip>
  )
}
