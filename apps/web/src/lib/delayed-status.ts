import { createEffect, createSignal, untrack } from "solid-js"
import { delayedStatusDeadline, shownDelayedStatus, stepDelayedStatus, type DelayedStatusState } from "@tock/client/delayedStatus"

/**
 * t3code:apps/web/src/hooks/useDelayedStatus.ts as a Solid primitive: the value shows only after it has stayed set for
 * the show delay, then holds for the minimum time, so a quick flicker never flashes on screen. useDeadlinePassed becomes
 * a timer that steps the state again when its deadline arrives.
 */
export function createDelayedStatus<A>(key: () => string, value: () => A | null, showDelayMs?: number): () => A | null {
  const [state, setState] = createSignal<DelayedStatusState<A>>(stepDelayedStatus<A>(null, { key: untrack(key), value: untrack(value), deadlinePassed: false, showDelayMs }, Date.now))
  const [tick, setTick] = createSignal(0)
  createEffect(
    () => ({ key: key(), value: value(), tick: tick() }),
    (input) => {
      const current = untrack(state)
      const deadline = delayedStatusDeadline(current)
      const next = stepDelayedStatus(current, { key: input.key, value: input.value, deadlinePassed: deadline !== null && Date.now() >= deadline, showDelayMs }, Date.now)
      if (next !== current) setState(() => next)
      const nextDeadline = delayedStatusDeadline(next)
      if (nextDeadline === null) return
      const timer = setTimeout(() => setTick((count) => count + 1), Math.max(0, nextDeadline - Date.now()))
      return () => clearTimeout(timer)
    },
  )
  return () => shownDelayedStatus(state(), key())
}
