/**
 * Motion for script-driven animation. Speeds and easings are read from the tokens in ../tokens.css, so WAAPI animations,
 * the scroll glide and width morphs move like the stylesheet does. An interaction is instant or answers within "feedback";
 * "stream" is for motion nobody waits on while a reply arrives (scroll glide, width morphs, chart tweens). tokens.css stops
 * every CSS animation and transition under prefers-reduced-motion; script animations check prefersReducedMotion()
 * themselves.
 */
export type Speed = "instant" | "feedback" | "stream"
export type Ease = "out-quint" | "in-out-quad" | "in-out-quart"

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

const SPEED_FALLBACK: Record<Speed, number> = { instant: 0, feedback: 75, stream: 250 }

/** A --speed-* token in milliseconds. */
export function speed(name: Speed): number {
  const value = token("--speed-" + name)
  const parsed = value.endsWith("ms") ? Number.parseFloat(value) : Number.parseFloat(value) * 1000
  return Number.isFinite(parsed) ? parsed : SPEED_FALLBACK[name]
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
  el.animate([{ width: `${from}px` }, { width: `${toWidth}px` }], { duration: speed("stream"), easing: ease("out-quint") })
  return toWidth
}
