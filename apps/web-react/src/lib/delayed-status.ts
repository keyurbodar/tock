import { useEffect, useState } from "react"
import {
  delayedStatusDeadline,
  shownDelayedStatus,
  stepDelayedStatus,
  type DelayedStatusState,
} from "@kiko/client/delayedStatus"

/**
 * Ported from t3code:apps/web/src/hooks/useDelayedStatus.ts / apps/web/src/lib/delayed-status.ts:
 * the value shows only after it has stayed set for the show delay, then holds for the minimum time,
 * so a quick flicker never flashes on screen.
 */
export function useDelayedStatus<A>(key: string, value: A | null, showDelayMs?: number): A | null {
  const [state, setState] = useState<DelayedStatusState<A>>(() =>
    stepDelayedStatus<A>(null, { key, value, deadlinePassed: false, showDelayMs }, Date.now),
  )
  const [tick, setTick] = useState(0)

  useEffect(() => {
    setState((current) => {
      const deadline = delayedStatusDeadline(current)
      const next = stepDelayedStatus(
        current,
        { key, value, deadlinePassed: deadline !== null && Date.now() >= deadline, showDelayMs },
        Date.now,
      )
      return next === current ? current : next
    })
  }, [key, value, showDelayMs, tick])

  const deadline = delayedStatusDeadline(state)
  useEffect(() => {
    if (deadline === null) return
    const timer = setTimeout(() => setTick((count) => count + 1), Math.max(0, deadline - Date.now()))
    return () => clearTimeout(timer)
  }, [deadline])

  return shownDelayedStatus(state, key)
}
