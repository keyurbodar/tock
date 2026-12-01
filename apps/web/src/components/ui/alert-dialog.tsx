import { createEffect, omit, type ComponentProps } from "solid-js"
import { trackLayer } from "~/lib/layers"
import type { JSX } from "@solidjs/web"
import * as A from "@ui-sdk/solid/alert-dialog"
import { DIALOG_BACKDROP_CLASS, DIALOG_MOBILE_SHEET_CLASS, DIALOG_POPUP_CLASS } from "./dialog-styles"
import { mobileViewportPlacement, viewportPlacement } from "./dialog"
import { cn } from "~/lib/utils"

/**
 * Alert dialogs, t3code's (t3code:apps/web/src/components/ui/alert-dialog.tsx @f0a25747) on ui-sdk AlertDialog: the
 * dialog backdrop and popup classes, a header and a footer, and no close button, so the dialog answers only through its
 * actions or Escape. ui-sdk puts the popup in the top layer, so t3code's viewport is the popup's placement, as in dialog.tsx.
 */
export const { AlertDialogClose } = A

type AlertDialogProps = ComponentProps<typeof A.AlertDialog>
/** ui-sdk AlertDialog, reporting its open state to the layers signal (~/lib/layers). */
export function AlertDialog(props: AlertDialogProps) {
  const layer = trackLayer()
  createEffect(
    () => props.open,
    (open) => void (open !== undefined && layer(open)),
  )
  return <A.AlertDialog {...props} onOpenChange={(...args: Parameters<NonNullable<AlertDialogProps["onOpenChange"]>>) => (layer(args[0]), props.onOpenChange?.(...args))} />
}

export function AlertDialogPopup(props: Omit<ComponentProps<typeof A.AlertDialogContent>, "class" | "children"> & { class?: string; children?: JSX.Element }) {
  return (
    <>
      <A.AlertDialogBackdrop class={DIALOG_BACKDROP_CLASS} data-slot="alert-dialog-backdrop" />
      <A.AlertDialogContent
        container={document.body}
        {...omit(props, "class", "children")}
        data-slot="alert-dialog-popup"
        class={cn(DIALOG_POPUP_CLASS, "max-h-full max-w-lg text-popover-foreground", DIALOG_MOBILE_SHEET_CLASS, viewportPlacement, mobileViewportPlacement, props.class)}
      >
        {props.children}
      </A.AlertDialogContent>
    </>
  )
}

export function AlertDialogHeader(props: JSX.HTMLAttributes<HTMLDivElement> & { class?: string }) {
  return <div data-slot="alert-dialog-header" {...props} class={cn("flex min-h-0 flex-col gap-2 p-6 text-center max-sm:pb-4 sm:text-left", props.class)} />
}

export function AlertDialogFooter(props: JSX.HTMLAttributes<HTMLDivElement> & { class?: string }) {
  return <div data-slot="alert-dialog-footer" {...props} class={cn("flex flex-col-reverse gap-2 border-t bg-muted/72 px-6 py-4 sm:flex-row sm:justify-end sm:rounded-b-[calc(var(--radius-2xl)-1px)]", props.class)} />
}

export function AlertDialogTitle(props: ComponentProps<typeof A.AlertDialogTitle>) {
  return <A.AlertDialogTitle {...omit(props, "class")} data-slot="alert-dialog-title" class={cn("wrap-anywhere shrink-0 font-semibold text-xl leading-snug", props.class as string)} />
}

export function AlertDialogDescription(props: ComponentProps<typeof A.AlertDialogDescription>) {
  return <A.AlertDialogDescription {...omit(props, "class")} data-slot="alert-dialog-description" class={cn("wrap-anywhere max-h-[min(24rem,60dvh)] min-h-0 overflow-y-auto overscroll-contain text-muted-foreground text-sm select-text", props.class as string)} />
}
