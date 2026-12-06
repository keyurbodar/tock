import { omit, type ComponentProps } from "solid-js"
import * as P from "@ui-sdk/solid/popover"
import { cn } from "~/lib/utils"

/**
 * Popovers, t3code's (t3code:apps/web/src/components/ui/popover.tsx @f0a25747), on ui-sdk Popover. ui-sdk puts the
 * popup itself in the top layer, so t3code's positioner classes (z-[130], max-h/max-w of the available space) sit on the popup, which wraps its content in t3code's
 * viewport div with the padding presets.
 */
export const { Popover, PopoverTrigger, createPopoverController } = P

const popoverPopupWidthClass = { auto: "", sm: "w-64", md: "w-80", lg: "w-96" } as const

const popoverViewportPaddingClass = {
  default: "py-4 [--viewport-inline-padding:--spacing(4)]",
  compact: "py-2 [--viewport-inline-padding:--spacing(3)]",
  none: "rounded-[calc(var(--radius-lg)-1px)] py-0 [--viewport-inline-padding:0px]",
} as const

export function PopoverContent(props: ComponentProps<typeof P.PopoverContent> & { padding?: keyof typeof popoverViewportPaddingClass; width?: keyof typeof popoverPopupWidthClass }) {
  const width = () => props.width ?? "auto"
  return (
    <P.PopoverContent
      container={document.body}
      side="bottom"
      align="center"
      sideOffset={4}
      alignOffset={0}
      {...omit(props, "class", "children", "padding", "width")}
      class={cn(
        "z-[130] max-h-(--available-height) max-w-[min(var(--available-width,100vw),calc(100vw-2rem))]",
        "relative flex origin-(--transform-origin) rounded-lg text-primary outline-none before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] has-data-[slot=calendar]:rounded-xl has-data-[slot=calendar]:before:rounded-[calc(var(--radius-xl)-1px)] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
        "glass-menu",
        "[-webkit-app-region:no-drag]",
        "shadow-md ",
        width() !== "auto" && ["max-w-[calc(100vw-2rem)]", popoverPopupWidthClass[width()]],
        props.class as string,
      )}
    >
      <div
        data-slot="popover-viewport"
        class={cn(
          "relative size-full max-h-(--available-height) overflow-clip px-(--viewport-inline-padding) has-data-[slot=calendar]:p-2",
          popoverViewportPaddingClass[props.padding ?? "default"],
          "overflow-y-auto",
        )}
      >
        {props.children as never}
      </div>
    </P.PopoverContent>
  )
}
