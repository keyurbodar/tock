import { createSignal, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import type { SurfaceDocument } from "@tock/protocol/surface"
import { lazyModule } from "~/lib/lazy"
import type { SurfaceCard } from "./SurfaceCard"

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
  return (
    <Show when={Card()}>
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
