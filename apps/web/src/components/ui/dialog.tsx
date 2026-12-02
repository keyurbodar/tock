import { createEffect, omit, Show, type ComponentProps } from "solid-js"
import { trackLayer } from "~/lib/layers"
import type { JSX } from "@solidjs/web"
import * as D from "@ui-sdk/solid/dialog"
import { Button, buttonClass, type ButtonSize, type ButtonVariant } from "./button"
import { DIALOG_BACKDROP_CLASS, DIALOG_MEDIA_BACKDROP_CLASS, DIALOG_MEDIA_POPUP_CLASS, DIALOG_MOBILE_SHEET_CLASS, DIALOG_POPUP_CLASS } from "./dialog-styles"
import { Icon } from "./icon"
import { ScrollArea } from "./scroll-area"
import { cn } from "~/lib/utils"

/**
 * Dialogs, t3code's (t3code:apps/web/src/components/ui/dialog.tsx, dialog-styles.ts @f0a25747) on ui-sdk Dialog, which
 * owns focus, the inert page, Escape and outside press. DialogPopup draws the backdrop and the popup with its close
 * button, as t3code's does. ui-sdk puts the popup itself in the top layer, so t3code's DialogViewport has no element of
 * its own: its placement (fixed inset-0, a grid that centres the popup with p-4; on small screens the popup sits on the
 * bottom edge under a 3rem gap) is the popup's, as viewportPlacement. ui-sdk names the popup's data-slot dialog-content,
 * so t3code's header and panel rules that look for dialog-popup look for dialog-content here.
 */
export const { DialogTrigger, DialogClose } = D

type DialogProps = ComponentProps<typeof D.Dialog>
/** ui-sdk Dialog, reporting its open state (controlled or not) to the layers signal (~/lib/layers). */
export function Dialog(props: DialogProps) {
  const layer = trackLayer()
  createEffect(
    () => props.open,
    (open) => void (open !== undefined && layer(open)),
  )
  return <D.Dialog {...props} onOpenChange={(...args: Parameters<NonNullable<DialogProps["onOpenChange"]>>) => (layer(args[0]), props.onOpenChange?.(...args))} />
}
/** The bare ui-sdk content, for the lightbox, which draws and places its own full-screen stage. */
export const DialogBareContent = D.DialogContent

export function DialogBackdrop(props: ComponentProps<typeof D.DialogBackdrop> & { variant?: "default" | "media" }) {
  return <D.DialogBackdrop {...omit(props, "class", "variant")} class={cn(props.variant === "media" ? DIALOG_MEDIA_BACKDROP_CLASS : DIALOG_BACKDROP_CLASS, props.class as string)} />
}

/** t3code's DialogViewport (grid-rows-[1fr_auto_1fr] justify-items-center p-4; max-sm:grid-rows-[1fr_auto] max-sm:p-0 max-sm:pt-12) as the popup's placement. */
export const viewportPlacement = "fixed inset-0 z-50 m-auto h-fit max-h-[calc(100%-2rem)] w-[calc(100%-2rem)]"
export const mobileViewportPlacement = "max-sm:mb-0 max-sm:w-full max-sm:max-h-[calc(100%-3rem)]"
/** The media viewport (z-[60] grid-rows-1 place-items-center px-4 pb-6 pt-6): the popup centred at its own size. */
const mediaViewportPlacement = "fixed inset-0 z-[60] m-auto h-fit w-fit"

type PopupProps = Omit<ComponentProps<typeof D.DialogContent>, "class" | "children"> & {
  class?: string
  children?: JSX.Element
  showCloseButton?: boolean
  closeButtonSize?: ButtonSize
  bottomStickOnMobile?: boolean
  variant?: "default" | "media"
}

export function DialogPopup(props: PopupProps) {
  const variant = () => props.variant ?? "default"
  const bottomStick = () => props.bottomStickOnMobile ?? true
  return (
    <>
      <DialogBackdrop class={variant() === "media" ? "z-[60]" : undefined} variant={variant()} />
      <D.DialogContent
        container={document.body}
        {...omit(props, "class", "children", "showCloseButton", "closeButtonSize", "bottomStickOnMobile", "variant")}
        class={cn(
          variant() === "media" ? DIALOG_MEDIA_POPUP_CLASS : DIALOG_POPUP_CLASS,
          "text-popover-foreground",
          variant() === "default" && "max-h-full max-w-lg",
          bottomStick() && DIALOG_MOBILE_SHEET_CLASS,
          variant() === "media" ? mediaViewportPlacement : viewportPlacement,
          variant() === "default" && bottomStick() && mobileViewportPlacement,
          props.class,
        )}
      >
        {props.children}
        <Show when={props.showCloseButton ?? true}>
          <D.DialogClose aria-label="Close" class={cn(buttonClass("ghost", props.closeButtonSize ?? "icon"), "absolute end-2 top-2")}>
            <Icon name="x" />
          </D.DialogClose>
        </Show>
      </D.DialogContent>
    </>
  )
}
export { DialogPopup as DialogContent }

export function DialogAction(props: ComponentProps<typeof Button> & { variant?: Exclude<ButtonVariant, `${string}destructive${string}`> }) {
  return <Button data-slot="dialog-action" {...props} />
}

export function DialogHeader(props: JSX.HTMLAttributes<HTMLDivElement> & { class?: string }) {
  return <div data-slot="dialog-header" {...props} class={cn("flex flex-col gap-2 p-6 in-[[data-slot=dialog-content]:has([data-slot=dialog-panel])]:pb-3 max-sm:pb-4", props.class)} />
}

export function DialogFooter(props: JSX.HTMLAttributes<HTMLDivElement> & { class?: string; variant?: "default" | "bare" }) {
  return (
    <div
      data-slot="dialog-footer"
      {...omit(props, "class", "variant")}
      class={cn(
        "flex flex-col-reverse gap-2 px-6 sm:flex-row sm:justify-end sm:rounded-b-[calc(var(--radius-2xl)-1px)]",
        (props.variant ?? "default") === "default" && "border-t bg-muted/72 py-4",
        props.variant === "bare" && "py-4",
        props.class,
      )}
    />
  )
}

export function DialogTitle(props: ComponentProps<typeof D.DialogTitle>) {
  return <D.DialogTitle {...omit(props, "class")} class={cn("wrap-anywhere font-semibold text-xl leading-snug", props.class as string)} />
}

export function DialogDescription(props: ComponentProps<typeof D.DialogDescription>) {
  return <D.DialogDescription {...omit(props, "class")} class={cn("text-muted-foreground text-sm", props.class as string)} />
}

export function DialogPanel(props: JSX.HTMLAttributes<HTMLDivElement> & { class?: string; scrollFade?: boolean; children?: JSX.Element }) {
  return (
    <ScrollArea scrollFade={props.scrollFade ?? true}>
      <div
        data-slot="dialog-panel"
        {...omit(props, "class", "scrollFade")}
        class={cn("space-y-4 p-6 in-[[data-slot=dialog-content]:has([data-slot=dialog-header])]:pt-1 in-[[data-slot=dialog-content]:has([data-slot=dialog-footer]:not(.border-t))]:pb-1", props.class)}
      />
    </ScrollArea>
  )
}
