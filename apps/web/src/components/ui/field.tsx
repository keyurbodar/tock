import type { ComponentProps } from "solid-js"
import { Textarea as BaseTextarea } from "@ui-sdk/solid/textarea"
import { Input as BaseInput } from "@ui-sdk/solid/input"

/** Text fields on Capy's input ground (CDS Primitives · Inputs): 13px, hairline edge that strengthens on focus. */
const field = "w-full min-w-0 rounded-6 bg-border-strong px-2.5 py-1.5 text-base pointer-fine:text-sm text-fg outline-none placeholder:text-fg-subtle transition-shadow duration-(--speed-feedback) focus-visible:ring-1 focus-visible:ring-border-strong"

export function Textarea(props: Omit<ComponentProps<typeof BaseTextarea>, "class"> & { class?: string; bare?: boolean }) {
  return <BaseTextarea {...props} class={(props.bare ? "w-full min-w-0 resize-none bg-transparent text-base pointer-fine:text-sm text-fg outline-none placeholder:text-fg-subtle" : field + " resize-none") + (props.class ? " " + props.class : "")} />
}

export function Input(props: Omit<ComponentProps<typeof BaseInput>, "class"> & { class?: string; bare?: boolean }) {
  return <BaseInput {...props} class={(props.bare ? "w-full min-w-0 bg-transparent text-base pointer-fine:text-sm text-fg outline-none placeholder:text-fg-subtle" : field + " h-7") + (props.class ? " " + props.class : "")} />
}
