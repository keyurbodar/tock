import { createEffect, createSignal, onCleanup, untrack } from "solid-js"
import { behavior } from "~/lib/behavior"
import { speed } from "~/lib/motion"

const SPACE = /\s/

/**
 * Where a reveal that has shown `from` characters of `text` and may show `budget` more stops: always at the end of a
 * whole word, never inside one. While the text is still arriving its last word may be cut off, so the reveal stops
 * before it; once the text is final it may run to the end.
 */
export function revealEnd(text: string, from: number, budget: number, live: boolean): number {
  if (from >= text.length) return text.length
  let end = Math.min(text.length, from + Math.max(0, Math.floor(budget)))
  if (end === from) return from
  while (end < text.length && !SPACE.test(text[end]!)) end += 1
  if (end < text.length || !live) return end
  let last = text.length
  while (last > from && !SPACE.test(text[last - 1]!)) last -= 1
  return last
}

/**
 * Streamed text paced into whole words. Tokens land in bursts; the reveal spends a character budget each frame, at a
 * rate that rises with the backlog so it never trails the model by more than behavior.reveal.lagMs and eases between
 * rates so a burst reads as a steady run of words. `revealing` stays true until the last words have finished their
 * entrance (one --speed-stream after the reveal catches up), so the words keep their spans until they are still.
 * Text that was never live is shown as it is.
 */
export function createReveal(text: () => string, live: () => boolean, showAll: boolean) {
  const initial = untrack(text)
  let shownLength = showAll ? initial.length : 0
  let streamed = untrack(live)
  const [shown, setShown] = createSignal(showAll ? initial : "")
  const [revealing, setRevealing] = createSignal(streamed)
  let frame = 0
  let settle: ReturnType<typeof setTimeout> | undefined
  let rate = behavior.reveal.minCps
  let budget = 0
  let last = 0

  const step = (now: number) => {
    frame = 0
    const target = untrack(text)
    const dt = last ? Math.min(64, now - last) : 16
    last = now
    const backlog = target.length - shownLength
    const wanted = Math.max(behavior.reveal.minCps, (backlog * 1000) / behavior.reveal.lagMs)
    rate += (wanted - rate) * Math.min(1, dt / behavior.reveal.smoothMs)
    budget = Math.min(budget + (rate * dt) / 1000, rate * 0.25)
    const end = revealEnd(target, shownLength, budget, untrack(live))
    if (end > shownLength) {
      budget = Math.max(0, budget - (end - shownLength))
      shownLength = end
      setShown(target.slice(0, end))
    }
    if (shownLength < target.length) frame = requestAnimationFrame(step)
    else finish()
  }

  const finish = () => {
    last = 0
    if (untrack(live) || settle) return
    settle = setTimeout(() => {
      settle = undefined
      if (!untrack(live) && shownLength >= untrack(text).length) setRevealing(false)
    }, speed("stream"))
  }

  createEffect(
    () => [text(), live()] as const,
    ([target, isLive]) => {
      if (isLive && !streamed) streamed = true
      if (!streamed) {
        shownLength = target.length
        setShown(target)
        return
      }
      if (!target.startsWith(untrack(shown))) {
        shownLength = target.length
        setShown(target)
      }
      if (settle) {
        clearTimeout(settle)
        settle = undefined
      }
      setRevealing(true)
      if (shownLength < target.length) frame ||= requestAnimationFrame(step)
      else finish()
    },
  )
  onCleanup(() => {
    cancelAnimationFrame(frame)
    clearTimeout(settle)
  })
  return { shown, revealing }
}
