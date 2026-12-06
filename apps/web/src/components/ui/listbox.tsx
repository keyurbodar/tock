import { omit, type ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import * as L from "@ui-sdk/solid/listbox"
import { cn } from "~/lib/utils"

/** An always-visible list on ui-sdk Listbox, with Duet's menu rows: control height, the selected fill when highlighted. */
export const { ListboxGroup, ListboxItemIcon, ListboxItemIndicator, ListboxItems } = L

export function Listbox<T = string, Multiple extends boolean | undefined = false>(props: L.ListboxProps<T, Multiple>) {
  const Root = L.Listbox as (props: object) => JSX.Element
  return <Root {...props} class={cn("flex flex-col gap-0.5 outline-none", props.class as string | undefined)} />
}

export function ListboxItem<T = string>(props: ComponentProps<typeof L.ListboxItem<T>>) {
  return (
    <L.ListboxItem<T>
      {...(omit(props, "class") as ComponentProps<typeof L.ListboxItem<T>>)}
      class={cn(
        "flex w-full cursor-pointer select-none items-center gap-xs rounded px-2.5 py-[calc((var(--cds-h-control)-var(--cds-leading-body))/2)] text-body font-control text-primary outline-none data-highlighted:bg-fill-ghost-selected data-disabled:pointer-events-none data-disabled:opacity-disabled",
        props.class as string | undefined,
      )}
    />
  )
}

export function ListboxGroupLabel(props: ComponentProps<typeof L.ListboxGroupLabel>) {
  return <L.ListboxGroupLabel {...omit(props, "class")} class={cn("px-2.5 py-1 text-footnote font-medium text-muted", props.class as string | undefined)} />
}

export function ListboxSeparator(props: ComponentProps<typeof L.ListboxSeparator>) {
  return <L.ListboxSeparator {...omit(props, "class")} class={cn("mx-2.5 my-1 h-px bg-[color:var(--cds-border-line-muted)]", props.class as string | undefined)} />
}
