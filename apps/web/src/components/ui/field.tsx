import { omit, type ComponentProps } from "solid-js"
import { Textarea as BaseTextarea } from "@ui-sdk/solid/textarea"
import { Input as BaseInput } from "@ui-sdk/solid/input"
import { cn } from "~/lib/utils"

/** Text fields on Tock's control ground: crisp focus ring via --color-focus, readable muted placeholder. */
const field =
  "w-full min-w-0 rounded-6 bg-control px-2.5 py-1.5 text-base pointer-fine:text-sm text-fg outline-none placeholder:text-fg-muted transition-shadow duration-(--speed-feedback) ease-out-quint focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none disabled:opacity-64"

export function Textarea(props: Omit<ComponentProps<typeof BaseTextarea>, "class"> & { class?: string; bare?: boolean }) {
  return (
    <BaseTextarea
      {...omit(props, "class", "bare")}
      class={cn(
        props.bare
          ? "w-full min-w-0 resize-none bg-transparent text-base pointer-fine:text-sm text-fg outline-none placeholder:text-fg-muted disabled:pointer-events-none disabled:opacity-64"
          : cn(field, "resize-none"),
        props.class,
      )}
    />
  )
}

export function Input(props: Omit<ComponentProps<typeof BaseInput>, "class"> & { class?: string; bare?: boolean }) {
  return (
    <BaseInput
      {...omit(props, "class", "bare")}
      class={cn(
        props.bare
          ? "w-full min-w-0 bg-transparent text-base pointer-fine:text-sm text-fg outline-none placeholder:text-fg-muted disabled:pointer-events-none disabled:opacity-64"
          : cn(field, "h-8"),
        props.class,
      )}
    />
  )
}
