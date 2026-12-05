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
        "relative inline-flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-8 bg-surface-sunken p-0.5",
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
        "pointer-events-none absolute top-0 left-0 z-0 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) translate-y-(--active-tab-top) rounded-6 bg-surface-raised shadow-xs transition-[transform,width,height] duration-(--speed-feedback) ease-out-quint",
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
        "relative z-10 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-6 px-2.5 text-xs font-medium text-fg-muted outline-none transition-colors duration-(--speed-feedback) ease-out-quint hover:text-fg focus-visible:ring-2 focus-visible:ring-focus data-selected:text-fg-strong",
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
