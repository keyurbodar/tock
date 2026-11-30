import type { ComponentProps } from "solid-js"
import * as P from "@ui-sdk/solid/popover"
import * as H from "@ui-sdk/solid/hover-card"

/**
 * Popovers and hover cards, t3code's (t3code:apps/web/src/components/ui/popover.tsx, preview-card.tsx @f0a25747): the
 * popover ground with a 1px border, its inner highlight line and a soft drop; scales from 98%.
 */
export const popoverPopup =
  "z-(--z-popover) relative flex flex-col origin-(--transform-origin) rounded-lg border bg-popover not-dark:bg-clip-padding text-popover-foreground outline-none transition-[scale,opacity] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:before:shadow-[0_-1px_--theme(--color-white/6%)] shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)] max-h-(--available-height) max-w-(--available-width)"

export const { Popover, PopoverTrigger, PopoverClose, PopoverTitle, PopoverDescription, createPopoverController } = P

export function PopoverContent(props: ComponentProps<typeof P.PopoverContent>) {
  return <P.PopoverContent sideOffset={6} {...props} class={popoverPopup + (typeof props.class === "string" ? " " + props.class : "")} />
}

export const { HoverCard, HoverCardTrigger, createHoverCardController } = H

export function HoverCardContent<P = unknown>(props: ComponentProps<typeof H.HoverCardContent<P>>) {
  return <H.HoverCardContent<P> sideOffset={8} {...props} class={popoverPopup + (typeof props.class === "string" ? " " + props.class : "")} />
}
