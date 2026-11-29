/**
 * Synara's animation-timeline sync: every shimmer label and spinner runs in the same fixed steps (motion.ease.shimmer, .spin)
 * and starts at the document timeline's origin, so all of them redraw on the same frames instead of each repainting the
 * translucent surfaces around them on its own beat.
 */
const SYNCED = new Set(["tds-shimmer", "tds-spin", "tds-spin-turn"])

export function installAnimationSync() {
  if (typeof document === "undefined") return
  document.addEventListener(
    "animationstart",
    (event) => {
      if (!SYNCED.has(event.animationName) || !(event.target instanceof Element)) return
      for (const animation of event.target.getAnimations()) {
        if ((animation as CSSAnimation).animationName === event.animationName) animation.startTime = 0
      }
    },
    true,
  )
}
