import { createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js"
import { Icon, type IconName } from "~/components/ui/icon"
import { MorphIcon } from "~/components/ui/morph-icon"
import { IconButton } from "~/components/ui/button"
import { Textarea } from "~/components/ui/field"
import { Popover, PopoverContent } from "~/components/ui/popover"
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemIcon } from "~/components/ui/menu"
import { ReplyLine, ReplyStrip } from "~/components/chat/reply"
import { flash, scrollBehavior } from "~/lib/motion"
import { layerOpen } from "../lib/layers"
import { DoneItem } from "./done-item"
import { announce } from "../shell/announce"
import { authorOf, excerpt, quoteFor, setQuote, type Quote, type QuoteKind } from "./quote"
import { plainText } from "../state/app"
import { registerActions, type ReplyTarget } from "./message"
import { unfold } from "./fold"

const focusComposer = () => document.querySelector<HTMLElement>(".tds-composer-wrap .ProseMirror")?.focus()

export function reply(sessionId: string, quote: Quote) {
  setQuote(sessionId, quote)
  requestAnimationFrame(focusComposer)
}

const bubblesOf = (ref: string) => [...document.querySelectorAll<HTMLElement>('.tds-column [data-ref="' + CSS.escape(ref) + '"]')]

/** Scrolls to a quoted message (mounting the rest of a long chat first) and flashes it. */
export async function jumpTo(ref: string) {
  let found = bubblesOf(ref)
  if (found.length === 0) {
    dispatchEvent(new Event("tds-transcript-all"))
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    found = bubblesOf(ref)
  }
  const first = found[0]
  if (!first) return false
  unfold(...found)
  const scroller = first.closest<HTMLElement>(".tds-transcript")
  const box = first.getBoundingClientRect()
  const view = scroller?.getBoundingClientRect()
  const play = () => found.forEach((el) => flash(el))
  if (!scroller || (view && box.top >= view.top && box.bottom <= view.bottom)) return play(), true
  scroller.addEventListener("scrollend", play, { once: true })
  first.scrollIntoView({ block: "center", behavior: scrollBehavior() })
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

/** The strip on the composer while you reply or comment; Escape or × clears it. */
export function QuotePreview(props: { sessionId: string }) {
  const clear = () => setQuote(props.sessionId, undefined)
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !quoteFor(props.sessionId)) return
    if (layerOpen('.tds-suggest, .tds-held, [role="menu"], [role="dialog"], .tds-peek')) return
    event.preventDefault()
    event.stopPropagation()
    clear()
  }
  addEventListener("keydown", onKey, { capture: true })
  onCleanup(() => removeEventListener("keydown", onKey, { capture: true }))
  return (
    <Show when={quoteFor(props.sessionId)}>
      {(quote) => (
        <div class="tds-quote-preview">
          <ReplyStrip
            verb={quote().partial ? "Quoting" : "Replying to"}
            author={authorOf(quote().ref)}
            excerpt={excerpt(quote().text)}
            partial={quote().partial}
            comment={quote().comment}
            clear={
              <IconButton size="icon-xs" label="Clear reply" onMouseDown={(event: MouseEvent) => event.preventDefault()} onClick={() => (clear(), focusComposer())}>
                <MorphIcon name="x" size="chip" />
              </IconButton>
            }
          />
        </div>
      )}
    </Show>
  )
}

const menuItems = (selected: string): readonly { value: string; icon: IconName; label: string }[] => [
  { value: "reply", icon: "arrow-bend-up-left", label: "Reply" },
  ...(selected ? [{ value: "quote", icon: "quotes", label: "Quote selection" } as const] : []),
  { value: "copy", icon: "copy", label: selected ? "Copy selection" : "Copy text" },
]

const bubbleAt = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(".tds-column [data-ref]:not([data-queued])") ?? undefined

/** What a reply is to, read off the element it starts from: a code block quotes its first line, media its file names. */
const fileNames = (el: Element) =>
  [...el.querySelectorAll<HTMLElement>("[data-name], img[alt], video[aria-label]")].map((node) => node.dataset.name || node.getAttribute("alt") || node.getAttribute("aria-label") || "").filter(Boolean)
export function quoteFrom(el: HTMLElement, text: (ref: string) => string | undefined): Quote {
  const ref = el.dataset.ref!
  if (el.dataset.kind === "code") {
    const code = el.querySelector("code")?.textContent ?? ""
    const lang = el.querySelector<HTMLElement>("[data-lang], .tds-code-lang")?.textContent?.trim()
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

type Picked = { ref: string; text: string; range: Range }

/**
 * Selection and message actions for one chat: a selection bar over selected text (Comment, Copy, Reply), the comment box
 * under it, the right-click menu, and double-click to reply. Popups are ui-sdk Popovers anchored to the selection, so
 * placement, flipping and dismissal are theirs.
 */
export function ReplyActions(props: { sessionId: string; scroller: () => HTMLElement | undefined; text: (ref: string) => string | undefined }) {
  const whole = (ref: string, el?: HTMLElement): Quote => (el ? quoteFrom(el, props.text) : { ref, kind: "text", text: plainText(props.text(ref) ?? "") })
  const [picked, setPicked] = createSignal<Picked>()
  const [commenting, setCommenting] = createSignal<Picked>()
  const [copied, setCopied] = createSignal(false)
  let frame = 0

  const readSelection = () => {
    frame = 0
    if (untrack(commenting)) return
    const selection = getSelection()
    const text = selection?.toString().trim() ?? ""
    const from = bubbleAt(selection?.anchorNode ?? null)
    const to = bubbleAt(selection?.focusNode ?? null)
    if (!selection || selection.isCollapsed || !text || !from || from.dataset.ref !== to?.dataset.ref) return void setPicked(undefined)
    setPicked({ ref: from.dataset.ref!, text, range: selection.getRangeAt(0).cloneRange() })
  }
  const onSelection = () => void (frame ||= requestAnimationFrame(readSelection))
  const menu = createMenuController<{ ref: string; selected: string }>()
  let target: HTMLElement | undefined
  let leave: (() => void) | undefined
  onCleanup(() => leave?.())
  onSettled(() => {
    leave = registerActions(untrack(() => props.sessionId), {
      reply: (at: ReplyTarget) => reply(untrack(() => props.sessionId), whole(at.ref, bubblesOf(at.ref)[0])),
      copy: (ref: string) => navigator.clipboard.writeText(props.text(ref) ?? ""),
      menu: (ref: string, anchor: HTMLElement) => {
        target = bubblesOf(ref)[0]
        requestAnimationFrame(() => void menu.open({ payload: { ref, selected: "" }, anchor }))
      },
    })
  })
  const onContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented || event.shiftKey || (event.target as Element).closest?.("a[data-link=web]")) return
    const bubble = bubbleAt(event.target as Node)
    if (!bubble) return
    target = bubble
    event.preventDefault()
    const selection = getSelection()
    const selected = selection && !selection.isCollapsed && bubbleAt(selection.anchorNode)?.dataset.ref === bubble.dataset.ref ? selection.toString().trim() : ""
    void menu.open({ payload: { ref: bubble.dataset.ref!, selected }, anchor: { x: event.clientX, y: event.clientY } })
  }
  const onDblClick = (event: MouseEvent) => {
    if ((event.target as Element).closest?.("a, button")) return
    const bubble = bubbleAt(event.target as Node)
    const selection = getSelection()
    if (!bubble?.dataset.ref || (selection && !selection.isCollapsed && selection.toString().trim())) return
    reply(props.sessionId, whole(bubble.dataset.ref, bubble))
  }
  let scroller: HTMLElement | undefined
  onSettled(() => {
    scroller = props.scroller()
    scroller?.addEventListener("contextmenu", onContextMenu)
    scroller?.addEventListener("dblclick", onDblClick)
    document.addEventListener("selectionchange", onSelection)
  })
  onCleanup(() => {
    scroller?.removeEventListener("contextmenu", onContextMenu)
    scroller?.removeEventListener("dblclick", onDblClick)
    document.removeEventListener("selectionchange", onSelection)
    cancelAnimationFrame(frame)
  })

  // The comment keeps its passage tinted while you write (a CSS highlight).
  const tint = (range: Range | undefined) => {
    const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
    const Ctor = (globalThis as unknown as { Highlight?: new (r: Range) => unknown }).Highlight
    if (!highlights || !Ctor) return
    if (range) highlights.set("tds-comment", new Ctor(range))
    else highlights.delete("tds-comment")
  }
  // Next frame: opened inside the press's own click, the box would read that click as one outside it and close again.
  const startComment = (at: Picked) => {
    tint(at.range)
    setPicked(undefined)
    requestAnimationFrame(() => setCommenting(at))
  }
  const closeComment = () => (setCommenting(undefined), tint(undefined))
  const copySelection = (text: string) =>
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      announce("Copied")
      setTimeout(() => {
        setCopied(false)
        getSelection()?.removeAllRanges()
        setPicked(undefined)
      }, 900)
    })
  const run = (action: string) => {
    const payload = menu.getPayload()
    if (!payload) return
    if (action === "reply") reply(props.sessionId, whole(payload.ref, target?.dataset.ref === payload.ref ? target : undefined))
    if (action === "quote") reply(props.sessionId, { ref: payload.ref, text: payload.selected, kind: target?.dataset.kind === "code" ? "code" : "text", partial: true })
  }
  const rect = (at: () => Picked | undefined) => ({ getBoundingClientRect: () => at()?.range.getBoundingClientRect() ?? new DOMRect() })

  return (
    <>
      <Popover open={picked() !== undefined} modal={false} onOpenChange={(open) => !open && setPicked(undefined)}>
        <PopoverContent anchor={rect(picked)} side="top" initialFocus="none" finalFocus="none" class="p-1" onPointerDown={(event: PointerEvent) => event.preventDefault()}>
          <div role="toolbar" aria-label="Selection actions" class="flex items-center gap-0.5">
            <IconButton size="icon-xs" label="Comment" onClick={() => picked() && startComment(picked()!)}>
              <Icon name="chat-circle" size="menu" />
            </IconButton>
            <IconButton size="icon-xs" label={copied() ? "Copied" : "Copy"} onClick={() => picked() && copySelection(picked()!.text)}>
              <MorphIcon name={copied() ? "check" : "copy"} size="menu" />
            </IconButton>
            <IconButton size="icon-xs" label="Reply" onClick={() => picked() && (reply(props.sessionId, whole(picked()!.ref)), getSelection()?.removeAllRanges())}>
              <Icon name="arrow-bend-up-left" size="menu" />
            </IconButton>
          </div>
        </PopoverContent>
      </Popover>
      <Popover open={commenting() !== undefined} onOpenChange={(open) => !open && closeComment()}>
        <PopoverContent anchor={rect(commenting)} side="bottom" initialFocus="textarea" class="w-xs p-0">
          <Show when={commenting()}>
            {(at) => <CommentBox author={authorOf(at().ref)} onClose={closeComment} onSend={(comment) => (reply(props.sessionId, { ref: at().ref, text: at().text, kind: "text", partial: true, comment }), closeComment(), getSelection()?.removeAllRanges())} />}
          </Show>
        </PopoverContent>
      </Popover>
      <Menu controller={menu} onAction={(value) => run(String(value))}>
        <MenuContent<{ ref: string; selected: string }> align="start">
          {(state) => (
            <For each={menuItems(state.payload?.selected ?? "")} keyed={(item) => item.value}>
              {(item) => (
                <Show
                  when={item().value === "copy"}
                  fallback={
                    <MenuItem value={item().value}>
                      <MenuItemIcon>
                        <Icon name={item().icon} size="menu" />
                      </MenuItemIcon>
                      {item().label}
                    </MenuItem>
                  }
                >
                  <DoneItem value="copy" icon="copy" label={item().label} done="Copied" failed="Couldn’t copy" run={() => navigator.clipboard.writeText(state.payload?.selected || (props.text(state.payload?.ref ?? "") ?? ""))} close={() => void menu.close()} />
                </Show>
              )}
            </For>
          )}
        </MenuContent>
      </Menu>
    </>
  )
}

/**
 * Capy's comment box: "Quote from <agent>", a formatting row, the field ("Ask <agent> about this") and send. Sending
 * leaves the comment on the composer, its quote inside it.
 */
function CommentBox(props: { author: string; onSend: (comment: string) => void; onClose: () => void }) {
  let field!: HTMLTextAreaElement
  const [text, setText] = createSignal("")
  const wrap = (before: string, after = before) => {
    const { selectionStart: a, selectionEnd: b, value } = field
    field.value = value.slice(0, a) + before + value.slice(a, b) + after + value.slice(b)
    field.setSelectionRange(a + before.length, b + before.length)
    setText(field.value)
    field.focus()
  }
  const line = (lead: string) => {
    const a = field.selectionStart
    const start = field.value.lastIndexOf("\n", a - 1) + 1
    field.value = field.value.slice(0, start) + lead + field.value.slice(start)
    field.setSelectionRange(a + lead.length, a + lead.length)
    setText(field.value)
    field.focus()
  }
  const send = () => text().trim() && props.onSend(text().trim())
  const tools: readonly [string, IconName, () => void][] = [
    ["Link", "link-simple", () => wrap("[", "](url)")],
    ["Checklist", "list-checks", () => line("- [ ] ")],
    ["Code", "code", () => wrap("`")],
  ]
  return (
    <div class="flex flex-col" onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), props.onClose())}>
      <div class="flex h-control-sm items-center justify-between border-b border-border-1 pr-1 pl-3 text-xs text-muted-foreground-1">
        <span>Quote from {props.author}</span>
        <IconButton size="icon-xs" label="Close" onClick={() => props.onClose()}>
          <MorphIcon name="x" size="chip" />
        </IconButton>
      </div>
      <div role="toolbar" aria-label="Formatting" class="flex items-center gap-0.5 px-1 pt-1">
        <For each={tools}>
          {(tool) => (
            <IconButton size="icon-xs" label={tool[0]} onMouseDown={(event: MouseEvent) => event.preventDefault()} onClick={() => tool[2]()}>
              <Icon name={tool[1]} size="chip" />
            </IconButton>
          )}
        </For>
      </div>
      <div class="px-3 py-2">
        <Textarea
          bare
          ref={(el: HTMLTextAreaElement) => ((field = el), requestAnimationFrame(() => el.focus()))}
          placeholder={"Ask " + props.author + " about this"}
          autoResize
          value={text()}
          onValueChange={(value) => setText(value)}
          submitShortcut="enter"
          onSubmit={() => send()}
        />
      </div>
      <div class="flex justify-end px-2 pb-2">
        <IconButton size="icon-xs" variant="default" label="Add comment" disabled={!text().trim()} onClick={send}>
          <MorphIcon name="arrow-up" size="chip" />
        </IconButton>
      </div>
    </div>
  )
}
