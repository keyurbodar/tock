import { createSignal, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import type { VisualCard } from "../visual/visual"
import { lazyModule } from "~/lib/lazy"

/**
 * The visual chunk (runtime, frame and the inlined fonts) loads when the first visual renders, not while the app idles:
 * a home-screen boot has no visual to warm (startup.md F5). Until it lands the card holds a quiet box of the same width and its smallest height: the title row and the frame's
 * minimum (visual.tsx V.minHeight).
 */
const [Card, setCard] = createSignal<typeof VisualCard>()
export const loadVisual = lazyModule(() => import("../visual/visual").then((module) => void setCard(() => module.VisualCard)))

export function VisualBlock(props: { title: string; html: string; live: boolean; store?: string; cacheKey?: string; onSend: (text: string) => void }) {
  void loadVisual()
  return (
    <Show when={Card()} fallback={<div class="flex min-h-22 flex-col gap-3 text-sm text-fg-muted" aria-busy="true" />}>
      {(component) => <Dynamic component={component()} title={props.title} html={props.html} live={props.live} store={props.store} cacheKey={props.cacheKey} onSend={props.onSend} />}
    </Show>
  )
}
