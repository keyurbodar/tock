import { Skeleton } from "~/components/ui/skeleton"
import { cn } from "~/lib/utils"
import { readCachedHeight, writeCachedHeight } from "~/surface/viz-cache"

/** The two columns an OpenUI card lays out in: the reading column, and the wide one for charts, tables and dashboards. */
export const openuiWidthClass = (wide: boolean | undefined) => (wide ? "max-w-172" : "max-w-136")

const NARROW = 544
const WIDE = 688
const widthKey = (key: string) => `${key}:column`

/** Which column a card was last laid out in, so its skeleton and its next mount use the same one. Undefined when not known. */
export const readOpenUIWide = (key: string): boolean | undefined => {
  const column = readCachedHeight(widthKey(key))
  return column === undefined ? undefined : column >= WIDE
}
export const rememberOpenUIWide = (key: string, wide: boolean) => writeCachedHeight(widthKey(key), wide ? WIDE : NARROW)

/**
 * The placeholder before the first root OpenUI node arrives or the renderer chunk loads. It takes the same column as the
 * card that replaces it, so the swap changes nothing around it.
 */
export function OpenUICardSkeleton(props: { id: string; height?: number; wide?: boolean }) {
  return (
    <div
      class={cn("w-full rounded-2xl bg-surface-panel p-4 shadow-sm", openuiWidthClass(props.wide))}
      style={props.height ? { "min-height": `${props.height}px` } : undefined}
    >
      <Skeleton
        loading
        id={`openui-init:${props.id}`}
        label="Loading visual"
        contentClass="flex flex-col gap-3"
      >
        <div class="h-3.5 w-40 rounded-sm" skullet-block="" />
        <div class="h-18 w-full rounded-lg" skullet-block="" />
      </Skeleton>
    </div>
  )
}
