import { Toast, ToastAction, ToastClose, ToastDescription, ToastRegion, ToastTitle, toast } from "@ui-sdk/solid/toast"
import { buttonClass } from "./button"
import { Icon } from "./icon"

export { toast }

/**
 * Toasts, Capy's (CDS Overlays · Toast): only for things that happen away from you (a chat finishing elsewhere). Your own
 * actions answer on their control instead. Popover ground at radius 8, 13/500 title over a 12px description, a close on
 * hover; they rise in from the bottom right and follow a swipe. ui-sdk Toast owns the queue, timers and focus.
 */
export function Toaster() {
  return (
    <ToastRegion class="fixed right-4 bottom-4 z-(--z-toast) flex w-xs flex-col-reverse gap-2 outline-none">
      {() => (
        <Toast class="group/toast relative flex flex-col gap-0.5 rounded-lg material-over py-2.5 pr-8 pl-3 translate-x-(--toast-swipe-x) transition-[opacity,translate,scale] duration-(--duration-move) ease-out-quint data-starting-style:translate-y-2 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:transition-none">
          <ToastTitle class="text-sm font-medium text-foreground" />
          <ToastDescription class="line-clamp-2 text-xs text-muted-foreground-1" />
          <ToastAction class={buttonClass("default", "xs", "mt-1.5 shrink-0 self-start")} data-slot="toast-action" />
          <ToastClose aria-label="Dismiss" class="absolute top-2 right-2 flex size-control-xs items-center justify-center rounded-md text-muted-foreground-2 opacity-0 transition-opacity duration-(--duration-color) group-hover/toast:opacity-100 hover:bg-secondary hover:text-foreground focus-visible:opacity-100">
            <Icon class="size-3" name="x" />
          </ToastClose>
        </Toast>
      )}
    </ToastRegion>
  )
}
