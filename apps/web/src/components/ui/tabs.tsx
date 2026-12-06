import { omit, type ComponentProps } from "solid-js"
import * as T from "@ui-sdk/solid/tabs"
import { cn } from "~/lib/utils"

/** Native Tabs on @ui-sdk/solid/tabs with sliding active indicator and zero borders. */
export const Tabs = T.Tabs

export function TabsList(props: ComponentProps<typeof T.TabsList>) {
  return (
    <T.TabsList
      data-slot="tabs-list"
      {...omit(props, "class")}
      class={cn(
        "relative inline-flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-lg bg-neutral p-0.5",
        props.class as string | undefined,
      ) as never}
    />
  )
}

export function TabsIndicator(props: ComponentProps<typeof T.TabsIndicator>) {
  return (
    <T.TabsIndicator
      data-slot="tabs-indicator"
      {...omit(props, "class")}
      class={cn(
        "pointer-events-none absolute top-0 left-0 z-0 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) translate-y-(--active-tab-top) rounded-md bg-surface-panel shadow-sm transition-[transform,width,height] duration-snap ease-out",
        props.class as string | undefined,
      ) as never}
    />
  )
}

export function TabsTab(props: ComponentProps<typeof T.TabsTab>) {
  return (
    <T.TabsTab
      data-slot="tabs-tab"
      {...omit(props, "class")}
      class={cn(
        "relative z-10 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-caption font-medium text-secondary outline-none transition-colors duration-snap ease-out hover:text-primary focus-visible:ring-2 focus-visible:ring-fill-accent data-selected:text-primary",
        props.class as string | undefined,
      ) as never}
    />
  )
}

export function TabsPanel(props: ComponentProps<typeof T.TabsPanel>) {
  return (
    <T.TabsPanel
      data-slot="tabs-panel"
      {...omit(props, "class")}
      class={cn("outline-none", props.class as string | undefined) as never}
    />
  )
}

/** Duet's pill tabs (data-cds-tab-variant="pill"), as in the Tasks pane: a row of control-height tabs at the sm size. */
export function PillTabsList(props: ComponentProps<typeof T.TabsList>) {
  return <T.TabsList data-size="sm" {...omit(props, "class")} class={cn("-mx-2.5 flex items-center font-sans", props.class as string | undefined) as never} />
}

/** One pill: body text at the control weight; the selected fill on the active tab, the ghost wash on the others' hover. */
export function PillTab(props: ComponentProps<typeof T.TabsTab>) {
  return (
    <T.TabsTab
      data-cds-tab-variant="pill"
      {...omit(props, "class")}
      class={cn(
        "relative isolate inline-flex h-control shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-none bg-transparent px-md text-body font-control text-primary outline-none select-none before:absolute before:inset-y-0 before:inset-x-px before:-z-1 before:rounded before:transition-shadow before:duration-fast hover:before:bg-fill-ghost-hover data-selected:before:bg-fill-ghost-selected data-selected:hover:before:layers-1-fill-ghost-hover focus-visible:before:shadow-focus",
        props.class as string | undefined,
      ) as never}
    />
  )
}
