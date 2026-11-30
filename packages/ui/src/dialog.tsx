import type { ComponentProps } from "solid-js"
import * as D from "@ui-sdk/solid/dialog"
import { cn } from "./lib/utils"

/**
 * Dialogs, t3code's (t3code:apps/web/src/components/ui/dialog.tsx, dialog-styles.ts @f0a25747): the dialog-backdrop
 * (64% tint, 4px blur) and the dialog-glass popup at radius 2xl that scales from 98%. ui-sdk Dialog owns focus, inert
 * page, Escape and outside press. Tock places the sheet high in the window, where its palette has always opened.
 */
export const { Dialog, DialogTrigger, DialogTitle, DialogDescription, DialogClose } = D

export const dialogBackdrop = "dialog-backdrop fixed inset-0 z-(--z-dialog) transition-all duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0"
export const dialogPopup =
  "dialog-glass rounded-2xl border flex min-h-0 min-w-0 flex-col outline-none transition-[scale,opacity,translate] duration-200 ease-in-out will-change-transform data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0"

export function DialogBackdrop(props: ComponentProps<typeof D.DialogBackdrop>) {
  return <D.DialogBackdrop {...props} class={dialogBackdrop} />
}

export function DialogContent(props: Omit<ComponentProps<typeof D.DialogContent>, "class"> & { class?: string; bare?: boolean }) {
  if (props.bare) return <D.DialogContent {...props} class={props.class} />
  return (
    <D.DialogContent
      {...props}
      class={cn("fixed top-[max(1rem,10vh)] left-1/2 z-(--z-dialog) max-h-[80vh] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 overflow-hidden text-foreground", dialogPopup, props.class)}
    />
  )
}

/** t3code's dialog header, title and description. */
export const dialogHeader = "flex flex-col gap-2 p-6"
export const dialogTitle = "wrap-anywhere font-semibold text-xl leading-snug"
export const dialogDescription = "text-muted-foreground text-sm"
export const dialogFooter = "flex flex-col-reverse gap-2 px-6 pb-6 sm:flex-row sm:justify-end"
