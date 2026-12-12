import { withStorage } from "./web-storage"

declare global {
  interface Window {
    /** index.html's L0 paint: the user's last screen as the loading skeleton, until the real screen under it is ready. */
    __kikoL0?: HTMLElement
  }
}

/** Read by index.html's inline L0 painter, which has to stay in step with this shape. */
export const REMEMBERED_SCREEN_KEY = "kiko:skeleton:v1"
/** A part of the screen that is still loading holds the L0 paint up with this attribute. */
export const L0_HOLD_ATTRIBUTE = "data-l0-hold"
const L0_HOLD_CAP_MS = 1_200
/** dur-base: the reveal, bars out and ink in. */
const L0_FADE_MS = 150

let cap: number | undefined

/** Fades the L0 paint out once the screen under it is real: nothing on it still holds it up, or the cap passed. */
export function retireL0Paint(force = false): void {
  const l0 = window.__kikoL0
  if (!l0) return
  if (!force && document.querySelector(`[${L0_HOLD_ATTRIBUTE}]`)) {
    cap ??= window.setTimeout(() => retireL0Paint(true), L0_HOLD_CAP_MS)
    return
  }
  window.clearTimeout(cap)
  cap = undefined
  window.__kikoL0 = undefined
  performance.mark(force ? "l0-retired-capped" : "l0-retired")
  l0.style.opacity = "0"
  l0.style.pointerEvents = "none"
  window.setTimeout(() => l0.remove(), L0_FADE_MS)
}

export function forgetRememberedScreen(): void {
  withStorage("local", (store) => store.removeItem(REMEMBERED_SCREEN_KEY))
}

