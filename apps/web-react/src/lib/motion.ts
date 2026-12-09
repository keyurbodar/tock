/**
 * Motion for script-driven animation, on Duet's durations (--cds-dur-*: fast 60, snap 120, base 200, sheet 300, slow 450)
 * and curves (--cds-ease-*: out, snap, overshoot, fade), read from ../tokens.css so WAAPI animations, the scroll glide and
 * width morphs move like the stylesheet does. An interaction is instant or answers within "snap"; "sheet" is for motion
 * nobody waits on while a reply arrives (scroll glide, width morphs, chart tweens). tokens.css stops every CSS animation
 * and transition under prefers-reduced-motion; script animations check prefersReducedMotion() themselves.
 */
export type Speed = "instant" | "fast" | "snap" | "base" | "sheet" | "slow"
export type Ease = "out" | "snap" | "overshoot" | "fade" | "in-out"

const tokens = new Map<string, string>()
let watching = false

/** Token reads are cached; a theme switch (a class or style change on the root) or a reduced-motion change clears them. */
function token(name: string): string {
  if (!watching && typeof window !== "undefined") {
    watching = true
    const clear = () => tokens.clear()
    new MutationObserver(clear).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] })
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.addEventListener?.("change", clear)
  }
  let value = tokens.get(name)
  if (value === undefined) {
    value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    tokens.set(name, value)
  }
  return value
}

const SPEED_FALLBACK: Record<Speed, number> = { instant: 0, fast: 60, snap: 120, base: 200, sheet: 300, slow: 450 }

/** A Duet duration (--cds-dur-*) in milliseconds; "instant" is none. */
export function speed(name: Speed): number {
  const value = token(name === "instant" ? "--kiko-dur-instant" : "--cds-dur-" + name)
  const parsed = value.endsWith("ms") ? Number.parseFloat(value) : Number.parseFloat(value) * 1000
  return Number.isFinite(parsed) ? parsed : SPEED_FALLBACK[name]
}

/** A Duet curve (--cds-ease-*) as a CSS timing function. */
export function ease(name: Ease): string {
  return token(name === "in-out" ? "--ease-in-out" : "--cds-ease-" + name)
}

let reducedQuery: MediaQueryList | null = null

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false
  reducedQuery ??= window.matchMedia("(prefers-reduced-motion: reduce)")
  return reducedQuery.matches
}

const isWidthMorph = (animation: Animation) =>
  (typeof CSSAnimation === "undefined" || !(animation instanceof CSSAnimation)) &&
  (typeof CSSTransition === "undefined" || !(animation instanceof CSSTransition)) &&
  typeof KeyframeEffect !== "undefined" &&
  animation.effect instanceof KeyframeEffect &&
  animation.effect.getKeyframes().some((frame) => "width" in frame)

/**
 * FLIP width morph: animates an element to its new natural width from the width it showed before the change: the
 * width a morph still running had reached, else fromWidth. Returns the natural width, so a caller can store it as the
 * next morph's start without measuring again. Skipped when motion is reduced, the element is hidden, or the change is
 * under 2px.
 */
export function morphWidth(el: HTMLElement | null | undefined, fromWidth: number): number {
  if (!el) return 0
  const running = el.getAnimations().filter(isWidthMorph)
  const from = running.length > 0 ? el.getBoundingClientRect().width : fromWidth
  for (const animation of running) animation.cancel()
  const toWidth = el.getBoundingClientRect().width
  if (prefersReducedMotion() || from <= 0 || !Number.isFinite(toWidth) || Math.abs(toWidth - from) < 2 || el.checkVisibility?.() === false) return toWidth
  el.animate([{ width: `${from}px` }, { width: `${toWidth}px` }], { duration: speed("sheet"), easing: ease("out") })
  return toWidth
}
