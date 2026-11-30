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

/** One observer for every bubble. It reads scrollHeight only when a bubble's box changes, after layout, never per render. */
const observer = new ResizeObserver((entries) => {
  for (const { target } of entries) measures.get(target)?.()
})

let ids = 0
/**
 * The live reply's blocks remount under their committed key when the stream ends, a word or so ahead of what the live
 * copy last showed: a long live block whose text starts the new block's text hands its open state across.
 */
type Live = { text: () => string; long: () => boolean }
const streaming = new Set<Live>()
const streamed = new Set<string>()
const continues = (body: string, shown: string) => shown !== "" && body.startsWith(shown)

/**
 * Duet's Show more: a bubble taller than size.bubble-clamp stops there, its last lines fade, and a quiet text button
 * under the fade opens it in place. Opening keeps the bubble's top where it was, closing keeps the button under the
 * pointer (its label's bottom edge), so the transcript never jumps. Nothing folds while it streams, and a reply that streamed in front of you
 * stays open when it ends rather than snapping shut under your eyes.
 */
export function createFold(key: () => string | undefined, live: () => boolean = () => false, text: () => string = () => "") {
  const saved = untrack(() => folds.get(key() ?? ""))
  const body = untrack(text)
  const ended = saved ? undefined : [...streamed].find((shown) => continues(body, shown))
  if (ended !== undefined) streamed.delete(ended)
  const handed = ended !== undefined || (!saved && [...streaming].some((other) => untrack(other.long) && continues(body, untrack(other.text))))
  const [long, setLong] = createSignal(saved?.long ?? false)
  const [open, setOpen] = createSignal(saved?.open ?? (untrack(live) || handed))
  if (untrack(live)) {
    const self: Live = { text, long }
    streaming.add(self)
    onCleanup(() => {
      streaming.delete(self)
      if (untrack(long)) streamed.add(untrack(text))
    })
  }
  const id = `tds-fold-${++ids}`
  let el: HTMLElement | undefined
  onCleanup(() => el && observer.unobserve(el))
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
  const state = () => (long() && !live() ? !open() : undefined)
  createEffect(state, paint)
  createEffect(live, (on) => {
    if (on) setOpen(true)
  })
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
    scroller.dispatchEvent(new Event("tds-hold"))
    scroller.scrollTop += edge() - before
  }
  const attach = (node: HTMLElement) => {
    if (el && el !== node) observer.unobserve(el)
    el = node
    node.id = id
    measures.set(node, () => {
      const next = node.scrollHeight - (node.dataset.fold === "open" ? row : 0) > limit
      if (next === untrack(long)) return
      setLong(next)
      remember()
    })
    openers.set(node, show)
    node.addEventListener("focusin", (event) => {
      if (node.dataset.fold === "shut" && !(event.target as HTMLElement).matches("[data-fold-toggle]")) show()
    })
    paint(untrack(state))
    observer.observe(node)
  }
  /** A reply that streamed in front of you ends open without growing a Show less row under it (the end of a stream changes nothing on screen); it folds like any other once it mounts again. */
  const streamedOpen = untrack(live)
  const more = (): JSX.Element => (
    <Show when={state() !== undefined && !(streamedOpen && open())}>
      <Pressable data-fold-toggle="" class="-mb-1.25 box-content block h-5.5 cursor-pointer pb-1.25 text-start text-xs leading-5.5 text-muted-foreground select-none pointer-fine:hover:text-foreground" aria-controls={id} aria-expanded={open() ? "true" : "false"} onClick={(event: MouseEvent) => toggle(event)}>
        {open() ? "Show less" : "Show more"}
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
