import { tokens } from "@tock/tokens"

/**
 * Overlay scrollbar: one thin thumb that shows on the box you scroll or hover, never permanently. Native scrollbars are
 * hidden app-wide (scrollbar.css), so no box reserves a gutter and nothing shifts when a thumb appears. The layer is a
 * single fixed element that moves into the scroller's top layer (an open dialog or popover) so it is never painted
 * underneath one. Positions are read from the scroller each frame only while a thumb is visible; dragging a thumb
 * scrolls its box. Reduced motion keeps the thumb but drops the fade (scrollbar.css). Opt a box out with data-no-scrollbar.
 */

const size = tokens.size
const hideAfter = tokens.motion.duration["scroll-hide"]

type Axis = "y" | "x"

let layer: HTMLDivElement | undefined
const thumbs = {} as Record<Axis, HTMLDivElement>
let active: HTMLElement | undefined
let hovered: HTMLElement | undefined
/** The pointer is over the thumb's lane (the trailing strip of the hovered box), so the thumb stays up to be grabbed. */
let near = false
let dragging: { axis: Axis; from: number; start: number; ratio: number } | undefined
let frame = 0
let hideTimer = 0

const px = (n: number) => n + "px"

const scrolls = (el: Element, axis: Axis) => {
  const style = getComputedStyle(el)
  const overflow = axis === "y" ? style.overflowY : style.overflowX
  if (overflow !== "auto" && overflow !== "scroll") return false
  return axis === "y" ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1
}

/** The nearest box under a node that actually scrolls; the page root never does in Tock. */
function scroller(node: EventTarget | null): HTMLElement | undefined {
  let el: Element | null = node instanceof Element ? node : node instanceof Node ? node.parentElement : null
  while (el && el !== document.body && el !== document.documentElement) {
    if (el instanceof HTMLElement && (scrolls(el, "y") || scrolls(el, "x")) && !el.closest("[data-no-scrollbar]") && visible(el)) return el
    el = el.parentElement
  }
  return undefined
}

/**
 * A box only gets a thumb when all of it is on screen inside the boxes that clip it. A code block or a step's output
 * half-hidden inside a scrolled pane would otherwise draw its thumb outside that pane (the stray lines Keyur saw); the
 * thumb goes to the box around it instead, whose edges you can see.
 */
function visible(el: HTMLElement) {
  const box = el.getBoundingClientRect()
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
    const style = getComputedStyle(up)
    if (style.overflowX === "visible" && style.overflowY === "visible") continue
    const clip = up.getBoundingClientRect()
    if (box.top < clip.top - 1 || box.bottom > clip.bottom + 1 || box.left < clip.left - 1 || box.right > clip.right + 1) return false
  }
  return true
}

function ensure() {
  if (layer) return layer
  layer = document.createElement("div")
  layer.className = "tds-sb-layer"
  layer.setAttribute("aria-hidden", "true")
  for (const axis of ["y", "x"] as const) {
    const thumb = document.createElement("div")
    thumb.className = "tds-sb-thumb"
    thumb.dataset.axis = axis
    thumb.dataset.off = ""
    thumb.addEventListener("pointerdown", (e) => grab(e, axis))
    thumb.addEventListener("pointerenter", schedule)
    thumb.addEventListener("pointerleave", schedule)
    thumbs[axis] = thumb
    layer.append(thumb)
  }
  document.body.append(layer)
  return layer
}

/** Keep the layer in the same top layer as the box, so a palette or dialog never paints over its own thumb. */
function host(el: HTMLElement) {
  const top = el.closest<HTMLElement>("dialog[open], [popover]") ?? document.body
  const l = ensure()
  if (l.parentElement !== top) top.append(l)
}

function place() {
  frame = 0
  const el = active
  if (!el || !layer) return
  if (!el.isConnected || !visible(el)) return hide(true)
  const origin = layer.getBoundingClientRect()
  const box = el.getBoundingClientRect()
  const inset = size["scrollbar-inset"]
  for (const axis of ["y", "x"] as const) {
    const thumb = thumbs[axis]
    const view = axis === "y" ? el.clientHeight : el.clientWidth
    const total = axis === "y" ? el.scrollHeight : el.scrollWidth
    if (total <= view + 1 || !scrolls(el, axis)) {
      thumb.dataset.off = ""
      continue
    }
    delete thumb.dataset.off
    const track = view - inset * 2
    const length = Math.max(size["scrollbar-min"], (view / total) * track)
    const scrolled = axis === "y" ? el.scrollTop : Math.abs(el.scrollLeft)
    const offset = inset + (scrolled / (total - view)) * (track - length)
    const thick = thumb.matches(":hover") || dragging?.axis === axis ? size["scrollbar-hover"] : size.scrollbar
    if (axis === "y") {
      const left = box.left - origin.left + el.clientLeft + el.clientWidth - inset - thick
      thumb.style.width = px(thick)
      thumb.style.height = px(length)
      thumb.style.transform = "translate(" + px(left) + ", " + px(box.top - origin.top + el.clientTop + offset) + ")"
    } else {
      const top = box.top - origin.top + el.clientTop + el.clientHeight - inset - thick
      thumb.style.height = px(thick)
      thumb.style.width = px(length)
      thumb.style.transform = "translate(" + px(box.left - origin.left + el.clientLeft + offset) + ", " + px(top) + ")"
    }
  }
}

function schedule() {
  frame ||= requestAnimationFrame(place)
}

function show(el: HTMLElement) {
  if (active !== el) {
    active = el
    host(el)
  }
  ensure().dataset.on = ""
  schedule()
}

function hide(now = false) {
  clearTimeout(hideTimer)
  const off = () => {
    if (dragging || near) return
    if (layer) delete layer.dataset.on
  }
  if (now) {
    active = undefined
    return off()
  }
  hideTimer = window.setTimeout(off, hideAfter)
}

function grab(e: PointerEvent, axis: Axis) {
  const el = active
  if (!el || e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  const thumb = thumbs[axis]
  thumb.setPointerCapture(e.pointerId)
  const view = axis === "y" ? el.clientHeight : el.clientWidth
  const total = axis === "y" ? el.scrollHeight : el.scrollWidth
  const length = axis === "y" ? thumb.offsetHeight : thumb.offsetWidth
  const track = view - size["scrollbar-inset"] * 2
  dragging = { axis, from: axis === "y" ? e.clientY : e.clientX, start: axis === "y" ? el.scrollTop : el.scrollLeft, ratio: (total - view) / Math.max(1, track - length) }
  thumb.dataset.drag = ""
  const move = (ev: PointerEvent) => {
    if (!dragging) return
    const delta = ((axis === "y" ? ev.clientY : ev.clientX) - dragging.from) * dragging.ratio
    if (axis === "y") el.scrollTop = dragging.start + delta
    else el.scrollLeft = dragging.start + delta
  }
  const up = () => {
    dragging = undefined
    delete thumb.dataset.drag
    thumb.removeEventListener("pointermove", move)
    schedule()
    hide()
  }
  thumb.addEventListener("pointermove", move)
  thumb.addEventListener("pointerup", up, { once: true })
  thumb.addEventListener("pointercancel", up, { once: true })
}

/** Install once at boot: every scrolling box in the app gets the overlay thumb, with no per-component wiring. */
export function installScrollbar(root: Document = document) {
  root.addEventListener(
    "scroll",
    (e) => {
      const el = e.target
      if (!(el instanceof HTMLElement) || el.closest("[data-no-scrollbar]")) return
      show(el)
      hide()
    },
    { capture: true, passive: true },
  )
  root.addEventListener(
    "pointerover",
    (e) => {
      if (e.pointerType !== "mouse" || dragging) return
      if (layer?.contains(e.target as Node)) return
      const el = scroller(e.target)
      if (el === hovered) return
      hovered = el
      // Entering a box only flashes its thumb, as macOS does; it stays up while you scroll or reach for its lane.
      if (el) show(el)
      hide()
    },
    { passive: true },
  )
  let pending = 0
  root.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType !== "mouse" || pending) return
      const x = e.clientX
      const y = e.clientY
      pending = requestAnimationFrame(() => {
        pending = 0
        const el = hovered
        if (!el) return
        const box = el.getBoundingClientRect()
        const lane = size["scrollbar-lane"]
        const now = y >= box.top && y <= box.bottom && x <= box.left + el.clientLeft + el.clientWidth && x >= box.left + el.clientLeft + el.clientWidth - lane
        if (now === near) return
        near = now
        if (now) {
          show(el)
          clearTimeout(hideTimer)
        } else hide()
      })
    },
    { passive: true },
  )
  root.documentElement.addEventListener("pointerleave", () => ((hovered = undefined), (near = false), hide()), { passive: true })
  window.addEventListener("resize", schedule, { passive: true })
}
