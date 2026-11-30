import { createSignal, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { whenIdle } from "../lib/idle"
import type { VisualCard } from "../visual/visual"

/**
 * The visual chunk (runtime, frame and the inlined fonts) loads on its own, warmed while the app is idle so a visual
 * never waits on it; until it lands the card holds a quiet box of the same width.
 */
const [Card, setCard] = createSignal<typeof VisualCard>()
let loading: Promise<void> | undefined
export const loadVisual = () => (loading ??= import("../visual/visual").then((module) => void setCard(() => module.VisualCard)))
whenIdle(() => void loadVisual())

export function VisualBlock(props: { title: string; html: string; live: boolean; store?: string; onSend: (text: string) => void }) {
  void loadVisual()
  return (
    <Show when={Card()} fallback={<div class="flex flex-col gap-3 text-sm text-muted-foreground" aria-busy="true" />}>
      {(component) => <Dynamic component={component()} title={props.title} html={props.html} live={props.live} store={props.store} onSend={props.onSend} />}
    </Show>
  )
}
