/**
 * Motion for script-driven animation. Speeds and easings are read from the tokens in ../tokens.css, so WAAPI animations,
 * the scroll glide and width morphs move like the stylesheet does. An interaction is instant or answers within "feedback";
 * "stream" is for motion nobody waits on while a reply arrives (scroll glide, width morphs, chart tweens). tokens.css stops
 * every CSS animation and transition under prefers-reduced-motion; script animations check prefersReducedMotion()
 * themselves. Also the 4-edge viewport clamp for floating popovers.
 */
export type Speed = "instant" | "feedback" | "stream"
export type Ease = "in-quad" | "out-quad" | "out-cubic" | "out-quint" | "in-out-quad" | "in-out-quart"

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** A --speed-* token in milliseconds. */
export function speed(name: Speed): number {
  const value = token("--speed-" + name)
  return value.endsWith("ms") ? Number.parseFloat(value) : Number.parseFloat(value) * 1000
}

/** A --ease-* token as a CSS timing function. */
export function ease(name: Ease): string {
  return token("--ease-" + name)
}

let reducedQuery: MediaQueryList | null = null

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false
  reducedQuery ??= window.matchMedia("(prefers-reduced-motion: reduce)")
  return reducedQuery.matches
}

/** FLIP width morph: animates an element from its previous pixel width to its new natural width. */
export function morphWidth(el: HTMLElement | null | undefined, fromWidth: number): void {
  if (!el || prefersReducedMotion() || fromWidth <= 0 || typeof el.animate !== "function") return
  const toWidth = el.getBoundingClientRect().width
  if (!Number.isFinite(toWidth) || Math.abs(toWidth - fromWidth) < 2) return
  el.animate([{ width: `${fromWidth}px` }, { width: `${toWidth}px` }], { duration: speed("stream"), easing: ease("in-out-quad") })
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
