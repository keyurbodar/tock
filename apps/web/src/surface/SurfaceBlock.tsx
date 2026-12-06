import { createSignal, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import type { SurfaceDocument } from "@tock/protocol/surface"
import { Skeleton } from "~/components/ui/skeleton"
import { lazyModule } from "~/lib/lazy"
import type { SurfaceCard } from "./SurfaceCard"
import { readCachedHeight } from "./viz-cache"

const [Card, setCard] = createSignal<typeof SurfaceCard>()
export const loadSurface = lazyModule(() =>
  import("./SurfaceCard").then((module) => void setCard(() => module.SurfaceCard)),
)

export function SurfaceBlock(props: {
  sessionId: string
  surface: SurfaceDocument
  onSend: (text: string) => void
}) {
  void loadSurface()
  const reserved = () => readCachedHeight(`surface:${props.surface.id}`) ?? 180

  return (
    <Show
      when={Card()}
      fallback={
        <div
          class="w-full max-w-190 rounded-lg bg-surface-panel p-4 shadow-sm [contain:layout_style]"
          style={{ "min-height": `${reserved()}px` }}
        >
          <Skeleton loading id={`surface-shell:${props.surface.id}`} label="Loading card" contentClass="flex flex-col gap-3">
            <div class="h-4 w-44 rounded-sm" skullet-block="" />
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div class="h-16 rounded-lg" skullet-block="" />
              <div class="h-16 rounded-lg" skullet-block="" />
              <div class="h-16 rounded-lg" skullet-block="" />
              <div class="h-16 rounded-lg" skullet-block="" />
            </div>
            <div class="h-28 w-full rounded-lg" skullet-block="" />
          </Skeleton>
        </div>
      }
    >
      {(component) => (
        <Dynamic
          component={component()}
          sessionId={props.sessionId}
          surface={props.surface}
          onSend={props.onSend}
        />
      )}
    </Show>
  )
}
