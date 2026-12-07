import type { ComponentProps } from "react"
import { Tabs as BaseTabs } from "@base-ui/react/tabs"
import { cn } from "~/lib/utils"

export const Tabs = BaseTabs.Root
export type TabsProps = ComponentProps<typeof BaseTabs.Root>

export type TabsListProps = Omit<ComponentProps<typeof BaseTabs.List>, "className"> & {
  className?: string
}

export function TabsList({ className, ...props }: TabsListProps) {
  return (
    <BaseTabs.List
      data-slot="tabs-list"
      className={cn(
        "relative inline-flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-lg bg-neutral p-0.5",
        className,
      )}
      {...props}
    />
  )
}

export type TabsIndicatorProps = Omit<ComponentProps<typeof BaseTabs.Indicator>, "className"> & {
  className?: string
}

export function TabsIndicator({ className, ...props }: TabsIndicatorProps) {
  return (
    <BaseTabs.Indicator
      data-slot="tabs-indicator"
      className={cn(
        "pointer-events-none absolute top-0 left-0 z-0 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) translate-y-(--active-tab-top) rounded-md bg-surface-panel shadow-sm transition-[transform,width,height] duration-snap ease-out",
        className,
      )}
      {...props}
    />
  )
}

export type TabsTabProps = Omit<ComponentProps<typeof BaseTabs.Tab>, "className"> & {
  className?: string
}

export function TabsTab({ className, ...props }: TabsTabProps) {
  return (
    <BaseTabs.Tab
      data-slot="tabs-tab"
      className={cn(
        "relative z-10 inline-flex h-7 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-caption font-medium text-secondary outline-none transition-colors duration-snap ease-out hover:text-primary focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-disabled data-active:bg-surface-panel data-active:text-primary data-active:shadow-sm",
        className,
      )}
      {...props}
    />
  )
}

export type TabsPanelProps = Omit<ComponentProps<typeof BaseTabs.Panel>, "className"> & {
  className?: string
}

export function TabsPanel({ className, ...props }: TabsPanelProps) {
  return (
    <BaseTabs.Panel
      data-slot="tabs-panel"
      className={cn("outline-none", className)}
      {...props}
    />
  )
}
