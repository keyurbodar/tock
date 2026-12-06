import type { JSX } from "@solidjs/web"
import { createEffect, createSignal, onCleanup, onSettled } from "solid-js"
import type { Reveal as SkulletReveal } from "skullet"

/** skullet loads beside the first frame, not in it, so the shell paints without waiting on it. */
const skullet = import("skullet")

/**
 * A loading region drawn by skullet (skullet.dev). The children render once, from sample data while `loading` and from
 * real data after; skullet measures them unseen into a skeleton that takes their exact space, so nothing moves when the
 * data lands. A load under 150ms never shows a skeleton at all. `id` keys the remembered shape across visits. Until
 * skullet has taken the region over, the sample data is laid out but not painted, so it never shows as if it were real.
 */
export function Skeleton(props: { loading: boolean; id: string; label: string; class?: string; contentClass?: string; children: JSX.Element }) {
  let host!: HTMLDivElement
  let reveal: SkulletReveal | undefined
  const [attached, setAttached] = createSignal(false)
  const content = (<div class={props.contentClass} style={{ visibility: props.loading && !attached() ? "hidden" : undefined }}>{props.children}</div>) as HTMLDivElement
  const sync = (loading: boolean) => {
    if (loading) reveal?.load(content)
    else reveal?.show(content)
  }
  onSettled(() => {
    void skullet
      .then(({ Reveal, smart }) => {
        if (!host.isConnected) return
        reveal = new Reveal(host, { id: props.id, label: props.label, reveal: smart })
        sync(props.loading)
      })
      .finally(() => setAttached(true))
  })
  createEffect(() => props.loading, sync)
  onCleanup(() => reveal?.destroy())
  return (
    <div ref={host} data-slot="skeleton" class={props.class}>
      {content}
    </div>
  )
}

/** Clears remembered skeleton shapes; call on sign-out so the next person never sees the last one's outline. */
export const forgetSkeletons = () => void skullet.then(({ forgetShapes }) => forgetShapes())
