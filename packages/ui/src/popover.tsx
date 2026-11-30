import type { ComponentProps } from "solid-js"
import * as P from "@ui-sdk/solid/popover"
import { popup } from "./menu"

/** A popover on Capy's popover ground (CDS Overlays · Preview card): ui-sdk Popover, styled like menus. */
export const { Popover, PopoverTrigger, PopoverClose, PopoverTitle, PopoverDescription, createPopoverController } = P

export function PopoverContent(props: ComponentProps<typeof P.PopoverContent>) {
  return <P.PopoverContent sideOffset={6} {...props} class={popup.replace("min-w-44 ", "").replace("p-1 ", "") + (typeof props.class === "string" ? " " + props.class : "")} />
}

import * as H from "@ui-sdk/solid/hover-card"

/** A hover card on the same ground (CDS Live · row hover cards): ui-sdk HoverCard, opened by triggers or a controller. */
export const { HoverCard, HoverCardTrigger, createHoverCardController } = H

export function HoverCardContent<P = unknown>(props: ComponentProps<typeof H.HoverCardContent<P>>) {
  return <H.HoverCardContent<P> sideOffset={8} {...props} class={popup.replace("min-w-44 ", "").replace("p-1 ", "") + (typeof props.class === "string" ? " " + props.class : "")} />
}
