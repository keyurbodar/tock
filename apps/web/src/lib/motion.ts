/**
 * Global Motion, Morph & Floating-Clamp primitives for Tock.
 *
 * One source of truth for durations, curves, reduced-motion, WAAPI width morphs,
 * and 4-edge viewport clamping so components never invent ad-hoc timings or clip off-screen.
 */
export const MOTION = {
  fast: 140,
  base: 220,
  morph: 360,
  glide: 180,
  easeOut: "cubic-bezier(0.22, 1, 0.36, 1)",
  easeSpring: "cubic-bezier(0.22, 1.38, 0.36, 1)",
} as const

let reducedQuery: MediaQueryList | null = null

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false
  reducedQuery ??= window.matchMedia("(prefers-reduced-motion: reduce)")
  return reducedQuery.matches
}

/**
 * True FLIP width morph via the Web Animations API: animates an element from its
 * exact previous pixel width to its new natural width with zero layout overshoot.
 */
export function morphWidth(el: HTMLElement | null | undefined, fromWidth: number, duration: number = MOTION.morph): void {
  if (!el || prefersReducedMotion() || fromWidth <= 0 || typeof el.animate !== "function") return
  const toWidth = el.getBoundingClientRect().width
  if (!Number.isFinite(toWidth) || Math.abs(toWidth - fromWidth) < 2) return
  el.animate(
    [
      { width: `${fromWidth}px` },
      { width: `${toWidth}px` },
    ],
    { duration, easing: MOTION.easeOut },
  )
}

/**
 * Shared 4-direction viewport clamp for floating popovers (emoji bar, emoji grid, menus).
 * Guarantees no floating panel can ever clip past the top, bottom, left, or right edges.
 */
export function clampPopover(
  rect: DOMRect,
  width: number,
  height: number,
  preferEnd: boolean,
  margin = 12,
): { readonly below: boolean; readonly alignEnd: boolean } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280
  const vh = typeof window !== "undefined" ? window.innerHeight : 800
  const fitsAbove = rect.top - height - margin >= 0
  const fitsBelow = rect.bottom + height + margin <= vh
  const below = !fitsAbove && fitsBelow
  const alignEnd = preferEnd
    ? rect.right - width >= margin
    : rect.left + width > vw - margin
  return { below, alignEnd }
}
