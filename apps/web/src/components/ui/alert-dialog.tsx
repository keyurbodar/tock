import { omit, type ComponentProps } from "solid-js"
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

/** ui-sdk AlertDialog with its backdrop and content rendered into the body, as Dialog's are. */
export function AlertDialog(props: ComponentProps<typeof A.AlertDialog>) {
  return <A.AlertDialog container={document.body} {...props} />
}

export function AlertDialogPopup(props: Omit<ComponentProps<typeof A.AlertDialogContent>, "class" | "children"> & { class?: string; children?: JSX.Element }) {
  return (
    <>
      <A.AlertDialogBackdrop class={DIALOG_BACKDROP_CLASS} data-slot="alert-dialog-backdrop" />
      <A.AlertDialogContent
        {...omit(props, "class", "children")}
        data-slot="alert-dialog-content"
        class={cn(DIALOG_POPUP_CLASS, "max-h-full max-w-lg text-primary", DIALOG_MOBILE_SHEET_CLASS, viewportPlacement, mobileViewportPlacement, props.class)}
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
  return <div data-slot="alert-dialog-footer" {...props} class={cn("flex flex-col-reverse gap-2 bg-fill-card px-6 py-4 sm:flex-row sm:justify-end sm:rounded-b-[calc(var(--radius-2xl)-1px)]", props.class)} />
}

export function AlertDialogTitle(props: ComponentProps<typeof A.AlertDialogTitle>) {
  return <A.AlertDialogTitle {...omit(props, "class")} data-slot="alert-dialog-title" class={cn("wrap-anywhere shrink-0 font-semibold text-title leading-snug", props.class as string)} />
}

export function AlertDialogDescription(props: ComponentProps<typeof A.AlertDialogDescription>) {
  return <A.AlertDialogDescription {...omit(props, "class")} data-slot="alert-dialog-description" class={cn("wrap-anywhere max-h-[min(24rem,60dvh)] min-h-0 overflow-y-auto overscroll-contain text-secondary text-body select-text", props.class as string)} />
}
