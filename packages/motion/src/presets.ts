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
