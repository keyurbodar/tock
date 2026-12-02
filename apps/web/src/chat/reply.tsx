import { Icon } from "~/components/ui/icon"
import { createSignal, onCleanup, onSettled, Show, untrack } from "solid-js"
import { Pressable } from "~/components/ui/button"
import { ReplyLine } from "~/components/chat/reply"
import { COMPOSER_BANNER_FADE_IN, ComposerBannerAttachment, ComposerBannerDismiss, ComposerNotice } from "~/components/chat/composer-banner"
import { CiteButton } from "~/components/chat/citation"
import { EnvironmentId, MessageId, ThreadId } from "@tock/client/contracts/index"
import type { AssistantCitation } from "@tock/client/contracts/assistantCitations"
import { captureAssistantTextSelection, type AssistantCitationSourceAnchor } from "@tock/client/lib/assistantTextSelection"
import { isSelectionRectVisible, observeSelectionActions, resolveSelectionActionPosition, type SelectionActionPoint } from "@tock/client/lib/selectionActions"
import { layerOpen } from "../lib/layers"
import { authorOf, excerpt, quoteFor, setQuote, type Quote, type QuoteKind } from "./quote"
import { CITATION_ENVIRONMENT } from "./citation"
import { citeInComposer } from "./composer"
import { plainText } from "../state/app"
import { registerActions, type ReplyTarget } from "./message"
import { unfold } from "./fold"

const focusComposer = () => document.querySelector<HTMLElement>("[data-composer-wrap] .ProseMirror")?.focus()

export function reply(sessionId: string, quote: Quote) {
  setQuote(sessionId, quote)
  requestAnimationFrame(focusComposer)
}

const bubblesOf = (ref: string) => [...document.querySelectorAll<HTMLElement>('[data-timeline-column] [data-ref="' + CSS.escape(ref) + '"]')]

/** Scrolls to a quoted message (the transcript mounts it first when it is off screen) and flashes it. */
export async function jumpTo(ref: string) {
  let found = bubblesOf(ref)
  if (found.length === 0) {
    dispatchEvent(new CustomEvent("tock:transcript-reveal", { detail: { ref } }))
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    found = bubblesOf(ref)
  }
  const first = found[0]
  if (!first) return false
  unfold(...found)
  const scroller = first.closest<HTMLElement>("[data-timeline-viewport]")
  const box = first.getBoundingClientRect()
  const view = scroller?.getBoundingClientRect()
  if (!scroller || (view && box.top >= view.top && box.bottom <= view.bottom)) return true
  first.scrollIntoView({ block: "center", behavior: "smooth" })
  return true
}

/** The first picture inside a quoted message, for the reply line's thumbnail. */
const thumbOf = (ref: string) => bubblesOf(ref).map((el) => el.querySelector<HTMLImageElement>("img")?.currentSrc).find(Boolean)

/** A reply's quote above your bubble: who and one line of what they said; it jumps to the original. */
export function QuoteChip(props: { source: string; excerpt: string; kind?: QuoteKind; partial?: boolean; exists: boolean }) {
  const [thumb, setThumb] = createSignal<string>()
  onSettled(() => {
    if (props.kind === "media" && props.exists) requestAnimationFrame(() => setThumb(thumbOf(props.source)))
  })
  return <ReplyLine author={authorOf(props.source)} excerpt={props.excerpt} partial={props.partial} gone={!props.exists} thumb={thumb()} onJump={() => void jumpTo(props.source)} />
}

/** The strip on the composer while you reply; Escape or × clears it. */
export function QuotePreview(props: { sessionId: string }) {
  const clear = () => setQuote(props.sessionId, undefined)
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !quoteFor(props.sessionId)) return
    if (layerOpen('[data-composer-command-drawer], [data-held], [role="menu"], [role="dialog"], [data-peek]')) return
    event.preventDefault()
    event.stopPropagation()
    clear()
  }
  addEventListener("keydown", onKey, { capture: true })
  onCleanup(() => removeEventListener("keydown", onKey, { capture: true }))
  return (
    <Show when={quoteFor(props.sessionId)}>
      {(quote) => (
        // t3code:apps/web/src/components/chat/ChatComposer.tsx replyBannerItems: a ComposerBannerStack item (ReplyIcon,
        // "Replying to", the quoted words as a button back to the source, Cancel reply) on ComposerBanner.Attachment.
        <ComposerBannerAttachment class={COMPOSER_BANNER_FADE_IN}>
          <ComposerNotice
            icon={<Icon name="arrow-bend-up-left" />}
            title="Replying to"
            description={
              <Pressable class="cursor-pointer hover:text-foreground" onClick={() => void jumpTo(quote().ref)}>
                {excerpt(quote().text)}
              </Pressable>
            }
            actions={<ComposerBannerDismiss label="Cancel reply" onClick={() => (clear(), focusComposer())} />}
          />
        </ComposerBannerAttachment>
      )}
    </Show>
  )
}

const bubbleAt = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-timeline-column] [data-ref]") ?? undefined

/** What a reply is to, read off the element it starts from: a code block quotes its first line, media its file names. */
const fileNames = (el: Element) =>
  [...el.querySelectorAll<HTMLElement>("[data-name], img[alt], video[aria-label]")].map((node) => node.dataset.name || node.getAttribute("alt") || node.getAttribute("aria-label") || "").filter(Boolean)
export function quoteFrom(el: HTMLElement, text: (ref: string) => string | undefined): Quote {
  const ref = el.dataset.ref!
  if (el.dataset.kind === "code") {
    const code = el.querySelector("code")?.textContent ?? ""
    const lang = el.querySelector<HTMLElement>("[data-lang]")?.textContent?.trim()
    return { ref, kind: "code", text: (lang ? lang + ": " : "") + (code.split("\n").find((line) => line.trim()) ?? "Code") }
  }
  if (el.dataset.kind === "media") {
    const names = fileNames(el)
    const photos = el.querySelectorAll("img").length
    const label = names.length === 1 ? names[0]! : photos && photos === names.length ? photos + " photos" : Math.max(names.length, 1) + " files"
    return { ref, kind: "media", text: label }
  }
  return { ref, kind: "text", text: plainText(text(ref) ?? "") }
}

type Selected = { citation: AssistantCitation; position: SelectionActionPoint; sourceAnchor: AssistantCitationSourceAnchor }

/**
 * One chat's message actions: Reply and Copy for its messages' rails, double-click to reply, and t3code's
 * AssistantSelectionToolbar: a selection inside a response offers Cite, which lands a citation chip in the composer.
 */
export function ReplyActions(props: { sessionId: string; scroller: () => HTMLElement | undefined; text: (ref: string) => string | undefined }) {
  const whole = (ref: string, el?: HTMLElement): Quote => (el ? quoteFrom(el, props.text) : { ref, kind: "text", text: plainText(props.text(ref) ?? "") })
  const [selection, setSelection] = createSignal<Selected>()
  let toolbar: HTMLButtonElement | undefined
  let actions: ReturnType<typeof observeSelectionActions> | undefined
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
  const update = (viewport: HTMLElement, pointer: SelectionActionPoint | null) => {
    const captured = captureAssistantTextSelection(viewport, getSelection())
    const messageId = captured?.source.dataset.assistantCitationSource
    if (!captured || !messageId) return void setSelection(undefined)
    const rect = captured.range.getBoundingClientRect()
    const viewportRect = viewport.getBoundingClientRect()
    if (!isSelectionRectVisible(rect, [viewportRect])) return void setSelection(undefined)
    const rects = captured.range.getClientRects()
    const pointerOnText = pointer !== null && Array.from(rects).some((line) => pointer.x >= line.left - 8 && pointer.x <= line.right + 8 && pointer.y >= line.top - 8 && pointer.y <= line.bottom + 8)
    setSelection({
      sourceAnchor: { source: captured.source, range: captured.range, viewport },
      citation: { version: 1, environmentId: EnvironmentId.make(CITATION_ENVIRONMENT), threadId: ThreadId.make(props.sessionId), messageId: MessageId.make(messageId), ...captured.selector },
      position: resolveSelectionActionPosition({ bounds: viewportRect, selectionRect: rects.item(rects.length - 1) ?? rect, pointer: pointerOnText ? pointer : null, viewport: { width: innerWidth, height: innerHeight } }),
    })
  }
  let scroller: HTMLElement | undefined
  onSettled(() => {
    scroller = props.scroller()
    if (!scroller) return
    const viewport = scroller
    viewport.dataset.assistantCitationViewport = ""
    viewport.addEventListener("dblclick", onDblClick)
    actions = observeSelectionActions({ element: viewport, getActionElement: () => toolbar ?? null, restoreAfterScroll: true, immediateMultiClick: true, onSelection: (pointer) => update(viewport, pointer), onDismiss: () => setSelection(undefined) })
    document.addEventListener("selectionchange", actions.selectionChanged)
  })
  onCleanup(() => {
    scroller?.removeEventListener("dblclick", onDblClick)
    if (actions) document.removeEventListener("selectionchange", actions.selectionChanged)
    actions?.dispose()
  })
  const dismiss = () => {
    actions?.cancel()
    setSelection(undefined)
  }
  const cite = () => {
    const at = selection()
    if (!at) return
    citeInComposer(props.sessionId, at.citation, at.sourceAnchor)
    getSelection()?.removeAllRanges()
    dismiss()
  }
  return (
    <Show when={selection()}>
      {(at) => <CiteButton ref={(el) => (toolbar = el)} text={at().citation.text} x={at().position.x} y={at().position.y} onCite={cite} onDismiss={dismiss} />}
    </Show>
  )
}
