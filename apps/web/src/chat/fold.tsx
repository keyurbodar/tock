import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js"
import { Pressable } from "~/components/ui/button"
import { behavior } from "~/lib/behavior"
import type { JSX } from "@solidjs/web"

type Fold = { long: boolean; open: boolean }

/** Every bubble's measured length and whether it was opened, by message for the session: a bubble that remounts (window paging, switching chats, find mounting the whole chat) paints at its folded height on its first frame instead of measuring first. */
const folds = new Map<string, Fold>()
const limit = behavior.fold.clamp + behavior.fold.fade
const row = behavior.fold.more
/**
 * The fold draws itself: the page's stylesheet has no rule for it, so a shut bubble is clamped here with inline styles
 * and unclamped by taking them off again. A shut bubble is a column that stops at the clamp plus the toggle's row; only
 * its body (the element just above the toggle) gives way, and the body's last lines fade. The heights are the fold's
 * own tokens.
 */
const clamped = new WeakSet<HTMLElement>()
const measures = new WeakMap<Element, () => void>()
const openers = new WeakMap<Element, () => void>()

/** Bubbles that resized while the page was held still (html[data-still]: a resize drag, a chat switch): measured once it lets go. */
const held = new Set<Element>()
const still = () => document.documentElement.hasAttribute("data-still")
const release = new MutationObserver(() => {
  if (still()) return
  release.disconnect()
  for (const target of held) measures.get(target)?.()
  held.clear()
})

/** One observer for every bubble. It reads scrollHeight only when a bubble's box changes, after layout, never per render. */
const observer = new ResizeObserver((entries) => {
  if (still()) {
    if (held.size === 0) release.observe(document.documentElement, { attributes: true, attributeFilter: ["data-still"] })
    for (const { target } of entries) held.add(target)
    return
  }
  for (const { target } of entries) measures.get(target)?.()
})

const toggleOf = (el: HTMLElement) => el.querySelector<HTMLElement>(":scope > [data-fold-toggle]")
const bodyOf = (el: HTMLElement) => (toggleOf(el)?.previousElementSibling ?? el.lastElementChild) as HTMLElement | null

/** The bubble's height with nothing clamped: a shut bubble's own scrollHeight is its clamp, so its body's hidden lines are added back. */
function naturalHeight(el: HTMLElement) {
  const body = bodyOf(el)
  return el.dataset.fold === "shut" && body ? el.scrollHeight - body.clientHeight + body.scrollHeight : el.scrollHeight
}

function clamp(el: HTMLElement, shut: boolean) {
  if (!shut && !clamped.has(el)) return
  if (shut) clamped.add(el)
  else clamped.delete(el)
  const toggle = toggleOf(el)
  const body = bodyOf(el)
  el.style.display = shut ? "flex" : ""
  el.style.flexDirection = shut ? "column" : ""
  el.style.overflow = shut ? "hidden" : ""
  el.style.maxHeight = shut ? `${behavior.fold.clamp + row}px` : ""
  for (const child of el.children) {
    if (!(child instanceof HTMLElement)) continue
    const isBody = shut && child === body && child !== toggle
    child.style.flexShrink = shut ? (isBody ? "1" : "0") : ""
    child.style.minHeight = isBody ? "0" : ""
    child.style.overflow = isBody ? "hidden" : ""
    child.style.maskImage = isBody ? `linear-gradient(to bottom, black calc(100% - ${behavior.fold.fade}px), transparent)` : ""
  }
}

let ids = 0
/**
 * Duet's Show more: a bubble taller than size.bubble-clamp stops there, its last lines fade, and a quiet text button
 * under the fade opens it in place. Opening keeps the bubble's top where it was, closing keeps the button under the
 * pointer (its label's bottom edge), so the transcript never jumps.
 */
export function createFold(key: () => string | undefined) {
  const saved = untrack(() => folds.get(key() ?? ""))
  const [long, setLong] = createSignal(saved?.long ?? false)
  const [open, setOpen] = createSignal(saved?.open ?? false)
  const id = `fold-${++ids}`
  const [controls, setControls] = createSignal(id)
  let el: HTMLElement | undefined
  const onFocusIn = (event: FocusEvent) => {
    if (el && el.dataset.fold === "shut" && !(event.target as HTMLElement).matches("[data-fold-toggle]")) show()
  }
  onCleanup(() => {
    if (el) {
      observer.unobserve(el)
      el.removeEventListener("focusin", onFocusIn)
    }
  })
  const remember = () => {
    const k = untrack(key)
    if (k) folds.set(k, { long: untrack(long), open: untrack(open) })
  }
  const paint = (shut: boolean | undefined) => {
    const next = shut === undefined ? undefined : shut ? "shut" : "open"
    if (!el) return
    // The body can be replaced under a shut bubble (its markdown re-renders), so the clamp is laid on again each time.
    clamp(el, next === "shut")
    if (el.dataset.fold === next) return
    if (next === undefined) delete el.dataset.fold
    else el.dataset.fold = next
  }
  const state = () => (long() ? !open() : undefined)
  createEffect(state, paint)
  const show = () => {
    if (untrack(open)) return
    setOpen(true)
    paint(false)
    remember()
  }
  const toggle = (event: MouseEvent) => {
    if (!el) return
    const opening = !untrack(open)
    const anchor = opening ? el : (event.currentTarget as HTMLElement)
    const edge = (): number => (opening ? anchor.getBoundingClientRect().top : anchor.getBoundingClientRect().bottom)
    const before = edge()
    setOpen(opening)
    paint(!opening)
    remember()
    const scroller = el.closest<HTMLElement>("[data-timeline-viewport]")
    if (!scroller) return
    scroller.dispatchEvent(new Event("tock:hold"))
    scroller.scrollTop += edge() - before
  }
  const attach = (node: HTMLElement) => {
    if (el && el !== node) {
      observer.unobserve(el)
      el.removeEventListener("focusin", onFocusIn)
    }
    el = node
    // The toggle names the bubble it controls; a bubble that already has an id keeps it.
    if (!node.id) node.id = id
    setControls(node.id)
    measures.set(node, () => {
      // The toggle is a row of its own whenever the bubble folds, shut or open; it is not part of the message's length.
      const next = naturalHeight(node) - (node.dataset.fold ? row : 0) > limit
      if (next === untrack(long)) return void (node.dataset.fold === "shut" && clamp(node, true))
      setLong(next)
      remember()
    })
    openers.set(node, show)
    node.addEventListener("focusin", onFocusIn)
    paint(untrack(state))
    observer.observe(node)
  }
  const more = (): JSX.Element => (
    <Show when={state() !== undefined}>
      <Pressable data-fold-toggle="" class="-mb-1.25 box-content block h-5.5 cursor-pointer pb-1.25 text-start text-caption leading-5.5 text-secondary select-none pointer-fine:hover:text-primary" aria-controls={controls()} aria-expanded={open() ? "true" : "false"} onClick={(event: MouseEvent) => toggle(event)}>
        {open() ? "Show less" : "Show full message"}
      </Pressable>
    </Show>
  )
  return { attach, more }
}

/** Find and reply jumps land inside folded bubbles: open the ones that hold `node` first, so what they point at is on screen. */
export function unfold(...nodes: (Node | null | undefined)[]) {
  for (const node of nodes) {
    const bubble = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-fold='shut']")
    if (bubble) openers.get(bubble)?.()
  }
}
