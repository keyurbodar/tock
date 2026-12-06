import { onCleanup, onSettled, Show, untrack } from "solid-js"
import { Button } from "~/components/ui/button"
import { layerOpen } from "../lib/layers"
import { excerpt, quoteFor, setQuote, type Quote } from "./quote"
import { plainText } from "../state/app"
import { registerActions, type ReplyTarget } from "./message"

const focusComposer = () => document.querySelector<HTMLElement>("[data-composer-wrap] .ProseMirror")?.focus()

export function reply(sessionId: string, quote: Quote) {
  setQuote(sessionId, quote)
  requestAnimationFrame(focusComposer)
}

/** Every ui-sdk popup that takes Escape for itself, plus the roles and the composer sheet that do the same. */
const OVERLAYS = [
  ...["menu", "popover", "dialog", "alert-dialog", "drawer", "select", "combobox", "autocomplete", "trigger-menu", "command", "date-picker", "hover-card"].map((part) => `[data-slot="${part}-content"]`),
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  "[data-sheet]",
].join(", ")

/** Whether an overlay that owns Escape and the keyboard is open, so a page-level key leaves it alone. */
export const overlayOpen = () => layerOpen(OVERLAYS)

const bubblesOf = (ref: string) => [...document.querySelectorAll<HTMLElement>('[data-timeline-column] [data-ref="' + CSS.escape(ref) + '"]')]

/** The line above the composer while you reply, so the quote it sends is never a surprise; Escape or Cancel clears it. */
export function QuotePreview(props: { sessionId: string }) {
  const clear = () => setQuote(props.sessionId, undefined)
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !quoteFor(props.sessionId)) return
    // Escape in another field (find in chat, a card's input) is that field's key.
    if (event.target instanceof Element && event.target.closest("input, textarea, select") && !event.target.closest("[data-composer-wrap]")) return
    if (overlayOpen()) return
    event.preventDefault()
    event.stopPropagation()
    clear()
  }
  addEventListener("keydown", onKey, { capture: true })
  onCleanup(() => removeEventListener("keydown", onKey, { capture: true }))
  return (
    <Show when={quoteFor(props.sessionId)}>
      {(quote) => (
        <p class="mb-2 flex min-w-0 items-center gap-2 text-caption text-secondary">
          <span class="min-w-0 truncate">Replying to “{excerpt(quote().text)}”</span>
          <Button size="xs" variant="ghost-muted" onClick={() => (clear(), focusComposer())}>
            Cancel reply
          </Button>
        </p>
      )}
    </Show>
  )
}

const bubbleAt = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-timeline-column] [data-ref]") ?? undefined

/** What a reply is to, read off the element it starts from: a code block quotes its first line, media its file names. */
const fileNames = (el: Element) =>
  [...el.querySelectorAll<HTMLElement>("[data-name], img[alt], video[aria-label]")].map((node) => node.dataset.name || node.getAttribute("alt") || node.getAttribute("aria-label") || "").filter(Boolean)
function quoteFrom(el: HTMLElement, text: (ref: string) => string | undefined): Quote {
  const ref = el.dataset.ref!
  if (el.dataset.kind === "code") {
    const code = el.querySelector("code")?.textContent ?? ""
    const lang = el.querySelector<HTMLElement>("[data-lang]")?.textContent?.trim()
    return { ref, kind: "code", text: (lang ? lang + ": " : "") + (code.split("\n").find((line) => line.trim()) ?? "Code") }
  }
  if (el.dataset.kind === "media") {
    const names = fileNames(el)
    const photos = el.querySelectorAll("img").length
    const label = names.length === 1 ? names[0]! : photos && photos === names.length ? photos + " photos" : names.length > 1 ? names.length + " files" : "1 file"
    return { ref, kind: "media", text: label }
  }
  return { ref, kind: "text", text: plainText(text(ref) ?? "") }
}

/** One chat's message actions: Reply and Copy for its messages' rails, and double-click to reply. */
export function ReplyActions(props: { sessionId: string; scroller: () => HTMLElement | undefined; text: (ref: string) => string | undefined }) {
  const whole = (ref: string, el?: HTMLElement): Quote => (el ? quoteFrom(el, props.text) : { ref, kind: "text", text: plainText(props.text(ref) ?? "") })
  let leave: (() => void) | undefined
  onCleanup(() => leave?.())
  onSettled(() => {
    leave = registerActions(untrack(() => props.sessionId), {
      reply: (at: ReplyTarget) => reply(untrack(() => props.sessionId), whole(at.ref, bubblesOf(at.ref)[0])),
      text: (ref: string) => props.text(ref) ?? "",
    })
  })
  const onDblClick = (event: MouseEvent) => {
    if ((event.target as Element).closest?.("a, button")) return
    const bubble = bubbleAt(event.target as Node)
    const selected = getSelection()
    if (!bubble?.dataset.ref || (selected && !selected.isCollapsed && selected.toString().trim())) return
    reply(props.sessionId, whole(bubble.dataset.ref, bubble))
  }
  let scroller: HTMLElement | undefined
  onSettled(() => {
    scroller = props.scroller()
    scroller?.addEventListener("dblclick", onDblClick)
  })
  onCleanup(() => scroller?.removeEventListener("dblclick", onDblClick))
  return null
}
