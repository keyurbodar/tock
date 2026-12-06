import { omit, type ComponentProps } from "solid-js"
import { Separator as Base } from "@ui-sdk/solid/separator"
import { cn } from "~/lib/utils"

/** A line between things on ui-sdk Separator: Duet's line colour, a pixel thick along its orientation. */
export function Separator(props: Omit<ComponentProps<typeof Base>, "class"> & { class?: string }) {
  return <Base {...omit(props, "class")} class={cn("shrink-0 bg-line data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-px data-[orientation=vertical]:self-stretch", props.class)} />
}
