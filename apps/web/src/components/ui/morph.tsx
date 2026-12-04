import { createEffect, onCleanup, onSettled } from "solid-js"
import type { TextMorph } from "torph"
import { ease, speed } from "~/lib/motion"

/** torph loads beside the first frame; until it lands, and at rest, a Morph is plain text. */
const torph = Promise.all([import("torph"), import("torph/plugins/odometer")])

/**
 * Text that morphs between values with torph (torph.dev) within the feedback speed: what stays slides, what's new fades in,
 * what's gone fades out. `numbers` rolls digits on an odometer instead. It follows prefers-reduced-motion, picks up
 * mid-morph when values arrive fast, and screen readers and selection only ever see the plain string.
 */
export function Morph(props: { text: string; numbers?: boolean; class?: string; key?: string }) {
  let el!: HTMLSpanElement
  let morph: TextMorph | undefined
  onSettled(() => {
    void torph.then(([{ TextMorph }, { odometer }]) => {
      if (!el.isConnected) return
      morph = new TextMorph({ element: el, duration: speed("feedback"), ease: ease("out-quint"), plugins: props.numbers ? [odometer()] : [] })
      morph.update(props.text)
    })
  })
  // A new key is a different thing (another chat's title): it swaps at once. Only a change within one key morphs.
  let lastKey = props.key
  createEffect(
    () => [props.text, props.key] as const,
    ([text, key]) => {
      const same = key === lastKey
      lastKey = key
      if (morph && same) morph.update(text)
      else {
        morph?.destroy()
        morph = undefined
        el.textContent = text
        if (!same)
          void torph.then(([{ TextMorph }, { odometer }]) => {
            if (!el.isConnected || morph) return
            morph = new TextMorph({ element: el, duration: speed("feedback"), ease: ease("out-quint"), plugins: props.numbers ? [odometer()] : [] })
          })
      }
    },
  )
  onCleanup(() => morph?.destroy())
  return <span ref={el} data-slot="morph" class={props.class} />
}
