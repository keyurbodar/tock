import type { JSX } from "@solidjs/web"
import { cn } from "~/lib/utils"

/** Two glyphs in one place that cross-fade and scale between each other (Tock's own; t3code has no counterpart). */
export function Swap(props: { on: boolean; a: JSX.Element; b: JSX.Element; class?: string }) {
  const layer = "inline-grid place-items-center [grid-area:1/1] transition-[opacity,scale,filter] duration-200 ease-in-out"
  return (
    <span class={cn("group/swap inline-grid place-items-center", props.class)} data-on={props.on ? "" : undefined}>
      <span class={cn(layer, "group-data-on/swap:scale-25 group-data-on/swap:opacity-0 group-data-on/swap:blur-[2px]")} aria-hidden={props.on ? "true" : undefined}>{props.a}</span>
      <span class={cn(layer, "scale-25 opacity-0 blur-[2px] group-data-on/swap:scale-100 group-data-on/swap:opacity-100 group-data-on/swap:blur-none")} aria-hidden={props.on ? undefined : "true"}>{props.b}</span>
    </span>
  )
}
