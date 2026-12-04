import type { JSX } from "@solidjs/web"
import { createEffect, onCleanup, onSettled } from "solid-js"
import type { Reveal as SkulletReveal, RevealSpec } from "skullet"

/** skullet loads beside the first frame, not in it, so the shell paints without waiting on it. */
const skullet = import("skullet")

/** skullet's smart reveal, with each piece arriving out of Linear's reveal blur. */
const airy = skullet.then(({ smart }): RevealSpec => ({ ...smart, choose: (context) => ({ ...smart.choose!(context), enter: { filter: "blur(var(--blur-reveal))" } }) }))

/**
 * A loading region drawn by skullet (skullet.dev). The children render once, from sample data while `loading` and from
 * real data after; skullet measures them unseen into a skeleton that takes their exact space, so nothing moves when the
 * data lands. A load under 150ms never shows a skeleton at all. `id` keys the remembered shape across visits.
 */
export function Skeleton(props: { loading: boolean; id: string; label: string; class?: string; contentClass?: string; children: JSX.Element }) {
  let host!: HTMLDivElement
  let reveal: SkulletReveal | undefined
  const content = (<div class={props.contentClass}>{props.children}</div>) as HTMLDivElement
  const sync = (loading: boolean) => {
    if (loading) reveal?.load(content)
    else reveal?.show(content)
  }
  onSettled(() => {
    void Promise.all([skullet, airy]).then(([{ Reveal }, spec]) => {
      if (!host.isConnected) return
      reveal = new Reveal(host, { id: props.id, label: props.label, reveal: spec })
      sync(props.loading)
    })
  })
  createEffect(() => props.loading, sync)
  onCleanup(() => reveal?.destroy())
  return <div ref={host} data-slot="skeleton" class={props.class} />
}

/** Clears remembered skeleton shapes; call on sign-out so the next person never sees the last one's outline. */
export const forgetSkeletons = () => void skullet.then(({ forgetShapes }) => forgetShapes())
