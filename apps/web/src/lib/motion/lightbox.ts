import { tokens } from "@tock/tokens"
import { animate } from "./core"

/**
 * The lightbox's motion: a picture grows out of its card and shrinks back into it (FLIP on the sheet curve, its corner
 * rounding from the card's to the viewer's), the veil fades with it, neighbours slide, and the end of the set bounces.
 */
const d = tokens.motion.duration
const curve = tokens.motion.curve
const px = (value: number) => value + "px"

/** The transform that puts a box drawn at `to` where `from` is. */
export const flipFrom = (from: DOMRect, to: DOMRect) => "translate(" + (from.x - to.x) + "px, " + (from.y - to.y) + "px) scale(" + from.width / to.width + ", " + from.height / to.height + ")"

export const veilIn = (veil: Element) => animate(veil, [{ opacity: 0 }, { opacity: 1 }], { duration: d["lightbox-open"], easing: curve.sheet, fill: "forwards" })
export const veilOut = (veil: Element) => animate(veil, [{ opacity: 1 }, { opacity: 0 }], { duration: d["lightbox-fade"], fill: "forwards" })

export const growFromCard = (img: Element, begin: string) =>
  animate(img, [{ transform: begin, transformOrigin: "0 0", borderRadius: px(tokens.radius["lightbox-from"]) }, { transform: "none", transformOrigin: "0 0", borderRadius: px(tokens.radius.lightbox) }], { duration: d["lightbox-open"], easing: curve.sheet })

export function shrinkToCard(img: Element, settled: string, end: string, done: () => void) {
  const run = animate(img, [{ transform: settled || "none", transformOrigin: "50% 50%" }, { transform: end, transformOrigin: "0 0", borderRadius: px(tokens.radius["lightbox-from"]) }], { duration: d["lightbox-close"], easing: curve.sheet, fill: "forwards" })
  if (!run) return done()
  run.onfinish = done
}

export function fadeOutPicture(img: Element, settled: string, done: () => void) {
  const run = animate(img, [{ opacity: 1, transform: settled || "none" }, { opacity: 0, transform: "scale(" + tokens.motion.press + ")" }], { duration: d.exit, easing: curve.out, fill: "forwards" })
  if (!run) return done()
  run.onfinish = done
}

const slide = (dir: number) => "translateX(" + dir * tokens.size["lightbox-slide"] + "px) scale(" + tokens.motion.press + ")"

/** The picture leaving slides out one way while the next slides in from the other. */
export function slidePictures(old: HTMLElement | null, next: Element, dir: number) {
  if (old) {
    old.style.position = "absolute"
    const run = animate(old, [{ opacity: 1, transform: old.style.transform || "none" }, { opacity: 0, transform: slide(-dir) }], { duration: d.layout, easing: curve.std })
    if (run) run.onfinish = () => old.remove()
    else old.remove()
  }
  animate(next, [{ opacity: 0, transform: slide(dir) }, { opacity: 1, transform: "none" }], { duration: d.swap, easing: curve.std })
}

/** At either end of the set the stage nudges and returns. */
export const bounceEdge = (stage: Element, dir: number) => animate(stage, [{ transform: "none" }, { transform: "translateX(" + dir * tokens.size["lightbox-bounce"] + "px)" }, { transform: "none" }], { duration: d.swap, easing: curve.std })

/** When the neighbours may load: once the open has played. */
export const afterOpen = (fn: () => void) => setTimeout(fn, d["lightbox-open"])
