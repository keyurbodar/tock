import { limits } from "./limits"

/** The axis a drag commits to once it passes the swipe intent: x when it runs swipe-ratio times wider than tall. */
export const lockAxis = (dx: number, dy: number): "x" | "y" | undefined =>
  Math.hypot(dx, dy) < limits["swipe-intent"]
    ? undefined
    : Math.abs(dx) > Math.abs(dy) * limits["swipe-ratio"]
      ? "x"
      : "y"

/** iOS-style rubber-band resistance past a boundary. */
export function rubberBand(offset: number, dimension: number, constant = 0.55): number {
  if (dimension <= 0 || offset <= 0) return 0
  return (offset * dimension * constant) / (dimension + constant * offset)
}

/** Projects deceleration distance from release velocity (px/s) using UIScrollView deceleration rate. */
export function projectDistance(velocityPxPerSec: number, decelerationRate = 0.998): number {
  return ((velocityPxPerSec / 1000) * decelerationRate) / (1 - decelerationRate)
}

export interface VelocityTracker {
  readonly reset: () => void
  readonly add: (timestampMs: number, position: number) => void
  readonly velocity: (nowMs: number) => number
}

const VELOCITY_WINDOW_MS = 100

/** Tracks pointer samples over a short trailing window and returns instantaneous velocity in px/s. */
export function createVelocityTracker(): VelocityTracker {
  const samples: Array<{ readonly t: number; readonly p: number }> = []

  return {
    reset: () => {
      samples.length = 0
    },
    add: (t: number, p: number) => {
      samples.push({ t, p })
      const cutoff = t - VELOCITY_WINDOW_MS
      while (samples.length > 2 && samples[0]!.t < cutoff) {
        samples.shift()
      }
    },
    velocity: (nowMs: number) => {
      const cutoff = nowMs - VELOCITY_WINDOW_MS
      while (samples.length > 0 && samples[0]!.t < cutoff) {
        samples.shift()
      }
      if (samples.length < 2) return 0
      const first = samples[0]!
      const last = samples[samples.length - 1]!
      const dt = last.t - first.t
      if (dt <= 0) return 0
      return ((last.p - first.p) / dt) * 1000
    },
  }
}
