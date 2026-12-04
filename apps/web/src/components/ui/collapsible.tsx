import type { ComponentProps } from "solid-js"
import * as C from "@ui-sdk/solid/collapsible"
import { cn } from "~/lib/utils"

/** t3code's Collapsible (t3code:apps/web/src/components/ui/collapsible.tsx): its trigger and its height-animated panel, on ui-sdk. */
export const Collapsible = C.Collapsible

export function CollapsibleTrigger(props: ComponentProps<typeof C.CollapsibleTrigger>) {
  return <C.CollapsibleTrigger data-slot="collapsible-trigger" {...props} class={cn("cursor-pointer", props.class as string | undefined) as never} />
}

export function CollapsiblePanel(props: ComponentProps<typeof C.CollapsiblePanel>) {
  return (
    <C.CollapsiblePanel
      data-slot="collapsible-panel"
      {...props}
      class={
        cn(
          "overflow-hidden h-(--collapsible-panel-height) transition-[height] duration-(--speed-regularTransition) motion-reduce:transition-none data-ending-style:h-0 data-starting-style:h-0 data-open:data-ending-style:[height:var(--collapsible-panel-height)]",
          props.class as string | undefined,
        ) as never
      }
    />
  )
}
