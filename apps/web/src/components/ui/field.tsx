import { omit, type ComponentProps } from "solid-js"
import { Textarea as BaseTextarea } from "@ui-sdk/solid/textarea"
import { Input as BaseInput } from "@ui-sdk/solid/input"
import { cn } from "~/lib/utils"

/** Duet's TextInput: a borderless field fill with a hairline ring that strengthens on hover, the focus shadow on focus. */
const field =
  "w-full min-w-0 rounded bg-fill-field px-md text-base pointer-fine:text-body font-normal text-primary shadow-field-ring outline-none placeholder:text-muted transition duration-fast enabled:[&:hover:not(:focus)]:shadow-field-hover focus-visible:shadow-focus aria-invalid:shadow-field-invalid disabled:pointer-events-none disabled:opacity-disabled"

export function Textarea(props: Omit<ComponentProps<typeof BaseTextarea>, "class"> & { class?: string; bare?: boolean }) {
  return (
    <BaseTextarea
      {...omit(props, "class", "bare")}
      class={cn(
        props.bare
          ? "w-full min-w-0 resize-none bg-transparent text-base pointer-fine:text-body text-primary outline-none placeholder:text-secondary disabled:pointer-events-none disabled:opacity-64"
          : cn(field, "resize-none py-1.5"),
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
          ? "w-full min-w-0 bg-transparent text-base pointer-fine:text-body text-primary outline-none placeholder:text-secondary disabled:pointer-events-none disabled:opacity-64"
          : cn(field, "h-control"),
        props.class,
      )}
    />
  )
}
