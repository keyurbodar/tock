import { Skeleton } from "~/components/ui/skeleton"

/** Compact initial placeholder before the first root OpenUI node arrives or chunk loads. */
export function OpenUICardSkeleton(props: { id: string; height?: number }) {
  return (
    <div
      class="w-full max-w-190 rounded-16 bg-surface-raised p-4 shadow-xs"
      style={props.height ? { "min-height": `${props.height}px` } : undefined}
    >
      <Skeleton
        loading
        id={`openui-init:${props.id}`}
        label="Loading visual"
        contentClass="flex flex-col gap-3"
      >
        <div class="h-3.5 w-40 rounded-4" skullet-block="" />
        <div class="h-18 w-full rounded-10" skullet-block="" />
      </Skeleton>
    </div>
  )
}
