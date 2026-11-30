import { tokens } from "@tock/tokens"
import { animate } from "./core"

/**
 * Named motion presets: the only way apps move things. Each reads its timing from tokens, so a timing change is a token
 * change. Add a preset here instead of calling animate from an app.
 */
const layout = { duration: tokens.motion.duration.layout, easing: tokens.motion.curve.sheet }

/** A row that moved in a list glides from where it was drawn (dy above or below) to its new slot. */
export const glideFrom = (el: Element, dy: number) => animate(el, [{ translate: "0 " + dy + "px" }, { translate: "0 0" }], layout)

/** A dragged ghost drops back by dy and is removed once it lands. */
export function dropBack(el: HTMLElement, dy: number) {
  const run = animate(el, [{ translate: "0 0" }, { translate: "0 " + dy + "px" }], { ...layout, fill: "forwards" })
  if (!run) return void el.remove()
  run.onfinish = () => el.remove()
}

/** A leaving element fades out (exit timing) and calls back once it is gone. */
export function fadeAway(el: Element, done: () => void) {
  const run = animate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: tokens.motion.duration.exit, easing: tokens.motion.curve.out, fill: "forwards" })
  if (!run) return done()
  run.onfinish = done
}

/** Cancels whatever motion is running on an element, so it rests in its final state. */
export const stopMotion = (el: Element) => el.getAnimations().forEach((animation) => animation.cancel())

/** A ghost flies by (dx, dy) on the sheet curve (a glyph landing in its pin), then is removed and `landed` runs. */
export function flyTo(ghost: HTMLElement, dx: number, dy: number, landed: () => void) {
  const run = animate(ghost, [{ transform: "none" }, { transform: "translate(" + dx + "px, " + dy + "px)" }], { duration: tokens.motion.duration["pin-flight"], easing: tokens.motion.curve.sheet, fill: "forwards" })
  const end = () => (ghost.remove(), landed())
  if (!run) return end()
  run.onfinish = end
}

/** Something that just arrived settles in: a soft scale and fade up at swap timing. */
export const settleIn = (el: Element) => animate(el, [{ scale: ".95", opacity: 0 }, { scale: "1", opacity: 1 }], { duration: tokens.motion.duration.swap, easing: tokens.motion.curve.out })

/** A tile leaves: fades and shrinks a touch, then `done` runs. */
export function shrinkAway(el: Element, done: () => void) {
  const run = animate(el, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.95)" }], { duration: tokens.motion.duration.exit, easing: tokens.motion.curve.out, fill: "forwards" })
  if (!run) return done()
  run.onfinish = done
}

/** A refused action shakes its control side to side (shake timing). */
export const shake = (el: Element | null) =>
  animate(el, [{ translate: "0" }, { translate: "calc(var(--spacing) * -1.5) 0" }, { translate: "calc(var(--spacing) * 1.5) 0" }, { translate: "calc(var(--spacing) * -0.75) 0" }, { translate: "0" }], { duration: tokens.motion.duration.shake, easing: tokens.motion.curve.std })

/** A card leaves by blurring away (layout timing), then `done` runs. */
export function blurAway(el: Element, done: () => void) {
  const run = animate(el, [{ opacity: 1, scale: "1", filter: "blur(0px)" }, { opacity: 0, scale: String(tokens.motion["press-tight"]), filter: "blur(" + tokens.motion.blur.exit + ")" }], { duration: tokens.motion.duration.layout, easing: tokens.motion.curve.std, fill: "forwards" })
  if (!run) return done()
  run.onfinish = done
}

/** Something fresh rises a little into place (tooltip timing); reduced motion only fades. */
export const riseIn = (el: Element, reduced: boolean) =>
  animate(el, reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, translate: "0 calc(var(--spacing) * 1.5)" }, { opacity: 1, translate: "0 0" }], { duration: tokens.motion.duration.tooltip, easing: tokens.motion.curve.out })

/** The peek stays up between rows: its content cross-fades through a slight blur instead of closing and reopening. */
export const peekSwap = (el: Element | null | undefined) =>
  animate(el, [{ opacity: 0.35, filter: "blur(" + tokens.motion.blur.swap + ")" }, { opacity: 1, filter: "blur(0px)" }], { duration: tokens.motion.duration.swap })
