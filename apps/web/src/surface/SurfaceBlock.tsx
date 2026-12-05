import { createSignal, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import type { SurfaceDocument } from "@tock/protocol/surface"
import { Skeleton } from "~/components/ui/skeleton"
import { lazyModule } from "~/lib/lazy"
import type { SurfaceCard } from "./SurfaceCard"

const [Card, setCard] = createSignal<typeof SurfaceCard>()
export const loadSurface = lazyModule(() =>
  import("./SurfaceCard").then((module) => void setCard(() => module.SurfaceCard)),
)

export function SurfaceBlock(props: {
  sessionId: string
  surface: SurfaceDocument
  streaming?: boolean
  onSend: (text: string) => void
}) {
  void loadSurface()
  return (
    <Skeleton
      loading={!Card()}
      id={`surface:${props.surface.id}`}
      label={props.surface.title ?? "Card"}
      class="w-full max-w-190"
    >
      <Show
        when={Card()}
        fallback={
          <div class="flex flex-col gap-2.5 rounded-12 bg-surface-raised p-4 shadow-low">
            <div class="h-4 w-40 rounded-6 bg-surface-sunken" />
            <div class="h-16 w-full rounded-8 bg-surface-sunken" />
          </div>
        }
      >
        {(component) => (
          <Dynamic
            component={component()}
            sessionId={props.sessionId}
            surface={props.surface}
            streaming={props.streaming}
            onSend={props.onSend}
          />
        )}
      </Show>
    </Skeleton>
  )
}
