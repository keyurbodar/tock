import { omit, type ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import * as D from "@ui-sdk/solid/drawer"
import { DIALOG_BACKDROP_CLASS } from "./dialog-styles"
import { cn } from "~/lib/utils"

/** A sheet from an edge on ui-sdk Drawer, on Duet's popover surface under the dialog backdrop. */
export const { DrawerTrigger, DrawerClose, DrawerHandle, DrawerTitle, DrawerDescription, createDrawerController } = D

export function Drawer(props: D.DrawerProps) {
  return <D.Drawer container={document.body} {...props} />
}

export function DrawerContent(props: Omit<ComponentProps<typeof D.DrawerContent>, "class" | "children"> & { class?: string; children?: JSX.Element }) {
  return (
    <>
      <D.DrawerBackdrop class={DIALOG_BACKDROP_CLASS} />
      <D.DrawerContent {...omit(props, "class", "children")} class={cn("z-50 flex min-h-0 flex-col bg-surface-popover text-primary shadow-panel outline-none", props.class)}>
        {props.children}
      </D.DrawerContent>
    </>
  )
}
