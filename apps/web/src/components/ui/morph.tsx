import { createEffect, onCleanup, onSettled } from "solid-js"
import type { TextMorph } from "torph"
import { ease, speed } from "~/lib/motion"

/** torph loads beside the first frame; until it lands, and at rest, a Morph is plain text. */
const torph = Promise.all([import("torph"), import("torph/plugins/blur"), import("torph/plugins/odometer")])

/**
 * Text that morphs between values with torph (torph.dev): what stays slides, what's new rises out of Linear's reveal blur,
 * what's gone blurs away. `numbers` rolls digits on an odometer instead. It follows prefers-reduced-motion, picks up
 * mid-morph when values arrive fast, and screen readers and selection only ever see the plain string.
 */
export function Morph(props: { text: string; numbers?: boolean; class?: string }) {
  let el!: HTMLSpanElement
  let morph: TextMorph | undefined
  onSettled(() => {
    void torph.then(([{ TextMorph }, { blur }, { odometer }]) => {
      if (!el.isConnected) return
      morph = new TextMorph({ element: el, duration: speed("regularTransition"), ease: ease("out-quint"), plugins: [props.numbers ? odometer() : blur({ amount: "var(--blur-reveal)" })] })
      morph.update(props.text)
    })
  })
  createEffect(
    () => props.text,
    (text) => {
      if (morph) morph.update(text)
      else el.textContent = text
    },
  )
  onCleanup(() => morph?.destroy())
  return <span ref={el} data-slot="morph" class={props.class} />
}
