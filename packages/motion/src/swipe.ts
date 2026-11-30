import { tokens } from "@tock/tokens"

const g = tokens.motion.gesture

/** Axis lock: undecided inside the dead zone, then x only for a clearly sideways move, y otherwise. Decided once per gesture. */
export function lockAxis(dx: number, dy: number): "x" | "y" | undefined {
  if (Math.hypot(dx, dy) < g["swipe-dead"]) return undefined
  return Math.abs(dx) > Math.abs(dy) * g["swipe-ratio"] ? "x" : "y"
}
