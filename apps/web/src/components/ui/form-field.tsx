import { omit, type ComponentProps } from "solid-js"
import * as F from "@ui-sdk/solid/field"
import { cn } from "~/lib/utils"

/** ui-sdk Field ties a control to its label, description and error; Duet stacks them 4px apart. */
export function Field(props: Omit<ComponentProps<typeof F.Field>, "class"> & { class?: string }) {
  return <F.Field {...omit(props, "class")} class={cn("flex flex-col gap-1", props.class)} />
}

/** Duet's field label: body text at the control weight. */
export function FieldLabel(props: Omit<ComponentProps<typeof F.FieldLabel>, "class"> & { class?: string }) {
  return <F.FieldLabel {...omit(props, "class")} class={cn("text-body font-control text-primary", props.class)} />
}

export function FieldDescription(props: Omit<ComponentProps<typeof F.FieldDescription>, "class"> & { class?: string }) {
  return <F.FieldDescription {...omit(props, "class")} class={cn("m-0 text-footnote text-secondary", props.class)} />
}

export function FieldError(props: Omit<ComponentProps<typeof F.FieldError>, "class"> & { class?: string }) {
  return <F.FieldError {...omit(props, "class")} class={cn("text-caption text-danger", props.class)} />
}
