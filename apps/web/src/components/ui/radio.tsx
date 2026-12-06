import { omit, type ComponentProps } from "solid-js"
import * as R from "@ui-sdk/solid/radio"
import { cn } from "~/lib/utils"

/**
 * Radios on ui-sdk Radio, which owns the one tab stop, the arrow keys and the hidden native input. A radio here draws
 * nothing of its own beyond the focus shadow: Duet's pickers (an icon grid, colour swatches) give each cell its look and
 * style the chosen one under data-checked.
 */
export const { RadioIndicator } = R

export function RadioGroup<T extends string = string>(props: ComponentProps<typeof R.RadioGroup<T>>) {
  return <R.RadioGroup<T> {...props} />
}

export function Radio(props: Omit<ComponentProps<typeof R.Radio>, "class"> & { class?: string }) {
  return <R.Radio {...omit(props, "class")} class={cn("group/radio cursor-pointer outline-none focus-visible:shadow-focus data-disabled:pointer-events-none data-disabled:opacity-disabled", props.class)} />
}
