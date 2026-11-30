import type { ComponentProps } from "solid-js"
import { Textarea as BaseTextarea } from "@ui-sdk/solid/textarea"
import { Input as BaseInput } from "@ui-sdk/solid/input"

/** Text fields on Capy's input ground (CDS Primitives · Inputs): 13px, hairline edge that strengthens on focus. */
const field = "w-full min-w-0 rounded-md bg-input px-2.5 py-1.5 text-sm text-foreground shadow-card outline-none placeholder:text-muted-foreground-2 transition-shadow duration-(--duration-color) ease-in-out focus-visible:ring-1 focus-visible:ring-border-3"

export function Textarea(props: Omit<ComponentProps<typeof BaseTextarea>, "class"> & { class?: string; bare?: boolean }) {
  return <BaseTextarea {...props} class={(props.bare ? "w-full min-w-0 resize-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground-2" : field + " resize-none") + (props.class ? " " + props.class : "")} />
}

export function Input(props: Omit<ComponentProps<typeof BaseInput>, "class"> & { class?: string; bare?: boolean }) {
  return <BaseInput {...props} class={(props.bare ? "w-full min-w-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground-2" : field + " h-control-sm") + (props.class ? " " + props.class : "")} />
}
