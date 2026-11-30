import { createEffect, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js"
import { Portal } from "@solidjs/web"
import { layerOpen } from "../lib/layers"
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemIcon } from "@ui-sdk/solid/menu"
import { Icon, type IconName } from "@tock/ui/icon"
import { ack, dock, enter, flash, scrollBehavior } from "@tock/ui/motion"
import { DoneItem } from "./done-item"
import { announce } from "../shell/announce"
import { tokens } from "@tock/tokens"
import { authorOf, excerpt, quoteFor, setQuote, type Quote, type QuoteKind } from "./quote"
import { MorphIcon } from "@tock/ui/morph-icon"
import { plainText } from "../state/app"
import { registerActions, type ReplyTarget } from "./reactions"
import { unfold } from "./fold"

const focusComposer = () => document.querySelector<HTMLElement>(".tds-composer-wrap .ProseMirror")?.focus()

export function reply(sessionId: string, quote: Quote) {
  setQuote(sessionId, quote)
  requestAnimationFrame(focusComposer)
}

const bubblesOf = (ref: string) => [...document.querySelectorAll<HTMLElement>(`.tds-column [data-ref="${CSS.escape(ref)}"]`)]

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
  const visible = view && box.top >= view.top + tokens.size["column-top"] && box.bottom <= view.bottom - tokens.size["column-bottom"]
  const play = () => found.forEach((el) => flash(el))
  if (visible || !scroller) return play(), true
  scroller.addEventListener("scrollend", play, { once: true })
  first.scrollIntoView({ block: "center", behavior: scrollBehavior() })
  return true
}

/**
 * A reply's quote inside the sent bubble, Telegram's: a tinted card with the accent bar down its left edge, the author in
 * the accent over one line of what was said. A code block quotes in mono, media shows its picture as a thumbnail, and a
 * quoted selection carries a quote glyph in its corner. Clicking scrolls to the original and gives its row a brief band.
 */
export function QuoteChip(props: { source: string; excerpt: string; kind?: QuoteKind; partial?: boolean; exists: boolean }) {
  const [thumb, setThumb] = createSignal<string>()
  onSettled(() => {
    if (props.kind === "media" && props.exists) requestAnimationFrame(() => setThumb(thumbOf(props.source)))
  })
  return (
    <button
      type="button"
      class="tds-reply-line"
      data-kind={props.kind ?? "text"}
      data-gone={props.exists ? undefined : ""}
      disabled={!props.exists}
      aria-label={props.exists ? `Go to quoted message from ${authorOf(props.source)}` : "Quoted message removed"}
      onClick={() => void jumpTo(props.source)}
    >
      <Icon name={props.partial ? "quotes" : "arrow-bend-up-left"} size="menu" class="tds-quote-lead" />
      <Show when={thumb()}>{(src) => <img class="tds-quote-thumb" src={src()} alt="" draggable={false} />}</Show>
      <span class="tds-quote-body">
        <b class="tds-quote-author">{props.exists ? authorOf(props.source) : "Message removed"}</b>
        <span class="tds-quote-text">{props.exists ? props.excerpt : "Original message is no longer in this channel"}</span>
      </span>
      <Show when={props.partial}>
        <Icon name="quotes" size="chip" class="tds-quote-mark" />
      </Show>
    </button>
  )
}

export function QuotePreview(props: { sessionId: string }) {
  const [shown, setShown] = createSignal<Quote>()
  let el: HTMLDivElement | undefined
  let leaving: Animation | undefined

  createEffect(
    () => quoteFor(props.sessionId),
    (quote) => {
      if (quote) {
        leaving?.cancel()
        leaving = undefined
        const fresh = !untrack(shown)
        setShown(quote)
        if (fresh) requestAnimationFrame(() => el && dock.in(el))
        return
      }
      if (!untrack(shown) || !el) return void setShown(undefined)
      leaving = dock.out(el)
      leaving.finished.then(() => setShown(undefined), () => undefined)
    },
  )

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
    <Show when={shown()}>
      {(quote) => (
        <div ref={el} class="tds-quote-preview" data-kind={quote().kind ?? "text"} data-comment={quote().comment ? "" : undefined} role="group" aria-label={quote().comment ? "Comment" : `Replying to ${authorOf(quote().ref)}`}>
          <Show
            when={quote().comment}
            fallback={
              <>
                <Icon name={quote().partial ? "quotes" : "arrow-bend-up-left"} size="menu" class="tds-quote-lead" />
                <span class="tds-quote-line">
                  <span class="tds-quote-verb">{quote().partial ? "Quoting" : "Replying to"}</span> <b class="tds-quote-author">{authorOf(quote().ref)}</b>
                  <span class="tds-quote-text">{excerpt(quote().text)}</span>
                </span>
              </>
            }
          >
            {(comment) => (
              <span class="tds-quote-line">
                <span class="tds-quote-comment" title={excerpt(quote().text)}>
                  <Icon name="chat-circle" size="chip" />
                  {comment()}
                </span>
              </span>
            )}
          </Show>
          <button
            type="button"
            class="tds-press tds-quote-close"
            aria-label="Clear reply"
            data-tip="Clear reply"
            data-tip-side="top"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => (clear(), focusComposer())}
          >
            <MorphIcon name="x" size="chip" />
          </button>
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
    return { ref, kind: "code", text: `${lang ? `${lang}: ` : ""}${code.split("\n").find((line) => line.trim()) ?? "Code"}` }
  }
  if (el.dataset.kind === "media") {
    const names = fileNames(el)
    const photos = el.querySelectorAll("img").length
    const label = names.length === 1 ? names[0]! : photos && photos === names.length ? `${photos} photos` : `${Math.max(names.length, 1)} files`
    return { ref, kind: "media", text: label }
  }
  return { ref, kind: "text", text: plainText(text(ref) ?? "") }
}
/** The first picture inside a quoted message, for the card's thumbnail. */
const thumbOf = (ref: string) => bubblesOf(ref).map((el) => el.querySelector<HTMLImageElement>("img")?.currentSrc).find(Boolean)

export function ReplyActions(props: { sessionId: string; scroller: () => HTMLElement | undefined; text: (ref: string) => string | undefined }) {
  const whole = (ref: string, el?: HTMLElement): Quote => (el ? quoteFrom(el, props.text) : { ref, kind: "text", text: plainText(props.text(ref) ?? "") })

  const [picked, setPicked] = createSignal<{ ref: string; text: string; left: number; top: number; below: boolean }>()
  let bar: HTMLDivElement | undefined
  let frame = 0

  const readSelection = () => {
    frame = 0
    const selection = getSelection()
    const text = selection?.toString().trim() ?? ""
    const from = bubbleAt(selection?.anchorNode ?? null)
    const to = bubbleAt(selection?.focusNode ?? null)
    if (!selection || selection.isCollapsed || !text || !from || from.dataset.ref !== to?.dataset.ref || from.closest(".tds-quote-chip")) return void setPicked(undefined)
    const box = selection.getRangeAt(0).getBoundingClientRect()
    const settling = from.getAnimations()
    if (settling.length) void Promise.all(settling.map((animation) => animation.finished)).then(onSelection, () => undefined)
    const was = untrack(picked)
    const header = document.querySelector(".tds-header-band")?.getBoundingClientRect().bottom ?? 0
    const below = box.top - tokens.size["reply-gap"] - tokens.size["select-bar"] < header
    // Below the selection it still never tucks under the header: a selection scrolled up behind it puts the pair just under.
    setPicked({ ref: from.dataset.ref!, text, left: box.left + box.width / 2, top: below ? Math.max(box.bottom, header) + tokens.size["reply-gap"] : box.top - tokens.size["reply-gap"], below })
    if (!was) requestAnimationFrame(() => bar && enter.menu(bar))
  }

  const onSelection = () => void (frame ||= requestAnimationFrame(readSelection))
  const onScroll = () => void (untrack(picked) && onSelection())
  const menu = createMenuController<{ ref: string; selected: string }>()
  let target: HTMLElement | undefined
  // Registered once settled; left on cleanup (never register cleanup inside onSettled: Solid 2 forbids it there).
  let leave: (() => void) | undefined
  onCleanup(() => leave?.())
  onSettled(() => {
    leave = registerActions(untrack(() => props.sessionId), {
      reply: (target: ReplyTarget) => reply(untrack(() => props.sessionId), whole(target.ref, bubblesOf(target.ref)[0])),
      copy: (ref: string) => navigator.clipboard.writeText(props.text(ref) ?? ""),
      menu: (ref: string, anchor: HTMLElement) => {
        target = bubblesOf(ref)[0]
        // Next frame: opened inside the press's own click, the menu read that click as one outside it and closed again.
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
    const at = DOMRect.fromRect({ x: event.clientX, y: event.clientY, width: 0, height: 0 })
    void menu.open({ payload: { ref: bubble.dataset.ref!, selected }, anchor: { getBoundingClientRect: () => at } as Element })
  }

  const onDblClick = (event: MouseEvent) => {
    if ((event.target as Element).closest?.("a, button, .tds-quote-chip")) return
    const bubble = bubbleAt(event.target as Node)
    if (!bubble?.dataset.ref) return
    const sel = getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return
    reply(props.sessionId, whole(bubble.dataset.ref, bubble))
  }

  const moved = new ResizeObserver(onScroll)
  let scroller: HTMLElement | undefined
  onSettled(() => {
    scroller = props.scroller()
    scroller?.addEventListener("scroll", onScroll, { passive: true })
    scroller?.addEventListener("contextmenu", onContextMenu)
    scroller?.addEventListener("dblclick", onDblClick)
    document.addEventListener("selectionchange", onSelection)
    const column = scroller?.querySelector(".tds-column")
    if (column) moved.observe(column)
  })
  onCleanup(() => {
    scroller?.removeEventListener("scroll", onScroll)
    scroller?.removeEventListener("contextmenu", onContextMenu)
    scroller?.removeEventListener("dblclick", onDblClick)
    document.removeEventListener("selectionchange", onSelection)
    moved.disconnect()
    cancelAnimationFrame(frame)
  })

  const take = (quote: Quote) => {
    reply(props.sessionId, quote)
    getSelection()?.removeAllRanges()
  }

  // Comment (Capy): the box opens under the selection, the selection stays tinted while you write (a CSS highlight),
  // and sending leaves a comment chip on the composer carrying the quote.
  const [commenting, setCommenting] = createSignal<{ ref: string; text: string; left: number; top: number }>()
  const tint = (range: Range | undefined) => {
    const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
    const Ctor = (globalThis as unknown as { Highlight?: new (r: Range) => unknown }).Highlight
    if (!highlights || !Ctor) return
    if (range) highlights.set("tds-comment", new Ctor(range))
    else highlights.delete("tds-comment")
  }
  const startComment = (at: { ref: string; text: string; left: number; top: number; below: boolean }) => {
    const selection = getSelection()
    tint(selection && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined)
    const box = selection && selection.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : undefined
    setCommenting({ ref: at.ref, text: at.text, left: Math.max(8, Math.min(innerWidth - tokens.size["comment-box"] - 8, (box?.left ?? at.left))), top: (box?.bottom ?? at.top) + tokens.size["reply-gap"] })
    setPicked(undefined)
  }
  const closeComment = () => (setCommenting(undefined), tint(undefined))
  // Copy morphs into a check and "Copied" on the bar itself, holds a beat so you see it, then the bar goes.
  const [copied, setCopied] = createSignal(false)
  const copySelection = (text: string, button: Element) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      ack.yes(button)
      announce("Copied")
      setTimeout(() => {
        setCopied(false)
        getSelection()?.removeAllRanges()
        setPicked(undefined)
      }, tokens.motion.duration["ack-settle"])
    })
  }

  const run = (action: string) => {
    const payload = menu.getPayload()
    if (!payload) return
    if (action === "reply") reply(props.sessionId, whole(payload.ref, target?.dataset.ref === payload.ref ? target : undefined))
    if (action === "quote") reply(props.sessionId, { ref: payload.ref, text: payload.selected, kind: target?.dataset.kind === "code" ? "code" : "text", partial: true })

  }

  return (
    <>
      <Show when={commenting()}>
        {(at) => <CommentBox at={at()} onClose={closeComment} onSend={(comment) => (reply(props.sessionId, { ref: at().ref, text: at().text, kind: "text", partial: true, comment }), closeComment(), getSelection()?.removeAllRanges())} />}
      </Show>
      <Show when={picked()}>
        {(at) => (
          <div
            ref={bar}
            class="tds-select-bar tds-over"
            role="toolbar"
            aria-label="Selection actions"
            data-below={at().below ? "" : undefined}
            style={{ left: `${at().left}px`, top: `${at().top}px` }}
            onPointerDown={(event) => event.preventDefault()}
          >
            <button type="button" class="tds-press tds-select-icon" aria-label="Comment" data-tip="" data-tip-side="top" onClick={() => startComment(at())}>
              <Icon name="chat-circle" size="menu" />
            </button>
            <button type="button" class="tds-press tds-select-icon" aria-label={copied() ? "Copied" : "Copy"} data-tip="" data-tip-side="top" data-ack={copied() ? "yes" : undefined} onClick={(event) => copySelection(at().text, event.currentTarget)}>
              <MorphIcon name={copied() ? "check" : "copy"} size="menu" />
            </button>
            <button type="button" class="tds-press tds-select-icon" aria-label="Reply" data-tip="" data-tip-side="top" onClick={() => take(whole(at().ref))}>
              <Icon name="dots-three" size="menu" />
            </button>
          </div>
        )}
      </Show>
      <Menu controller={menu} onAction={(value) => run(String(value))}>
        <MenuContent<{ ref: string; selected: string }> class="tds-menu tds-over" align="start" sideOffset={tokens.size["menu-offset"]}>
          {(state) => (
            <For each={menuItems(state.payload?.selected ?? "")} keyed={(item) => item.value}>
              {(item) => (
                <Show
                  when={item().value === "copy"}
                  fallback={
                    <MenuItem value={item().value} class="tds-menu-item">
                      <MenuItemIcon class="tds-menu-icon">
                        <Icon name={item().icon} size="menu" />
                      </MenuItemIcon>
                      {item().label}
                    </MenuItem>
                  }
                >
                  {/* Copy answers in the menu itself: Copy text rolls to Copied with a check, then the menu closes. */}
                  <DoneItem
                    value="copy"
                    icon="copy"
                    label={item().label}
                    done="Copied"
                    failed="Couldn’t copy"
                    run={() => navigator.clipboard.writeText(state.payload?.selected || (props.text(state.payload?.ref ?? "") ?? ""))}
                    close={() => void menu.close()}
                  />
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
 * Capy's comment box: under the selection, "Quote from <agent>", a one-row formatting bar with a preview toggle, the field
 * ("Ask <agent> about this") and send. Sending leaves the comment as a chip on the composer with its quote inside it.
 */
function CommentBox(props: { at: { ref: string; text: string; left: number; top: number }; onSend: (comment: string) => void; onClose: () => void }) {
  let field!: HTMLTextAreaElement
  const [text, setText] = createSignal("")
  const [preview, setPreview] = createSignal(false)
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
  const tools: [string, string, () => void][] = [
    ["Bold", "B", () => wrap("**")],
    ["Italic", "I", () => wrap("_")],
    ["Strikethrough", "S", () => wrap("~~")],
    ["Link", "link", () => wrap("[", "](url)")],
    ["Bulleted list", "•", () => line("- ")],
    ["Numbered list", "1.", () => line("1. ")],
    ["Checklist", "list-checks", () => line("- [ ] ")],
    ["Code", "code", () => wrap("`")],
  ]
  return (
    <Portal>
      <div class="tds-comment-box" data-material="solid" role="dialog" aria-label={`Quote from ${authorOf(props.at.ref)}`} style={{ left: props.at.left + "px", top: props.at.top + "px" }} onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), props.onClose())}>
        <div class="tds-comment-head">
          <span>Quote from {authorOf(props.at.ref)}</span>
          <button type="button" class="tds-ib" aria-label="Close" onClick={() => props.onClose()}>
            <MorphIcon name="x" size="chip" />
          </button>
        </div>
        <div class="tds-comment-tools" role="toolbar" aria-label="Formatting">
          <For each={tools}>
            {(tool) => (
              <button type="button" class="tds-press tds-comment-tool" aria-label={tool[0]} data-tip="" data-tip-side="top" onMouseDown={(event) => event.preventDefault()} onClick={() => tool[2]()}>
                {tool[1] === "link" ? <Icon name="link-simple" size="chip" /> : tool[1] === "list-checks" ? <Icon name="list-checks" size="chip" /> : tool[1] === "code" ? <Icon name="code" size="chip" /> : <b data-glyph={tool[1]}>{tool[1]}</b>}
              </button>
            )}
          </For>
          <button type="button" class="tds-press tds-comment-tool tds-comment-eye" aria-label="Preview" aria-pressed={preview() ? "true" : "false"} onClick={() => setPreview((on) => !on)}>
            <Icon name="eye" size="chip" />
          </button>
        </div>
        <Show when={!preview()} fallback={<div class="tds-comment-preview">{text() || "Nothing to preview"}</div>}>
          <textarea
            ref={(el) => ((field = el), requestAnimationFrame(() => el.focus()))}
            class="tds-comment-field"
            placeholder={`Ask ${authorOf(props.at.ref)} about this`}
            value={text()}
            onInput={(event) => setText(event.currentTarget.value)}
            onKeyDown={(event) => event.key === "Enter" && !event.shiftKey && !event.isComposing && (event.preventDefault(), send())}
          />
        </Show>
        <div class="tds-comment-foot">
          <button type="button" class="tds-press tds-comment-send" aria-label="Add comment" disabled={!text().trim()} onClick={send}>
            <MorphIcon name="arrow-up" size="chip" />
          </button>
        </div>
      </div>
    </Portal>
  )
}
