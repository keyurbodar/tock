import type { ComponentProps } from "solid-js"
import * as D from "@ui-sdk/solid/dialog"

/**
 * Dialogs, Capy's (CDS Overlays · Dialog, Components · Command Palette): the overlay scrim, a popover-ground sheet at
 * radius 12 that sits high in the window and fades and scales in at Capy's move timing. ui-sdk Dialog owns focus, inert
 * page, Escape and outside press.
 */
export const { Dialog, DialogTrigger, DialogTitle, DialogDescription, DialogClose } = D

export function DialogBackdrop(props: ComponentProps<typeof D.DialogBackdrop>) {
  return <D.DialogBackdrop {...props} class="fixed inset-0 z-(--z-dialog) bg-overlay transition-opacity duration-(--duration-move) ease-out-quint data-starting-style:opacity-0 data-ending-style:opacity-0" />
}

export function DialogContent(props: Omit<ComponentProps<typeof D.DialogContent>, "class"> & { class?: string; bare?: boolean }) {
  if (props.bare) return <D.DialogContent {...props} class={props.class} />
  return (
    <D.DialogContent
      {...props}
      class={
        "fixed top-30 left-1/2 z-(--z-dialog) flex max-h-[min(var(--container-xl),80vh)] w-[min(var(--container-xl),calc(100vw-var(--spacing)*8))] -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-popover text-foreground shadow-sheet outline-none transition-[opacity,scale] duration-(--duration-move) ease-out-quint data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 motion-reduce:transition-none" +
        (props.class ? " " + props.class : "")
      }
    />
  )
}
