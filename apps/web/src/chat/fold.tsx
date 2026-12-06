import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js"
import { Pressable } from "~/components/ui/button"
import { behavior } from "~/lib/behavior"
import type { JSX } from "@solidjs/web"

type Fold = { long: boolean; open: boolean }

/** Every bubble's measured length and whether it was opened, by message for the session: a bubble that remounts (window paging, switching chats, find mounting the whole chat) paints at its folded height on its first frame instead of measuring first. */
const folds = new Map<string, Fold>()
const limit = behavior.fold.clamp + behavior.fold.fade
const row = behavior.fold.more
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
    if (!el || el.dataset.fold === next) return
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
    node.id = id
    measures.set(node, () => {
      const next = node.scrollHeight - (node.dataset.fold === "open" ? row : 0) > limit
      if (next === untrack(long)) return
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
      <Pressable data-fold-toggle="" class="-mb-1.25 box-content block h-5.5 cursor-pointer pb-1.25 text-start text-caption leading-5.5 text-secondary select-none pointer-fine:hover:text-primary" aria-controls={id} aria-expanded={open() ? "true" : "false"} onClick={(event: MouseEvent) => toggle(event)}>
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
