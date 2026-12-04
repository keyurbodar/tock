import type { ComponentProps } from "solid-js"
import { Textarea as BaseTextarea } from "@ui-sdk/solid/textarea"
import { Input as BaseInput } from "@ui-sdk/solid/input"

/** Text fields on Capy's input ground (CDS Primitives · Inputs): 13px, hairline edge that strengthens on focus. */
const field = "w-full min-w-0 rounded-6 bg-bgBorderSolid px-2.5 py-1.5 text-small text-labelBase ring-1 ring-black/30 outline-none placeholder:text-labelMuted/72 transition-shadow duration-(--speed-quickTransition) ease-in-out-quad focus-visible:ring-1 focus-visible:ring-bgBorderSolid"

export function Textarea(props: Omit<ComponentProps<typeof BaseTextarea>, "class"> & { class?: string; bare?: boolean }) {
  return <BaseTextarea {...props} class={(props.bare ? "w-full min-w-0 resize-none bg-transparent text-small text-labelBase outline-none placeholder:text-labelMuted/72" : field + " resize-none") + (props.class ? " " + props.class : "")} />
}

export function Input(props: Omit<ComponentProps<typeof BaseInput>, "class"> & { class?: string; bare?: boolean }) {
  return <BaseInput {...props} class={(props.bare ? "w-full min-w-0 bg-transparent text-small text-labelBase outline-none placeholder:text-labelMuted/72" : field + " h-7") + (props.class ? " " + props.class : "")} />
}
