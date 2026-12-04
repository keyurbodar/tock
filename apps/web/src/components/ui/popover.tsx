import { omit, untrack, type ComponentProps } from "solid-js"
import * as P from "@ui-sdk/solid/popover"
import * as H from "@ui-sdk/solid/hover-card"
import { cn } from "~/lib/utils"
import { trackLayer } from "~/lib/layers"

/**
 * Popovers, t3code's (t3code:apps/web/src/components/ui/popover.tsx @f0a25747), and hover cards, t3code's preview card
 * (preview-card.tsx), on ui-sdk Popover and HoverCard. ui-sdk puts the popup itself in the top layer, so t3code's
 * positioner classes (z-[130], max-h/max-w of the available space) sit on the popup, which wraps its content in t3code's
 * viewport div with the padding presets.
 */
export const { PopoverTrigger, PopoverClose, createPopoverController } = P

type PopoverProps = ComponentProps<typeof P.Popover>
/** ui-sdk Popover, reporting its open state to the layers signal (~/lib/layers), which can close it through its controller. */
export function Popover(props: PopoverProps) {
  const controller = untrack(() => props.controller) ?? P.createPopoverController()
  const layer = trackLayer(() => void controller.close())
  return <P.Popover {...props} controller={controller} onOpenChange={(...args: Parameters<NonNullable<PopoverProps["onOpenChange"]>>) => (layer(args[0]), props.onOpenChange?.(...args))} />
}

const popoverPopupWidthClass = { auto: "", sm: "w-64", md: "w-80", lg: "w-96" } as const

const popoverViewportPaddingClass = {
  default: "py-4 [--viewport-inline-padding:--spacing(4)]",
  compact: "py-2 [--viewport-inline-padding:--spacing(3)]",
  none: "rounded-[calc(var(--radius-8)-1px)] py-0 [--viewport-inline-padding:0px]",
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
        "z-[130] max-h-(--available-height) max-w-[min(var(--available-width,100vw),calc(100vw-2rem))] transition-transform data-instant:transition-none",
        "relative flex h-(--popup-height,auto) w-(--popup-width,auto) origin-(--transform-origin) rounded-8 text-labelBase outline-none transition-[width,height,scale,opacity,filter] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-8)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] has-data-[slot=calendar]:rounded-12 has-data-[slot=calendar]:before:rounded-[calc(var(--radius-12)-1px)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:blur-reveal data-starting-style:blur-reveal duration-(--speed-spring) ease-spring data-ending-style:duration-(--menu-duration) data-ending-style:ease-in-out-quad dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
        "bg-conversationCardBg border border-bgBorder",
        "will-change-[scale]",
        "[-webkit-app-region:no-drag]",
        "shadow-medium ",
        width() !== "auto" && ["max-w-[calc(100vw-2rem)]", popoverPopupWidthClass[width()]],
        props.class as string,
      )}
    >
      <div
        data-slot="popover-viewport"
        class={cn(
          "relative size-full max-h-(--available-height) overflow-clip px-(--viewport-inline-padding) has-data-[slot=calendar]:p-2 data-instant:transition-none **:data-current:data-ending-style:opacity-0 **:data-current:data-starting-style:opacity-0 **:data-previous:data-ending-style:opacity-0 **:data-previous:data-starting-style:opacity-0 **:data-current:w-[calc(var(--popup-width)-2*var(--viewport-inline-padding)-2px)] **:data-previous:w-[calc(var(--popup-width)-2*var(--viewport-inline-padding)-2px)] **:data-current:opacity-100 **:data-previous:opacity-100 **:data-current:transition-opacity **:data-previous:transition-opacity",
          popoverViewportPaddingClass[props.padding ?? "default"],
          "not-data-transitioning:overflow-y-auto",
        )}
      >
        {props.children as never}
      </div>
    </P.PopoverContent>
  )
}
export { PopoverContent as PopoverPopup }

export function PopoverTitle(props: ComponentProps<typeof P.PopoverTitle>) {
  return <P.PopoverTitle {...omit(props, "class")} class={cn("font-semibold text-small leading-none", props.class as string)} />
}

export const { HoverCard, HoverCardTrigger, createHoverCardController } = H

/** t3code's PreviewCardPopup: above, start-aligned, 6px out. */
export function HoverCardContent<Payload = unknown>(props: ComponentProps<typeof H.HoverCardContent<Payload>>) {
  return (
    <H.HoverCardContent<Payload>
      container={document.body}
      side="top"
      align="start"
      sideOffset={6}
      {...omit(props, "class")}
      class={cn(
        "z-[140] max-w-(--available-width)",
        "origin-(--transform-origin) rounded-8 border bg-conversationCardBg text-labelBase shadow-medium outline-none transition-[scale,opacity,filter] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:blur-reveal data-starting-style:blur-reveal duration-(--speed-spring) ease-spring data-ending-style:duration-(--menu-duration) data-ending-style:ease-in-out-quad",
        props.class as string,
      )}
    />
  )
}
