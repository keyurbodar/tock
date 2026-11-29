import { tokens } from "@tock/tokens"
import { prefersReducedMotion } from "./core"
import { inputInitiated, keyboardInitiated } from "./instant"
import { resizing } from "./resize"

/**
 * Fit: a box whose height follows its content as a short, interruptible glide, like a dynamic island. A ResizeObserver
 * on the content gives the target (measured after layout, so it never forces one); one shared requestAnimationFrame loop
 * eases every live box toward its target (motion.fit.tau, an exponential approach that keeps going from wherever it is
 * when the target moves) and only writes. Each step dispatches a bubbling "tds-fit" event whose detail is the change in
 * pixels, so a scroller that follows its end can move by exactly that much in the same frame, with no read.
 * clip carries data-capped while its content is taller than max, so it can scroll only then (no scrollbar flashing while it grows).
 * A change caused by a press or a shortcut, reduced motion, or a live resize lands at once (the instant rule).
 */
export interface Fit {
  /** The next content change lands in its final size in the same frame (call it before a press opens or closes something): the box lets go of its height at once, so even a layout read in this frame sees the new size, and takes it back when the content settles. */
  instant(): void
  /** Release the box: it goes back to its natural height. */
  stop(): void
}

interface Box {
  clip: HTMLElement
  value: number
  target: number
  max: () => number
}

const moving = new Set<Box>()
let frame = 0
let last = 0
const F = tokens.motion.fit

function write(box: Box, next: number) {
  const delta = next - box.value
  box.value = next
  box.clip.style.height = next + "px"
  if (delta) box.clip.dispatchEvent(new CustomEvent("tds-fit", { bubbles: true, detail: delta }))
}

function tick(now: number) {
  frame = 0
  const dt = last ? Math.min(now - last, F["max-step"]) : F["first-step"]
  last = now
  const k = 1 - Math.exp(-dt / F.tau)
  for (const box of moving) {
    const to = Math.min(box.target, box.max())
    const next = Math.abs(to - box.value) * (1 - k) < F.rest ? to : box.value + (to - box.value) * k
    write(box, next)
    if (next === to) moving.delete(box)
  }
  if (moving.size) frame = requestAnimationFrame(tick)
  else last = 0
}

/** clip takes the drawn height (and clips or scrolls what is past it); content is measured. from is the first drawn height (default: the content's own). */
export function fit(clip: HTMLElement, content: HTMLElement, opts: { max?: () => number; from?: number } = {}): Fit {
  const box: Box = { clip, value: -1, target: 0, max: opts.max ?? (() => Number.POSITIVE_INFINITY) }
  let jump = false
  const ro = new ResizeObserver((entries) => {
    const entry = entries.at(-1)
    if (!entry) return
    box.target = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height
    const to = Math.min(box.target, box.max())
    clip.toggleAttribute("data-capped", box.target > box.max())
    if (box.value < 0) {
      box.value = opts.from ?? to
      clip.style.height = box.value + "px"
      if (box.value === to) return
    }
    if (jump || prefersReducedMotion() || keyboardInitiated() || inputInitiated() || resizing()) {
      jump = false
      moving.delete(box)
      write(box, to)
      return
    }
    if (to === box.value) return
    moving.add(box)
    if (!frame) frame = requestAnimationFrame(tick)
  })
  ro.observe(content, { box: "border-box" })
  return {
    instant: () => {
      jump = true
      moving.delete(box)
      clip.style.removeProperty("height")
    },
    stop: () => {
      ro.disconnect()
      moving.delete(box)
      clip.style.removeProperty("height")
    },
  }
}
