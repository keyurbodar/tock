import { Match, Switch } from "solid-js"
import { Skeleton } from "~/components/ui/skeleton"

type BlueprintShape = "hero" | "options" | "chart" | "map" | "table" | "stats" | "card"

function inferShape(refName: string): BlueprintShape {
  const n = refName.toLowerCase()
  if (/hero|headline|total|summary|metric|price|tax/.test(n)) return "hero"
  if (/opt|choice|plan|regime|mode|card|pick|chip|filter/.test(n)) return "options"
  if (/map|geo|world|globe|route|location|city|region/.test(n)) return "map"
  if (/chart|graph|plot|bar|line|area|pie|donut|funnel|gauge|radar|trend|sketch|diag/.test(n)) return "chart"
  if (/stat|kpi|overview|snippet/.test(n)) return "stats"
  if (/table|list|row|standing|entity|step|check/.test(n)) return "table"
  return "card"
}

/**
 * Exact-shape shimmering skullet blueprint rendered for unresolved OpenUI forward references
 * while their definitions stream in below `root = Card([...])` (Video 1 top-down reveal).
 */
export function OpenUIForwardSkeleton(props: { id: string; refName: string }) {
  const shape = () => inferShape(props.refName)
  return (
    <div class="rounded-12 bg-surface-raised p-4 shadow-xs" data-openui-skeleton={props.refName}>
      <Skeleton
        loading
        id={`openui-ref:${props.id}:${props.refName}`}
        label="Loading section"
        contentClass="flex flex-col gap-3"
      >
        <Switch
          fallback={
            <>
              <div class="h-3.5 w-32 rounded-4" skullet-block="" />
              <div class="h-3 w-full rounded-4" skullet-block="" />
              <div class="h-3 w-3/4 rounded-4" skullet-block="" />
            </>
          }
        >
          <Match when={shape() === "hero"}>
            <div class="h-3 w-28 rounded-4" skullet-block="" />
            <div class="flex items-baseline gap-3">
              <div class="h-9 w-40 rounded-6" skullet-block="" />
              <div class="h-5 w-14 rounded-6" skullet-block="" />
            </div>
            <div class="h-3 w-24 rounded-4" skullet-block="" />
          </Match>

          <Match when={shape() === "options"}>
            <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div class="h-18 rounded-12" skullet-block="" />
              <div class="h-18 rounded-12" skullet-block="" />
            </div>
          </Match>

          <Match when={shape() === "stats"}>
            <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              <div class="h-16 rounded-12" skullet-block="" />
              <div class="h-16 rounded-12" skullet-block="" />
              <div class="h-16 rounded-12" skullet-block="" />
            </div>
          </Match>

          <Match when={shape() === "chart"}>
            <div class="flex items-center justify-between">
              <div class="h-3.5 w-36 rounded-4" skullet-block="" />
              <div class="h-3 w-16 rounded-4" skullet-block="" />
            </div>
            <div class="flex h-40 w-full items-end gap-3 pt-3">
              <div class="h-18 flex-1 rounded-6" skullet-block="" />
              <div class="h-30 flex-1 rounded-6" skullet-block="" />
              <div class="h-22 flex-1 rounded-6" skullet-block="" />
              <div class="h-34 flex-1 rounded-6" skullet-block="" />
              <div class="h-26 flex-1 rounded-6" skullet-block="" />
            </div>
          </Match>

          <Match when={shape() === "map"}>
            <div class="flex items-center justify-between">
              <div class="h-3.5 w-36 rounded-4" skullet-block="" />
              <div class="h-4 w-14 rounded-6" skullet-block="" />
            </div>
            <div class="aspect-16/9 w-full rounded-12" skullet-block="" />
          </Match>

          <Match when={shape() === "table"}>
            <div class="h-3.5 w-32 rounded-4" skullet-block="" />
            <div class="flex flex-col gap-2">
              <div class="h-8 w-full rounded-8" skullet-block="" />
              <div class="h-8 w-full rounded-8" skullet-block="" />
              <div class="h-8 w-full rounded-8" skullet-block="" />
            </div>
          </Match>
        </Switch>
      </Skeleton>
    </div>
  )
}

/** Initial loading blueprint before the first `root = Card(...)` line arrives or chunk loads. */
export function OpenUICardSkeleton(props: { id: string; height?: number }) {
  return (
    <div
      class="w-full max-w-190 rounded-16 bg-surface-raised p-4 shadow-xs"
      style={props.height ? { "min-height": `${props.height}px` } : undefined}
    >
      <Skeleton
        loading
        id={`openui-init:${props.id}`}
        label="Building interactive visual"
        contentClass="flex flex-col gap-3.5"
      >
        <div class="flex items-center gap-2">
          <div class="size-2.5 rounded-rounded" skullet-block="" />
          <div class="h-4 w-44 rounded-4" skullet-block="" />
        </div>
        <div class="h-24 w-full rounded-12" skullet-block="" />
        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div class="h-18 rounded-12" skullet-block="" />
          <div class="h-18 rounded-12" skullet-block="" />
        </div>
      </Skeleton>
    </div>
  )
}
