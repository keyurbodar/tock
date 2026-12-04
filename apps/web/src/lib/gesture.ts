import { limits } from "./limits"

/** The axis a drag commits to once it passes the swipe intent: x when it runs swipe-ratio times wider than tall. Gesture
 * physics (rubber band, release velocity) come from @ui-sdk/solid/gesture. */
export const lockAxis = (dx: number, dy: number): "x" | "y" | undefined =>
  Math.hypot(dx, dy) < limits["swipe-intent"] ? undefined : Math.abs(dx) > Math.abs(dy) * limits["swipe-ratio"] ? "x" : "y"
