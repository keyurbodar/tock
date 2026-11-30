import type { ComponentProps } from "solid-js"
import * as P from "@ui-sdk/solid/popover"
import { popup } from "./menu"

/** A popover on Capy's popover ground (CDS Overlays · Preview card): ui-sdk Popover, styled like menus. */
export const { Popover, PopoverTrigger, PopoverClose, PopoverTitle, PopoverDescription, createPopoverController } = P

export function PopoverContent(props: ComponentProps<typeof P.PopoverContent>) {
  return <P.PopoverContent sideOffset={6} {...props} class={popup.replace("min-w-44 ", "").replace("p-1 ", "") + (typeof props.class === "string" ? " " + props.class : "")} />
}
