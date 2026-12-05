import type { JSX } from "@solidjs/web"
import { limits } from "~/lib/limits"
import { keysFor } from "../shell/hotkeys"
import { ComposerCommandMenu, composerSuggestionOptionId, type ComposerCommandItem, type ComposerCommandKind, type ComposerTriggerKind } from "~/components/chat/ComposerCommandMenu"
import { ComposerCommandMenuLayer } from "~/components/chat/ComposerCommandMenuLayer"
import { Button, Pressable } from "~/components/ui/button"
import { Keys } from "~/components/ui/command"
import { TooltipLabel } from "~/components/ui/tooltip"
import { behavior } from "~/lib/behavior"
const C = behavior.composer
import { ComposerBannerAttachment, ComposerBannerDock, ComposerNotice } from "~/components/chat/composer-banner"
import { ComposerStashBadge, ComposerStashMenu } from "~/components/chat/ComposerStash"
import { pendingAction, pendingApproval, pendingQuestion, type PendingAction } from "./cards/pending"
import { ApprovalDock } from "./cards/approval-dock"
import { setComposerReserve } from "./reserve"
import { loadStash, pushStash, removeStash, type PromptStashEntry } from "@tock/client/chat/promptStash"
import { rpc, visibleTimeout } from "../lib/rpc"
import { stackedThreadToast, toast } from "~/components/ui/toast"
import { getTimelinePageScrollKey } from "@tock/client/timeline/pageScrollController"
import { pasteTextToFocusComposer, shouldTypeToFocusComposer } from "@tock/client/timeline/composerFocusRedirect"
import { createEffect, createMemo, createSignal, flush, For, onCleanup, onSettled, Show, untrack } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { Menu, MenuContent, MenuItem, MenuItemLabel, MenuTrigger } from "~/components/ui/menu"
import type { Editor, JSONContent } from "@tiptap/core"
import { Icon, type IconName } from "~/components/ui/icon"
import { APPS, GROUP_NAMES, HELPERS, rememberFileSize, skillList, viewOf, type View } from "./mention"
import type { MentionKind } from "@tock/protocol"
import { idb } from "../lib/idb"
import { pressable } from "../lib/keys"
import { app, fileList, newThreadId, titleOf } from "../state/app"
import { announce } from "../shell/announce"
import { setShortcutsOpen } from "../shell/shortcuts"
import { linkHref, linkTyped, triggerAt, type Trigger } from "./mention-input"
import type { MentionAttrs } from "./editor-kit"
import { extension, isMedia, withFiles, type createAttachments, type Rejection } from "./attachments"
import { getComposerPromptLengthValidationMessage } from "@tock/client/chat/composerSubmission"
import { resolveComposerMenuActiveItemId } from "@tock/client/chat/composerMenuHighlight"
import { clipboardHtmlImageContent, imagesToAttachBesidePastedText, shouldHandleComposerAttachmentPaste } from "@tock/client/chat/composerAttachmentFiles"
import { buildComposerPromptHistoryEntries, stepComposerPromptHistory, type ComposerPromptHistoryEntry, type ComposerPromptHistoryMessage, type ComposerPromptHistoryPosition } from "@tock/client/chat/composerPromptHistory"
import { openLightbox } from "./lightbox-state"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { appHotkeys } from "../shell/hotkeys"
import { writeTextToClipboard } from "~/components/ui/copy"
import { QuotePreview } from "./reply"
import { ComposerAttachButton, ComposerAttachInput, ComposerAttachmentFileList, ComposerChipUploadStatus, ComposerAttachmentMediaRow, fileAttachments, mediaAttachments, videoAttachments } from "~/components/chat/ComposerAttachmentStrip"
import { STATUS_LABEL, statusOf } from "../lib/status"

type Kit = typeof import("./editor-kit")

const plural = new Intl.PluralRules("en")
const messageCount = (n: number) => `${n} ${plural.select(n) === "one" ? "message" : "messages"}`

type Attachments = ReturnType<typeof createAttachments>

/**
 * The composer says what went wrong in itself (Keyur: no toast for what you just did): a line docked inside its box,
 * under the field you were using, that rolls in, holds long enough to read and goes. Screen readers hear it.
 */
const [note, setNote] = createSignal<{ text: string; tone: "failed" | "mono" }>()
let noteTimer: ReturnType<typeof setTimeout> | undefined
export function noteComposer(text: string, tone: "failed" | "mono" = "failed") {
  setNote({ text, tone })
  announce(text)
  clearTimeout(noteTimer)
  noteTimer = setTimeout(() => setNote(undefined), tone === "failed" ? C.noteErrorMs : C.noteMs)
}

/** Refused files never reach the tray: the composer says why in itself. */
export function refuse(rejected: readonly Rejection[]) {
  if (rejected.length === 0) return
  const first = rejected[0]!
  noteComposer(rejected.length > 1 ? `${first.title}, and ${rejected.length - 1} more. ${first.hint}` : `${first.title}. ${first.hint}`)
}

export const attach = (attachments: Attachments, files: Iterable<File>) => refuse(attachments.add(files))

/** What you sent in a chat, oldest first, as t3code's composerPromptHistory builds it (automations skipped, quotes and
 * legacy context stripped, a run of the same prompt collapsed onto its newest message). */
const sentPrompts = (sessionId: string): ComposerPromptHistoryEntry[] => {
  const messages: ComposerPromptHistoryMessage[] = []
  for (const entry of app.threads[sessionId]?.entries ?? [])
    for (const [index, message] of (entry.model ?? []).entries()) {
      if (message.role !== "user") continue
      messages.push({
        id: `${entry.id}:${index}`,
        role: message.role,
        text: typeof message.content === "string" ? message.content : message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n"),
      })
    }
  return buildComposerPromptHistoryEntries(messages)
}

export const fillComposer = (text: string) => dispatchEvent(new CustomEvent("tock:composer-fill", { detail: text }))

/**
 * The draft's rich text, in t3code's values: marks, code, lists, quotes, links, headings, rules and task lists, and long
 * unbroken input that wraps inside the field instead of running under Send.
 */
const inputRich =
  "min-h-10.25 py-[calc((--spacing(10.25)-1lh)/2)] text-base pointer-fine:text-sm leading-relaxed text-fg caret-link whitespace-pre-wrap outline-none [&_p]:m-0 [&_p+p]:mt-1.5 [&_p.is-editor-empty:first-child]:relative [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:absolute [&_p.is-editor-empty:first-child]:before:inset-x-0 [&_p.is-editor-empty:first-child]:before:truncate [&_p.is-editor-empty:first-child]:before:text-fg-faint [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)] min-w-0 wrap-anywhere break-words [&_strong]:font-semibold [&_code]:rounded-4 [&_code]:bg-wash-strong [&_code]:px-1 [&_code]:font-mono [&_code]:text-[.9em] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ol]:m-0 [&_ol]:list-decimal [&_ol]:ps-5 [&_ul]:m-0 [&_ul]:list-disc [&_ul]:ps-5 [&_li_p]:m-0 [&_blockquote]:m-0 [&_blockquote]:ps-2.5 [&_blockquote]:text-fg-soft [&_blockquote]:shadow-[inset_2px_0_0_var(--color-wash-strong)] [&_a]:text-fg [&_a]:underline [&_a]:decoration-link [&_a]:decoration-dotted [&_a]:underline-offset-[3px] [&_:is(h1,h2,h3)]:m-0 [&_:is(h1,h2,h3)]:text-base [&_:is(h1,h2,h3)]:leading-(--text-sm--line-height) [&_:is(h1,h2,h3)]:font-semibold [&_:is(h1,h2,h3)]:tracking-(--text-base--letter-spacing) [&_hr]:my-2 [&_hr]:h-px [&_hr]:border-0 [&_hr]:bg-wash-strong [&_hr.ProseMirror-selectednode]:bg-accent [&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:ps-0 [&_li[data-checked]]:flex [&_li[data-checked]]:items-start [&_li[data-checked]]:gap-1.5 [&_li[data-checked]>label]:grid [&_li[data-checked]>label]:h-[calc(20/15*1em)] [&_li[data-checked]>label]:flex-none [&_li[data-checked]>label]:place-items-center [&_li[data-checked]>label_input]:m-0 [&_li[data-checked]>label_input]:accent-accent [&_li[data-checked]>div]:min-w-0 [&_li[data-checked]>div]:flex-1 [&_li[data-checked=true]>div]:text-fg-muted [&_li[data-checked=true]>div]:line-through"

/** The composer on screen: which chat it drafts for, whether its draft is empty, and how to put text in it. */
let mounted: { key: () => string; isEmpty: () => boolean; fill: (text: string) => void } | undefined
/** Failed sends waiting for their chat's composer to open. */
const refills = new Map<string, string>()
/** Each chat's failed sends that a draft kept out of its composer, oldest first, held by that chat's one toast. */
const failedSends = new Map<string, string[]>()

/**
 * t3code's failed send (useComposerSend): the message goes back into its chat's composer. A draft typed meanwhile keeps
 * the composer, so a toast that stays until dismissed holds the failed message instead, with Copy message.
 */
addEventListener("tock:send-failed", (event) => {
  const { sessionId, text } = (event as CustomEvent<{ sessionId: string; text: string }>).detail
  restoreFailedSend(sessionId, text)
})
function restoreFailedSend(sessionId: string, text: string) {
  const open = mounted?.key() === sessionId ? mounted : undefined
  if (open ? open.isEmpty() : !drafts.has(sessionId) && !refills.has(sessionId)) {
    if (open) open.fill(text)
    else refills.set(sessionId, text)
    return
  }
  const texts = [...(failedSends.get(sessionId) ?? []), ...(text.trim() ? [text] : [])]
  failedSends.set(sessionId, texts)
  const id = `send-failed:${sessionId}`
  const options = (description: string) =>
    stackedThreadToast({
      type: "error",
      title: "Message not sent",
      description,
      timeout: Infinity,
      data: { hideCopyButton: true },
      ...(texts.length > 0 ? { action: { label: texts.length > 1 ? "Copy messages" : "Copy message", dismiss: false, onAction: copy } } : {}),
    })
  const copy = () =>
    void writeTextToClipboard(texts.join("\n\n"), { target: "the message", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy the message." }).then(
      () => toast.update(id, options(texts.length > 1 ? "Copied. Paste them to send them again." : "Copied. Paste it to send it again.")),
      (error: unknown) => toast.update(id, options(error instanceof Error ? error.message : "Couldn’t copy the message.")),
    )
  const description = texts.length > 1 ? `${messageCount(texts.length)} weren’t sent. Your new draft was kept.` : texts.length === 1 ? "Your new draft was kept. Copy the failed message to send it again." : "Your new draft was kept."
  toast({ id, ...options(description), onDismiss: () => void failedSends.delete(sessionId) })
}

/**
 * t3code's environment-unavailable notice (useSystemComposerBanners): attached above the composer while the server is
 * unreachable. Offline shows at once; a reconnect shows only after the reconnect grace, so a quick silent one never
 * flashes it. Retry now (or Reconnect when offline) reconnects at once.
 */
function ConnectionNotice() {
  const [online, setOnline] = createSignal(navigator.onLine)
  const [graceElapsed, setGraceElapsed] = createSignal(false)
  const network = () => setOnline(navigator.onLine)
  addEventListener("online", network)
  addEventListener("offline", network)
  let seen = untrack(() => app.connection) === "open"
  let grace: (() => void) | undefined
  onCleanup(() => (grace?.(), removeEventListener("online", network), removeEventListener("offline", network)))
  createEffect(
    () => app.connection === "open",
    (open) => {
      grace?.()
      grace = undefined
      setGraceElapsed(false)
      if (open) return void (seen = true)
      grace = visibleTimeout(behavior.reconnectGraceMs, () => setGraceElapsed(true))
    },
  )
  const phase = () => {
    if (app.connection === "open" || app.connection === "unauthorized") return null
    if (!online()) return "offline" as const
    if (!seen) return null
    return graceElapsed() ? ("reconnecting" as const) : null
  }
  return (
    <Show when={phase()}>
      {(current) => (
        <ComposerBannerAttachment>
          <ComposerNotice
            variant="warning"
            icon={<Icon name="wifi-slash" />}
            title={current() === "offline" ? "Tock is offline" : "Tock is reconnecting"}
            actions={
              <Button size="xs" variant="ghost" onClick={() => rpc.reconnectNow()}>
                {current() === "offline" ? "Reconnect" : "Retry now"}
              </Button>
            }
          />
        </ComposerBannerAttachment>
      )}
    </Show>
  )
}

/** t3code's pending labels (formatPendingPrimaryActionLabel), stacked in one cell so the pill keeps the widest one's width. */
const PENDING_LABELS = ["Submitting...", "Next question", "Submit answers", "Submit answer"] as const
const pendingLabel = (action: PendingAction) => (action.isResponding ? PENDING_LABELS[0] : !action.isLastQuestion ? PENDING_LABELS[1] : action.questionIndex > 0 ? PENDING_LABELS[2] : PENDING_LABELS[3])
const keepFocus = (event: PointerEvent) => event.preventDefault()

/**
 * t3code's ComposerPrimaryActions pending branch (ComposerPrimaryActions.tsx @66526def) in place of Send: Previous
 * (outline, an icon when narrow) and the submit pill, which reads Next question or Submit and waits for the picks. A
 * typed message can always go.
 */
function PendingPrimaryActions(props: { action: PendingAction; blank: boolean }) {
  return (
    <div class="mt-2 mr-1 flex items-center justify-end gap-2 self-center justify-self-end [grid-area:send] in-data-narrow:gap-1.5">
      <Show when={props.action.questionIndex > 0}>
        <Button size="sm" variant="outline" class="in-data-narrow:hidden" disabled={props.action.isResponding} onPointerDown={keepFocus} onClick={() => props.action.onPrevious()}>
          Previous
        </Button>
        <Button size="icon-sm" variant="outline" class="hidden in-data-narrow:inline-flex" aria-label="Previous question" disabled={props.action.isResponding} onPointerDown={keepFocus} onClick={() => props.action.onPrevious()}>
          <Icon name="caret-left" class="size-3.5" />
        </Button>
      </Show>
      <Pressable
        type="submit"
        onPointerDown={keepFocus}
        disabled={props.action.isResponding || (props.blank && (props.action.isLastQuestion ? !props.action.isComplete : !props.action.canAdvance))}
        class="inline-grid h-8 shrink-0 cursor-pointer place-items-center whitespace-nowrap rounded-rounded bg-accent px-4 text-base font-medium text-accent-fg shadow-xs outline-none transition-[scale,background-color] duration-(--speed-feedback) ease-out-quint hover:bg-accent-hover active:scale-(--scale-press) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus disabled:pointer-events-none disabled:opacity-64 disabled:shadow-none sm:h-7 sm:text-sm"
      >
        {PENDING_LABELS.map((label) => (
          <span class="[grid-area:1/1] data-hidden:invisible" data-hidden={label === pendingLabel(props.action) ? undefined : ""} aria-hidden={label === pendingLabel(props.action) ? undefined : "true"}>
            {label}
          </span>
        ))}
      </Pressable>
    </div>
  )
}

interface Suggestion {
  readonly key: string
  readonly group?: string
  readonly label: string
  readonly meta: string
  readonly view?: View
  readonly icon?: IconName
  readonly run: () => void
}

const commands = [
  { key: "new", label: "new", hint: "Start a new chat", icon: "note-pencil" },
  { key: "stash", label: "stash", hint: "Stash current draft for later", icon: "bookmark-simple" },
  { key: "files", label: "files", hint: "Add photos and files", icon: "paperclip" },
  { key: "paste", label: "paste", hint: "Paste from clipboard", icon: "clipboard-text" },
  { key: "shortcuts", label: "shortcuts", hint: "Keyboard shortcuts", icon: "keyboard" },
] as const

const drafts = new Map<string, JSONContent>()
/** Each chat's live editor state, swapped in on a switch (cleared on send, since a sent draft is gone). */
const editorStates = new Map<string, Kit["EditorState"]["prototype"]>()
const typing = (e: KeyboardEvent) => e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey
const editable = (el: Element | null) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)
const URL_ONLY = /^https?:\/\/\S+$/
const STRUCTURED_HTML = /<(table|h[1-6]|ul|ol|blockquote|pre|hr)[\s>]/i
const MARKDOWN = /(^|\n)(#{1,6} |[-*+] |\d+\. |> |```|---)|~~[^~\n]+~~|\*\*[^*\n]+\*\*|(^|\s)_[^_\n]+_(\s|$)|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)/
const TABLE_ROW = /^\s*\|.*\|\s*$/
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/
/** Whether Markdown holds a GFM table: the composer has no table node, so a table stays as typed source (t3code markdown-clipboard.ts). */
const hasTable = (markdown: string) => markdown.split("\n").some((line, index, lines) => TABLE_ROW.test(line) && TABLE_RULE.test(lines[index + 1] ?? ""))
const pad = (value: number) => String(value).padStart(2, "0")

async function screenshot(): Promise<File | null> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
  try {
    const video = document.createElement("video")
    video.muted = true
    video.srcObject = stream
    await video.play()
    if (!video.videoWidth) await new Promise((done) => video.addEventListener("resize", done, { once: true }))
    const canvas = document.createElement("canvas")
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext("2d")!.drawImage(video, 0, 0)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"))
    const now = new Date()
    return blob ? new File([blob], `Screenshot ${pad(now.getHours())}.${pad(now.getMinutes())}.png`, { type: "image/png" }) : null
  } finally {
    for (const track of stream.getTracks()) track.stop()
  }
}

export function Composer(props: { draftKey: string; channel?: string; working: boolean; attachments: Attachments; onSend: (text: string) => void; onEmptySend?: () => void; dock?: JSX.Element }) {
  const navigate = useNavigate()
  const [empty, setEmpty] = createSignal(true)
  const [plusOpen, setPlusOpen] = createSignal(false)
  const [held, setHeld] = createSignal(false)
  const [trigger, setTrigger] = createSignal<Trigger | null>(null)
  /** t3code's composerMenuHighlight: which row the arrow keys are on, by id, so a list that re-filters keeps it. */
  const [highlighted, setHighlighted] = createSignal<{ id: string; searchKey: string } | null>(null)
  const activeId = () =>
    resolveComposerMenuActiveItemId({
      items: suggestions().map((item) => ({ id: item.key })),
      highlightedItemId: highlighted()?.id ?? null,
      currentSearchKey: trigger()?.query ?? null,
      highlightedSearchKey: highlighted()?.searchKey ?? null,
    })
  const active = () => {
    const at = suggestions().findIndex((item) => item.key === activeId())
    return at < 0 ? 0 : at
  }
  const highlight = (id: string) => setHighlighted({ id, searchKey: trigger()?.query ?? "" })
  let picker!: HTMLInputElement
  createHotkey(appHotkeys["composer.attach"], () => picker.click())
  let wrap!: HTMLDivElement
  /** Prompt history (t3code's composerPromptHistory): null while you are on your own draft. */
  let history: ComposerPromptHistoryPosition | null = null
  let stash = ""
  let recalled = ""
  let recalling = false
  /** The column pads to the composer's live height; a transcript pinned at its end follows in the same frame (its own observer would run a frame late). */
  const reserve = new ResizeObserver(([entry]) => {
    if (field && "sheet" in field.dataset) return
    const section = wrap.parentElement
    const scroller = section?.querySelector<HTMLElement>("[data-timeline-viewport]:not([data-kept])")
    const pinned = !!scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= behavior.columnBottomPx
    setComposerReserve(`${Math.ceil(entry!.borderBoxSize[0]!.blockSize)}px`)
    // The readers restyle in this flush, so the pinned transcript follows in the same frame.
    flush()
    if (pinned) scroller.scrollTop = scroller.scrollHeight
  })
  onSettled(() => {
    setComposerReserve(`${wrap.offsetHeight}px`)
    reserve.observe(wrap)
  })
  /**
   * t3code's type-to-focus (composerFocusRedirect.ts shouldTypeToFocusComposer, useChatShortcuts'
   * insertTextAtEnd): a printable key typed anywhere in the chat lands at the end of the composer.
   */
  const typeToFocus = (event: KeyboardEvent) => {
    if (!shouldTypeToFocusComposer(event) || !wrap.isConnected) return
    // A docked question takes 1-9 as picks (QuestionDock), so they are not typed.
    if (pendingQuestion(props.draftKey) && /^[1-9]$/.test(event.key)) return
    event.preventDefault()
    if (editor) {
      editor.chain().focus("end").insertContent(event.key).run()
      return
    }
    // Before the editor chunk lands the static shell is the composer; its text carries into the editor.
    focusField("end")
    document.execCommand("insertText", false, event.key)
  }
  addEventListener("keydown", typeToFocus, true)
  onCleanup(() => removeEventListener("keydown", typeToFocus, true))
  /**
   * t3code's usePasteToFocusComposer (usePasteToFocusComposer.ts): the resting composer blurs when you click into the
   * timeline, so a paste that follows has no editable target; its text lands at the end of the composer instead.
   */
  let forwarding = false
  const pasteToFocus = (event: ClipboardEvent) => {
    if (forwarding || !wrap.isConnected || event.clipboardData === null) return
    const text = pasteTextToFocusComposer(event)
    if (text === null) return
    event.preventDefault()
    event.stopPropagation()
    if (editor) {
      // The editor's own handlePaste reads the clipboard (links, long pastes, markdown, files), so the paste is replayed
      // at its end rather than typed in as text.
      editor.commands.focus("end")
      forwarding = true
      editor.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData: event.clipboardData, bubbles: true, cancelable: true }))
      forwarding = false
      return
    }
    // Before the editor chunk lands the static shell is the composer; its text carries into the editor.
    focusField("end")
    document.execCommand("insertText", false, text)
  }
  addEventListener("paste", pasteToFocus, true)
  onCleanup(() => removeEventListener("paste", pasteToFocus, true))
  /**
   * t3code's composer page keys (ComposerPromptEditorTiptap onKeyDown/onKeyUp/onBlur): PageUp and
   * PageDown page the timeline instead of the composer, and any other key ends the hold. The
   * transcript owns the controller, so it hears them as events rather than props.
   */
  const pageScrollAt = (event: KeyboardEvent) => (event.target instanceof Element ? event.target.closest<HTMLElement>("[data-shell], .ProseMirror") : null)
  const onPageKeyDown = (event: KeyboardEvent) => {
    const target = pageScrollAt(event)
    if (!target) return
    if (event.key === "Control" || event.key === "Meta" || event.key === "Alt" || event.key === "Shift") return void dispatchEvent(new CustomEvent("tock:composer-page-scroll", { detail: { phase: "release" } }))
    if (event.key !== "PageUp" && event.key !== "PageDown") return
    const key = getTimelinePageScrollKey({
      altKey: event.altKey,
      clientHeight: target.clientHeight,
      ctrlKey: event.ctrlKey,
      defaultPrevented: event.defaultPrevented,
      isComposing: event.isComposing,
      key: event.key,
      keyCode: event.keyCode,
      metaKey: event.metaKey,
      scrollHeight: target.scrollHeight,
      scrollTop: target.scrollTop,
      shiftKey: event.shiftKey,
    })
    if (!key) return void dispatchEvent(new CustomEvent("tock:composer-page-scroll", { detail: { phase: "release" } }))
    event.preventDefault()
    dispatchEvent(new CustomEvent("tock:composer-page-scroll", { detail: { phase: "down", key } }))
  }
  const onPageKeyUp = (event: KeyboardEvent) => {
    if (!pageScrollAt(event)) return
    dispatchEvent(new CustomEvent("tock:composer-page-scroll", { detail: { phase: "up", key: event.key } }))
  }
  const onPageRelease = () => dispatchEvent(new CustomEvent("tock:composer-page-scroll", { detail: { phase: "release" } }))
  addEventListener("keydown", onPageKeyDown, true)
  addEventListener("keyup", onPageKeyUp, true)
  addEventListener("blur", onPageRelease, true)
  onCleanup(() => {
    removeEventListener("keydown", onPageKeyDown, true)
    removeEventListener("keyup", onPageKeyUp, true)
    removeEventListener("blur", onPageRelease, true)
  })
  onCleanup(() => reserve.disconnect())
  createEffect(empty, (isEmpty) => queueMicrotask(() => dispatchEvent(new CustomEvent("tock:composer-empty", { detail: isEmpty }))))
  const fill = (event: Event) => untrack(() => editor?.chain().setContent((event as CustomEvent<string>).detail, { emitUpdate: true }).focus("end").run())
  addEventListener("tock:composer-fill", fill)
  onCleanup(() => removeEventListener("tock:composer-fill", fill))
  const self = { key: () => key, isEmpty: () => editor?.isEmpty ?? true, fill: (text: string) => void editor?.chain().setContent(text, { emitUpdate: true }).focus("end").run() }
  mounted = self
  onCleanup(() => mounted === self && (mounted = undefined))

  let formEl!: HTMLFormElement
  let editorEl: HTMLDivElement | undefined
  const blank = () => empty() && props.attachments.items().length === 0
  const pending = () => props.attachments.items().filter((item) => item.status === "preparing" || item.status === "uploading")
  const failed = () => props.attachments.items().filter((item) => item.status === "failed")
  /** t3code's composerSubmission: the prompt against the server's limit. */
  const [tooLong, setTooLong] = createSignal<string | null>(null)
  /** The draft's length, for the counter that shows as it nears the limit. */
  const [chars, setChars] = createSignal(0)
  /** t3code's composer placeholder: what a send does while an approval or a question waits, else the chat it goes to. */
  const placeholder = () => {
    if (app.threads[props.draftKey]?.fresh === true) {
      if (pendingApproval(props.draftKey)) return "Send a message to decline and redirect the agent"
      const ask = pendingQuestion(props.draftKey)
      if (ask) {
        const active = ask.questions[pendingAction(props.draftKey)?.questionIndex ?? 0]
        if (active?.allowCustomAnswer === false) return "Choose an option above"
        if (active?.options.length === 0) return "Type your answer"
        return "Type your own answer, or leave this blank to use the selected option"
      }
    }
    return props.channel ? `Message #${props.channel}` : "Message toast"
  }
  const [height, setHeight] = createSignal<number>(C.height)
  /** The strip wraps (t3code's media row does), so its height is measured rather than the old fixed tray constant. */
  const [trayHeight, setTrayHeight] = createSignal(0)
  const stripObserver = new ResizeObserver(([entry]) => setTrayHeight(Math.ceil(entry!.borderBoxSize[0]!.blockSize)))
  let stripEl: HTMLDivElement | undefined
  onCleanup(() => stripObserver.disconnect())
  let editor: Editor | undefined
  let kit: Kit | undefined
  let shell: HTMLDivElement | undefined
  let loading: Promise<void> | undefined
  let queued: "line" | "send" | null = null
  let field!: HTMLDivElement
  const [sheet, setSheet] = createSignal(false)
  const reach = () => Math.max(C.height, Math.floor(field.getBoundingClientRect().bottom - (wrap.parentElement?.getBoundingClientRect().top ?? 0) - C.header - C.sheetTop))
  const syncSheetReach = () => {
    if (field && "sheet" in field.dataset) field.style.setProperty("--sheet-to", reach() + "px")
  }
  const sheetObserver = new ResizeObserver(syncSheetReach)
  onSettled(() => {
    if (wrap.parentElement) sheetObserver.observe(wrap.parentElement)
  })
  window.addEventListener("resize", syncSheetReach)
  window.visualViewport?.addEventListener("resize", syncSheetReach)
  onCleanup(() => {
    sheetObserver.disconnect()
    window.removeEventListener("resize", syncSheetReach)
    window.visualViewport?.removeEventListener("resize", syncSheetReach)
  })
  let veil: HTMLDivElement | undefined
  const mountField = (el: HTMLDivElement) => (field = el)
  /** The sheet takes the column's height above the field at once: Tock's own, so it has no t3code motion to borrow. */
  const expand = (open: boolean) => {
    setSheet(open)
    if (open) {
      field.dataset.sheet = ""
      field.style.setProperty("--sheet-to", reach() + "px")
      focusField()
      return
    }
    delete field.dataset.sheet
    field.style.removeProperty("--sheet-to")
  }
  const unbind: (() => void)[] = []
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let key = ""
  let teardown = () => {}
  const [inlineFileIds, setInlineFileIds] = createSignal<ReadonlySet<string>>(new Set())
  const showAttachmentStrip = createMemo(() => {
    const items = props.attachments.items()
    return (
      mediaAttachments(items).length > 0 ||
      videoAttachments(items).length > 0 ||
      fileAttachments(items).some((f) => !inlineFileIds().has(pendingRefId(f.key)) && (!f.fileId || !inlineFileIds().has(f.fileId)))
    )
  })
  createEffect(showAttachmentStrip, (visible) => {
    if (visible && stripEl) stripObserver.observe(stripEl)
    else {
      stripObserver.disconnect()
      stripEl = undefined
      setTrayHeight(0)
    }
  })
  const insertedAttachments = new Set<string>()
  const resolvedAttachments = new Set<string>()
  const pendingRefId = (key: string) => `pending:${key}`
  const scanInlineFiles = () => {
    const ids = new Set<string>()
    editor?.state.doc.descendants((node) => {
      if (node.type.name === "mention" && node.attrs.kind === "file" && typeof node.attrs.value === "string") {
        const id = node.attrs.value.split("/", 1)[0]
        if (id) ids.add(id)
      }
    })
    setInlineFileIds(ids)
    return ids
  }
  const removeInlineFileChip = (fileId: string | null | undefined, pendingKey?: string) => {
    if (!editor) return
    const prefixes = [fileId ? `${fileId}/` : null, pendingKey ? `${pendingRefId(pendingKey)}/` : null].filter((p): p is string => p !== null)
    if (prefixes.length === 0) return
    const { state } = editor
    let tr = state.tr
    const ranges: Array<[number, number]> = []
    state.doc.descendants((node, pos) => {
      if (node.type.name === "mention" && node.attrs.kind === "file" && typeof node.attrs.value === "string" && prefixes.some((prefix) => node.attrs.value.startsWith(prefix))) {
        ranges.push([pos, pos + node.nodeSize])
      }
    })
    for (let i = ranges.length - 1; i >= 0; i -= 1) {
      const [from, to] = ranges[i]!
      tr = tr.delete(from, to)
    }
    if (tr.docChanged) {
      editor.view.dispatch(tr)
      scanInlineFiles()
    }
  }
  const insertInlineAttachment = (refId: string, name: string, size?: number, preview?: string | null) => {
    if (!editor) return false
    if (size) rememberFileSize(refId, size, preview)
    const value = `${refId}/${name}`
    editor
      .chain()
      .focus()
      .insertContent([
        { type: "mention", attrs: { kind: "file", value, label: name } },
        { type: "text", text: " " },
      ])
      .run()
    scanInlineFiles()
    return true
  }
  const resolveInlineAttachment = (key: string, fileId: string, name: string, size?: number, preview?: string | null) => {
    if (!editor) return
    if (size) rememberFileSize(fileId, size, preview)
    const oldPrefix = `${pendingRefId(key)}/`
    const nextValue = `${fileId}/${name}`
    const { state } = editor
    let tr = state.tr
    state.doc.descendants((node, pos) => {
      if (node.type.name === "mention" && node.attrs.kind === "file" && typeof node.attrs.value === "string" && node.attrs.value.startsWith(oldPrefix)) {
        tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, value: nextValue })
      }
    })
    if (tr.docChanged) {
      editor.view.dispatch(tr)
      scanInlineFiles()
    }
  }
  createEffect(
    () =>
      props.attachments
        .items()
        .map((item) => ({ key: item.key, fileId: item.fileId, name: item.name, mime: item.mime, size: item.size, preview: item.preview, status: item.status })),
    (items) => {
      for (const item of items) {
        if (item.status === "failed") continue
        if (!editor) {
          boot()
          return
        }
        if (!insertedAttachments.has(item.key)) {
          insertedAttachments.add(item.key)
          // t3code (useComposerAttachmentIntake): a photo or video gets an inline chip only when the prompt already holds
          // text; on its own it is just the thumbnail.
          if (isMedia(item.name, item.mime) && editor.isEmpty) continue
          const refId = item.fileId ?? pendingRefId(item.key)
          if (item.fileId) resolvedAttachments.add(item.key)
          insertInlineAttachment(refId, item.name, item.size, item.preview)
        } else if (item.fileId && !resolvedAttachments.has(item.key)) {
          resolvedAttachments.add(item.key)
          resolveInlineAttachment(item.key, item.fileId, item.name, item.size, item.preview)
        }
      }
    },
  )

  const add = (files: Iterable<File>) => attach(props.attachments, files)
  /** t3code's addComposerAttachments answers whether the draft took anything; a refused file leaves the editor focused. */
  const addComposerAttachments = (files: File[]) => {
    const rejected = props.attachments.add(files)
    refuse(rejected)
    return Promise.resolve(rejected.length < files.length)
  }

  const save = (forKey: string) => {
    clearTimeout(saveTimer)
    if (!editor || !forKey) return
    // The whole editor state stays per chat (undo included): coming back swaps it in instead of rebuilding a document.
    editorStates.set(forKey, editor.state)
    if (editor.isEmpty) {
      drafts.delete(forKey)
      void idb.del("drafts", forKey)
    } else {
      const json = editor.getJSON()
      drafts.set(forKey, json)
      void idb.put("drafts", forKey, json)
    }
  }

  const sync = () => {
    if (!editor) return
    setEmpty(editor.isEmpty)
    const value = editor.getText()
    setChars(value.length)
    setTooLong(getComposerPromptLengthValidationMessage(value, limits["prompt-chars"]))
  }
  // Tiptap's placeholder decoration redraws only on a transaction: an empty one (kept out of undo) shows the new text.
  createEffect(placeholder, (text) => {
    if (!editor) return
    editor.view.dom.setAttribute("aria-label", text)
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false))
  })

  const load = (content: JSONContent | undefined) => {
    if (!editor) return
    const doc = content ? editor.schema.nodeFromJSON(content) : editor.schema.topNodeType.createAndFill()!
    editor.view.updateState(kit!.EditorState.create({ doc, plugins: editor.state.plugins }))
    setTrigger(null)
    sync()
  }

  const restore = (forKey: string) => {
    const kept = editorStates.get(forKey)
    if (kept && editor && !refills.has(forKey)) {
      editor.view.updateState(kept)
      setTrigger(null)
      sync()
      return
    }
    const cached = drafts.get(forKey)
    load(cached)
    const refill = refills.get(forKey)
    if (refill !== undefined && editor) {
      refills.delete(forKey)
      if (editor.isEmpty) editor.chain().setContent(refill, { emitUpdate: true }).focus("end").run()
      return
    }
    if (!cached)
      void idb.get<JSONContent>("drafts", forKey).then((stored) => {
        if (stored && key === forKey && editor?.isEmpty) {
          drafts.set(forKey, stored)
          load(stored)
        }
      })
  }

  const text = () => (editor?.isEmpty ? "" : (editor?.getMarkdown().replace(/&nbsp;|\u00a0/g, " ").trim() ?? ""))

  /** T3Code's held send: a send while files upload or read waits for them, then goes on its own; editing or Esc cancels it. */
  const submit = () => {
    if (!editor) return
    if ((!text() && props.attachments.items().length === 0) || tooLong()) {
      // An empty send while a question is docked answers it with the picks made (t3code's Submit).
      if (!text() && props.attachments.items().length === 0) props.onEmptySend?.()
      return
    }
    // t3code (attachmentUploadBlockReason): a failed upload never blocks a send; the send retries it and waits.
    const broken = untrack(failed)
    for (const item of broken) props.attachments.retry(item.key)
    if (broken.length > 0) flush()
    const waiting = untrack(pending)
    if (waiting.length > 0) {
      setHeld(true)
      return
    }
    setHeld(false)
    // The signal settles on the next flush, so the send reads the scan itself.
    const inline = scanInlineFiles()
    // Photos and videos always travel as attachments, so the bubble draws them as thumbnails (t3code) even when the text
    // also carries their chip; other files go as attachments only when no chip names them.
    const unreferenced = props.attachments.files().filter((file) => !inline.has(file.id) || isMedia(file.name))
    props.onSend(withFiles(text(), unreferenced))
    insertedAttachments.clear()
    resolvedAttachments.clear()
    props.attachments.clear()
    load(undefined)
    save(key)
    if (untrack(sheet)) expand(false)
    editor.view.focus()
  }

  createEffect(
    () => held() && pending().length === 0,
    (ready) => {
      if (!ready) return
      // A retried upload that failed again releases the held send instead of retrying in a loop; the next send retries it.
      if (untrack(failed).length > 0) setHeld(false)
      else untrack(submit)
    },
  )

  untrack(skillList)
  const suggestions = createMemo<Suggestion[]>(() => {
    const current = trigger()
    if (!current) return []
    const query = current.query.toLowerCase()
    const hit = (label: string) => label.toLowerCase().includes(query)
    const item = (kind: MentionKind, value: string, meta: string): Suggestion => {
      const view = viewOf(kind, value)
      return { key: `${kind}:${value}`, group: GROUP_NAMES[kind], label: kind === "skill" ? `/${view.label}` : view.label, meta, view, run: () => insertMention({ kind, value, label: view.label }) }
    }
    const limit = limits["mention-results"]
    if (current.char === "/") {
      const skills = skillList().filter((skill) => hit(skill.name)).slice(0, limit).map((skill) => item("skill", skill.name, "skill"))
      const runs = current.lineStart
        ? commands.filter((command) => command.label.startsWith(query)).map((command): Suggestion => ({ key: command.key, group: "Commands", label: `/${command.label}`, meta: command.hint, icon: command.icon, run: () => runCommand(command.key) }))
        : []
      return [...skills, ...runs]
    }
    if (current.char === "#") {
      return app.sessions
        .filter((session) => session.id !== props.draftKey && !session.meta.archived && hit(titleOf(session)))
        .slice(0, limit)
        .map((session) => item("channel", session.id, statusOf(session) === "idle" ? messageCount(session.messageCount) : STATUS_LABEL[statusOf(session)]))
    }
    const files = fileList()
      .filter((file) => hit(file.name))
      .sort((a, b) => Number(b.sessionId === props.draftKey) - Number(a.sessionId === props.draftKey))
      .map((file) => [file.id, file.name] as const)
    return [
      ...Object.keys(HELPERS).filter(hit).map((key) => item("helper", key, "helper")),
      ...[...files].filter(([, name]) => hit(name)).slice(0, limit).map(([id, name]) => item("file", `${id}/${name}`, extension(name).toLowerCase())),
      ...Object.entries(APPS).filter(([key, entry]) => hit(entry.label) || hit(key)).map(([key]) => item("app", key, "app")),
    ]
  })

  /** Tock's suggestions in t3code's row kinds: a file is a path, a channel a thread, a command or skill a slash command. */
  const triggerKind = (): ComposerTriggerKind => (trigger()?.char === "/" ? "slash-command" : trigger()?.char === "#" ? "thread" : "path")
  const itemKind = (): ComposerCommandKind => (trigger()?.char === "/" ? "slash-command" : trigger()?.char === "#" ? "thread" : "path")
  const commandItems = createMemo<ComposerCommandItem[]>(() =>
    suggestions().map((item) => {
      const kind = itemKind()
      return {
        id: item.key,
        kind,
        label: item.label,
        description: item.meta,
        group: item.group,
        path: kind === "path" ? item.label : undefined,
        view: item.view,
        run: item.run,
      }
    }),
  )

  const clearTrigger = () => {
    const current = trigger()
    if (!editor || !current) return
    editor.view.dispatch(editor.state.tr.delete(current.from, current.to))
    setTrigger(null)
  }

  /** Inserted chips don't animate: the node lands with a space after it and the caret past the space. */
  const insertMention = (attrs: MentionAttrs) => {
    const current = trigger()
    if (!editor || !current) return
    editor.chain().focus().insertContentAt({ from: current.from, to: current.to }, [{ type: "mention", attrs }, { type: "text", text: " " }]).run()
    setTrigger(null)
  }

  const [stashed, setStashed] = createSignal<readonly PromptStashEntry[]>(loadStash())
  const [stashOpen, setStashOpen] = createSignal(false)

  const stashDraft = () => {
    const body = text()
    if (!body) {
      if (stashed().length > 0) setStashOpen((open) => !open)
      else noteComposer("Type a prompt first to stash it", "mono")
      return
    }
    const res = pushStash(body)
    if (!res.ok) return noteComposer("Could not save stash", "failed")
    setStashed(res.entries)
    load(undefined)
    save(key)
    editor?.view.focus()
  }

  const restoreStash = (entry: PromptStashEntry) => {
    const current = text()
    if (current) {
      const pushed = pushStash(current)
      setStashed(pushed.entries)
    }
    const res = removeStash(entry.id)
    setStashed(res.entries)
    setStashOpen(false)
    fillComposer(entry.prompt)
  }

  const deleteStash = (entry: PromptStashEntry) => {
    const res = removeStash(entry.id)
    setStashed(res.entries)
  }

  const onStashHotkey = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "s") return
    event.preventDefault()
    if (!blank()) stashDraft()
    else if (stashed().length > 0) setStashOpen((open) => !open)
  }
  window.addEventListener("keydown", onStashHotkey)
  onCleanup(() => window.removeEventListener("keydown", onStashHotkey))

  function runCommand(command: string) {
    clearTrigger()
    if (command === "new") navigate(`/t/${newThreadId()}`)
    if (command === "stash") stashDraft()
    if (command === "files") picker.click()
    if (command === "paste") void plus("clipboard")
    if (command === "shortcuts") setShortcutsOpen(true)
  }

  const watchTrigger = () => {
    if (!editor) return
    const next = triggerAt(editor.view)
    if (!next) setHighlighted(null)
    setTrigger(next)
  }

  const longPaste = (value: string) => {
    const lines = value.split("\n").length
    if (lines <= limits["paste-lines"] && value.length <= limits["paste-chars"]) return false
    add([new File([value], "Pasted text.txt", { type: "text/plain" })])
    noteComposer(`${lines} pasted lines became a file, so your message stays readable`, "mono")
    return true
  }

  /** Pasted text goes in as typed source; Markdown with blocks the composer can show is parsed, and a table stays as GFM lines (t3code markdown-clipboard.ts). */
  const pasteSource = (value: string) => {
    if (!editor) return false
    const { schema } = editor.state
    const blocks = value.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((block) =>
      schema.nodes.paragraph!.create(null, block.split("\n").flatMap((line, index) => [...(index > 0 ? [schema.nodes.hardBreak!.create()] : []), ...(line ? [schema.text(line)] : [])])),
    )
    editor.view.dispatch(editor.state.tr.replaceSelection(new kit!.Slice(kit!.Fragment.from(blocks), 1, 1)).scrollIntoView())
    return true
  }

  const pasteMarkdown = (value: string) => {
    if (!editor || !value) return false
    if (hasTable(value) || !MARKDOWN.test(value)) return pasteSource(value)
    try {
      return editor.commands.insertContent(value, { contentType: "markdown" }) || pasteSource(value)
    } catch {
      return pasteSource(value)
    }
  }

  const pasteLink = (value: string) => {
    const url = value.trim()
    if (!editor || !URL_ONLY.test(url)) return false
    const href = linkHref(url)
    if (!href) return false
    editor.chain().focus().insertContent([{ type: "mention", attrs: { kind: "link", value: href, label: "" } }, { type: "text", text: " " }]).run()
    return true
  }

  /** Focus the editor, or the static shell while the editor chunk is still on its way. */
  const focusField = (at: "end" | null = "end") => {
    if (editor) return void editor.commands.focus(at)
    if (!shell) return
    shell.focus()
    if (at === "end") getSelection()?.selectAllChildren(shell), getSelection()?.collapseToEnd()
  }

  /** The editor chunk (TipTap, ProseMirror) loads right after first paint, or as soon as the shell is focused. */
  const boot = () => {
    if (loading) return
    loading = (async () => {
      const loaded = await import("./editor-kit")
      if (!editorEl || editor) return
      kit = loaded
      createEditor(loaded, editorEl)
    })().catch(() => {
      loading = undefined
    })
  }

  /** The shell hands over without a visible swap: its text, focus and caret move into the editor, and a key pressed meanwhile replays. */
  const createEditor = (kit: Kit, element: HTMLDivElement) => {
    const { Editor, StarterKit, Markdown, Placeholder, Mention, MentionSource, CodeHighlight, CodeExit, RichTextExtensions, backspaceMention, linkSelection, exitCodeBlockOnClosingFence, convertCodeFenceOnEnter, splitOrLiftListItem } = kit
    const typed = shell?.textContent ?? ""
    const focused = !!shell && document.activeElement === shell
    let caret = typed.length
    const selection = getSelection()
    if (focused && shell && selection?.focusNode && shell.contains(selection.focusNode)) {
      const range = document.createRange()
      range.selectNodeContents(shell)
      range.setEnd(selection.focusNode, selection.focusOffset)
      caret = range.toString().length
    }
    const replay = queued
    queued = null
    editor = new Editor({
      element,
      extensions: [
        StarterKit.configure({ codeBlock: false, heading: false, horizontalRule: false, blockquote: false, bulletList: false, orderedList: false, listItem: false, underline: false, dropcursor: false, gapcursor: false, trailingNode: false, link: { openOnClick: false, autolink: false, linkOnPaste: false } }),
        ...RichTextExtensions,
        Markdown,
        Mention,
        MentionSource,
        CodeHighlight,
        CodeExit,
        Placeholder.configure({ placeholder: () => untrack(placeholder) }),
      ],
      editorProps: {
        handlePaste: (_view, event) => {
          const files = [...(event.clipboardData?.files ?? [])]
          const value = event.clipboardData?.getData("text/plain") ?? ""
          const html = event.clipboardData?.getData("text/html") ?? ""
          // t3code's paste rules (composerAttachmentFiles.ts: shouldHandleComposerAttachmentPaste): the files win when
          // there is no text, or the text is only their names, or the HTML is a bare image; a message whose text sits
          // beside its image keeps both, so the images attach while the text pastes.
          const htmlContent = clipboardHtmlImageContent(html)
          if (files.length > 0) {
            if (shouldHandleComposerAttachmentPaste({ files, plainText: value, htmlIsOnlyImage: htmlContent === "only-image" })) {
              add(files)
              return true
            }
            const beside = imagesToAttachBesidePastedText({ files, plainText: value, htmlHasImageAndText: htmlContent === "image-and-text" })
            if (beside.length > 0) add(beside)
          }
          if (longPaste(value) || pasteLink(value)) return true
          if (!html) return pasteMarkdown(value)
          if (!STRUCTURED_HTML.test(html)) return false
          // The clipboard port is big and paste is a user-time action: it loads with the markdown chunk, not first paint.
          void import("@tock/client/timeline/markdown-clipboard").then(
            (module) => pasteMarkdown(module.serializeRenderedMarkdownFragment(new DOMParser().parseFromString(html, "text/html").body)),
            () => pasteMarkdown(value),
          )
          return true
        },
        attributes: { class: inputRich, role: "textbox", "aria-multiline": "true", "aria-label": untrack(placeholder), enterkeyhint: "send" },
        handleKeyDown: (view, event) => {
          // t3code's prompt history: Up in an empty composer (or while stepping through history) brings back what you
          // sent in this chat, newest first; Down steps forward and past the newest back to the draft you had.
          if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && !untrack(trigger)) {
            const current = editor?.getMarkdown() ?? ""
            // t3code's stepComposerPromptHistory: backward from an empty composer takes the newest entry you sent here;
            // forward past the newest empties the composer; an edited recall is a fresh draft, so it steps nowhere.
            const step = stepComposerPromptHistory({ direction: event.key === "ArrowUp" ? "backward" : "forward", entries: untrack(() => sentPrompts(props.draftKey)), position: history, currentPrompt: current })
            if (step) {
              event.preventDefault()
              if (!history) stash = current
              history = step.position
              const text = step.prompt
              // The update this fires runs inside run(), so the text it should recognise is set first.
              recalling = true
              editor?.chain().setContent(text, { emitUpdate: true }).focus("end").run()
              recalling = false
              recalled = text
              return true
            }
            // Back past the draft you had starts over with it, as t3code's forward step does at the top.
            if (step === null && history && event.key === "ArrowDown" && current === "") {
              event.preventDefault()
              const text = stash
              history = null
              stash = ""
              recalling = true
              editor?.chain().setContent(text, { emitUpdate: true }).focus("end").run()
              recalling = false
              recalled = text
              return true
            }
          }
          const list = untrack(suggestions)
          if (untrack(trigger) && list.length > 0) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault()
              highlight(list[(active() + (event.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]!.key)
              return true
            }
            if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
              event.preventDefault()
              list[untrack(active)]?.run()
              return true
            }
          }
          if (event.key === "Escape") {
            if (untrack(trigger)) return setTrigger(null), true
            if (untrack(held)) return setHeld(false), true
            if (untrack(sheet)) return expand(false), true
            return false
          }
          if (event.key === "Backspace" && backspaceMention(view)) return true
          if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k" && editor && !view.state.selection.empty) {
            event.preventDefault()
            event.stopPropagation()
            return linkSelection(editor)
          }
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) return event.preventDefault(), submit(), true
          if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || !editor) return false
          if (editor.isActive("codeBlock")) return !event.shiftKey && exitCodeBlockOnClosingFence(view.state, view.dispatch)
          if (convertCodeFenceOnEnter(view.state, view.dispatch)) return event.preventDefault(), true
          if (event.shiftKey && editor.isActive("blockquote") && view.state.selection.$from.parent.content.size === 0) return editor.commands.lift("blockquote")
          if (event.shiftKey) return splitOrLiftListItem(editor) || editor.commands.splitBlock()
          event.preventDefault()
          submit()
          return true
        },
      },
      onSelectionUpdate: watchTrigger,
      onUpdate: ({ editor: next, transaction }) => {
        // Typing leaves history; the update our own recall made (it can land a tick later) does not.
        if (history && !recalling && next.getMarkdown() !== recalled) history = null
        if (transaction.docChanged && linkTyped(next.view)) return
        if (untrack(held)) setHeld(false)
        if (transaction.docChanged) scanInlineFiles()
        sync()
        watchTrigger()
        clearTimeout(saveTimer)
        const forKey = key
        saveTimer = setTimeout(() => save(forKey), C.draftSaveMs)
      },
      onBlur: () => setTrigger(null),
    })
    if (shell) observer?.unobserve(shell)
    shell?.remove()
    shell = undefined
    observer?.observe(editor.view.dom)
    if (typed) {
      editor.view.dispatch(editor.state.tr.insertText(typed, 1))
      sync()
    } else restore(key)
    scanInlineFiles()
    for (const item of untrack(() => props.attachments.items())) {
      if (item.status === "failed" || insertedAttachments.has(item.key)) continue
      insertedAttachments.add(item.key)
      if (isMedia(item.name, item.mime) && editor.isEmpty) continue
      const refId = item.fileId ?? pendingRefId(item.key)
      if (item.fileId) resolvedAttachments.add(item.key)
      insertInlineAttachment(refId, item.name, item.size, item.preview)
    }
    if (focused) editor.commands.focus(1 + caret)
    if (replay === "line") editor.commands.splitBlock()
    if (replay === "send") submit()
  }

  let observer: ResizeObserver | undefined
  const mount = (element: HTMLDivElement) => {
    editorEl = element
    observer = new ResizeObserver(() => {
      const cap = Math.min(C.max, Math.floor((window.visualViewport?.height ?? window.innerHeight) * 0.4))
      setHeight(Math.min((element.firstElementChild as HTMLElement | null)?.offsetHeight ?? element.scrollHeight, Math.max(C.height, cap)))
    })
    observer.observe(element.firstElementChild ?? element)
    requestAnimationFrame(() => setTimeout(boot))
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !typing(event) || editable(document.activeElement) || (event.key === " " && pressable(document.activeElement))) return
      // "?" opens the shortcuts sheet, and an open dialog or menu owns the keyboard: typing-to-focus must not pull focus out of it.
      if (event.key === "?" || document.activeElement?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
      focusField()
    }
    const outside = (event: PointerEvent) => {
      if (untrack(sheet) && event.target instanceof Element && event.target.closest("[data-timeline-viewport]")) expand(false)
    }
    document.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", outside)
    teardown = () => {
      observer?.disconnect()
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", outside)
    }
  }

  async function plus(action: string) {
    if (action === "files") return picker.click()
    if (action === "screenshot") {
      try {
        const shot = await screenshot()
        if (shot) add([shot])
      } catch (error) {
        if ((error as DOMException).name !== "NotAllowedError") {
          noteComposer("Couldn’t take a screenshot: your browser didn’t share the screen")
        }
      }
      return editor?.commands.focus("end")
    }
    try {
      const items = await navigator.clipboard.read()
      const files: File[] = []
      for (const item of items) {
        const type = item.types.find((entry) => entry !== "text/plain" && entry !== "text/html")
        if (type) files.push(new File([await item.getType(type)], `pasted.${type.split("/")[1] ?? "bin"}`, { type }))
        else if (item.types.includes("text/plain")) {
          const value = await (await item.getType("text/plain")).text()
          if (!longPaste(value) && !pasteLink(value)) editor?.commands.insertContent(value)
        }
      }
      add(files)
    } catch {
      editor?.commands.insertContent(await navigator.clipboard.readText().catch(() => ""))
    }
    editor?.commands.focus("end")
  }

  onCleanup(() => {
    save(key)
    teardown()
    for (const off of unbind) off()
    editor?.destroy()
    editor = undefined
    editorEl = undefined
  })

  createEffect(
    () => props.draftKey,
    (next) => {
      if (key) save(key)
      if (key && key !== next) props.attachments.clear()
      setHeld(false)
      key = next
      restore(next)
      if (matchMedia("(pointer: fine)").matches) focusField()
    },
  )

  // The editor owns the @ / # / slash menu as its popup: it says whether the menu is open and which option is active.
  createEffect(
    () => (trigger() && commandItems().length > 0 ? (activeId() ?? "") : null),
    (active) => {
      const dom = editor?.view.dom
      if (!dom) return
      dom.setAttribute("aria-haspopup", "listbox")
      dom.setAttribute("aria-expanded", active === null ? "false" : "true")
      if (active === null) dom.removeAttribute("aria-controls")
      else dom.setAttribute("aria-controls", "composer-suggestions")
      if (active) dom.setAttribute("aria-activedescendant", composerSuggestionOptionId("composer-suggestions", active))
      else dom.removeAttribute("aria-activedescendant")
    },
  )

  return (
    <div ref={wrap} data-composer-wrap="" class="group/composer pointer-events-none absolute inset-x-0 bottom-0 z-4 mx-auto *:pointer-events-auto w-[calc(100%-2.5rem)] px-0 in-data-narrow:px-3 max-w-(--chat-content-max-width) pb-[calc(--spacing(3.5)+env(safe-area-inset-bottom,0px))] [--chat-composer-drawer-inset:1.25rem] [--chat-composer-glass-surface:var(--color-composer)] [--chat-composer-outline:var(--composer-outline)] [--chat-composer-highlight:var(--composer-highlight)] [&_:focus:not(:focus-visible)]:outline-none">
      <div ref={veil} class="bg-overlay pointer-events-none invisible fixed inset-0 -z-1 opacity-0 [contain:strict] group-has-data-sheet/composer:visible group-has-data-sheet/composer:opacity-100" aria-hidden="true" />
      <Show when={trigger() && commandItems().length > 0}>
        <ComposerCommandMenuLayer anchor={formEl}>
          <ComposerCommandMenu
            listId="composer-suggestions"
            items={commandItems()}
            triggerKind={triggerKind()}
            label={trigger()?.char === "@" ? "Mention a helper, file or app" : trigger()?.char === "#" ? "Mention a channel" : "Skills and commands"}
            activeItemId={activeId()}
            onHighlightedItemChange={(id) => id !== null && highlight(id)}
            onSelect={(item) => (setTrigger(null), item.run())}
          />
        </ComposerCommandMenuLayer>
      </Show>
      <Show when={held() && pending().length > 0}>
        <ComposerBannerAttachment>
          <ComposerNotice
            icon={<Icon name="paperclip" class="size-3.5" />}
            title={`Waiting for ${pending().length === 1 ? "attachment" : `${pending().length} attachments`} to finish uploading…`}
            actions={
              <Button type="button" variant="ghost-muted" size="xs" onClick={() => setHeld(false)}>
                Cancel
              </Button>
            }
          />
        </ComposerBannerAttachment>
      </Show>
      <Show when={tooLong()}>
        {(message) => (
          <p class="mb-2 text-xs text-danger transition-opacity duration-(--speed-feedback) ease-out-quint starting:opacity-0" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <Show when={!tooLong() && chars() > limits["prompt-chars"] * 0.9}>
        <p class="mb-2 text-xs text-fg-muted tabular-nums transition-opacity duration-(--speed-feedback) ease-out-quint starting:opacity-0">{`${chars().toLocaleString()} / ${limits["prompt-chars"].toLocaleString()}`}</p>
      </Show>
      <Show when={note()}>
        {(current) => (
          <p class="mb-2 text-xs text-danger transition-opacity duration-(--speed-feedback) ease-out-quint starting:opacity-0 data-[tone=mono]:text-fg-muted" data-tone={current().tone} role="status">
            {current().text}
          </p>
        )}
      </Show>
      <ConnectionNotice />
      <QuotePreview sessionId={props.draftKey} />
      {props.dock}
      <Show when={app.threads[props.draftKey]?.fresh === true && pendingApproval(props.draftKey)} keyed>
        {(approval) => <ApprovalDock sessionId={props.draftKey} approval={approval} />}
      </Show>
      <Show when={stashed().length > 0}>
        <ComposerBannerDock class="justify-end">
          <Show
            when={stashOpen()}
            fallback={
              <ComposerStashBadge count={stashed().length} menuOpen={false} onToggleMenu={() => setStashOpen(true)} />
            }
          >
            <ComposerStashMenu
              entries={stashed()}
              onRestore={restoreStash}
              onDelete={deleteStash}
              onClose={() => setStashOpen(false)}
            />
          </Show>
        </ComposerBannerDock>
      </Show>
      <form ref={(el) => (formEl = el)} data-chat-composer-form="true" class="group/row relative grid grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-0 [grid-template-areas:'field_field_field_field'_'plus_attach_._send']" onSubmit={(e) => (e.preventDefault(), submit())}>
        <ComposerAttachInput ref={(el) => (picker = el)} addComposerAttachments={addComposerAttachments} focusComposer={() => focusField()} />
        <span class="mt-2 ml-1 [grid-area:attach]">
          <ComposerAttachButton onOpenPicker={() => picker.click()} />
        </span>
        <Menu open={plusOpen()} onOpenChange={(next) => setPlusOpen(next)} onAction={(value) => void plus(String(value))}>
          <TooltipLabel
            label="Add"
            render={(trigger) => (
              <MenuTrigger {...trigger} data-composer-plus="" class="group/plus relative hit-coarse grid flex-none place-items-center mt-2 ml-1 size-7.5 rounded-8 bg-transparent text-fg-muted shadow-none [grid-area:plus] aria-expanded:text-fg transition-[scale,background-color,color] duration-(--speed-feedback) ease-out-quint pointer-fine:hover:bg-surface-pressed pointer-fine:hover:text-fg active:scale-(--scale-press)" aria-label="Add">
                <Icon name="plus" class="size-4.5 group-aria-expanded/plus:rotate-45" />
              </MenuTrigger>
            )}
          />
          <MenuContent side="top" align="start" sideOffset={C.menuOffset}>
            <MenuItem value="files">
              <Icon name="image" />
              <MenuItemLabel>Photos and Files…</MenuItemLabel>
              <span class="ms-auto ps-4">
                <Keys keys={keysFor(["composer.attach"])} />
              </span>
            </MenuItem>
            <MenuItem value="screenshot">
              <Icon name="camera" />
              <MenuItemLabel>Take a Screenshot</MenuItemLabel>
            </MenuItem>
            <MenuItem value="clipboard">
              <Icon name="clipboard-text" />
              <MenuItemLabel>Paste from Clipboard</MenuItemLabel>
            </MenuItem>
          </MenuContent>
        </Menu>
        <Pressable class="absolute -top-4.25 left-1/2 z-2 grid h-6 w-15 -translate-x-1/2 cursor-pointer hit-coarse place-items-center opacity-0 transition-opacity duration-(--speed-feedback) ease-out-quint group-has-data-sheet/row:opacity-100 group-has-data-tall/row:opacity-100 focus-visible:opacity-100 pointer-fine:group-hover/row:opacity-100 before:h-1 before:w-9 before:rounded-rounded before:bg-wash before:content-[''] hover:before:bg-wash-strong" aria-label={sheet() ? "Collapse composer" : "Expand composer"} aria-expanded={sheet() ? "true" : "false"} onClick={() => expand(!untrack(sheet))} />
        <div ref={mountField} class="group/field relative isolate flex min-w-0 flex-col items-stretch justify-end overflow-hidden rounded-16 shadow-composer [grid-area:field] before:pointer-events-none before:absolute before:inset-0 before:-z-1 before:rounded-[inherit] before:bg-(--chat-composer-glass-surface) data-invalid:before:bg-danger-tint after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] data-sheet:h-(--sheet-to)! data-sheet:max-h-full dark:shadow-none dark:after:shadow-[inset_0_1px_var(--chat-composer-highlight)]" data-invalid={tooLong() ? "" : undefined} data-tall={height() > C.height || showAttachmentStrip() ? "" : undefined} style={{ height: `${height() + (showAttachmentStrip() ? trayHeight() : 0)}px` }}>
          <For each={props.attachments.items()}>{(item) => <ComposerChipUploadStatus item={item} refId={item.fileId ?? pendingRefId(item.key)} root={() => editorEl} />}</For>
          <Show when={showAttachmentStrip()}>
            <div ref={(el) => {
              stripEl = el
              stripObserver.observe(el)
            }} class="flex-none px-3.25 pt-3" data-composer-attachments="">
              <ComposerAttachmentMediaRow
                images={mediaAttachments(props.attachments.items())}
                videos={videoAttachments(props.attachments.items())}
                onRemoveFile={(key) => {
                  const target = props.attachments.items().find((entry) => entry.key === key)
                  removeInlineFileChip(target?.fileId, key)
                  props.attachments.remove(key)
                }}
                onExpandImage={(preview, from) =>
                  openLightbox(preview.images.map((image, at) => ({ id: `draft-${at}`, name: image.name, src: image.src ?? undefined })), preview.index, from)
                }
                onRemoveImage={(key) => {
                  const target = props.attachments.items().find((entry) => entry.key === key)
                  removeInlineFileChip(target?.fileId, key)
                  props.attachments.remove(key)
                }}
                onRetry={(key) => props.attachments.retry(key)}
              />
              <ComposerAttachmentFileList
                files={fileAttachments(props.attachments.items()).filter((f) => !inlineFileIds().has(pendingRefId(f.key)) && (!f.fileId || !inlineFileIds().has(f.fileId)))}
                onPreviewFile={(key, from) => {
                  const item = props.attachments.items().find((entry) => entry.key === key)
                  if (item?.fileId) openLightbox([{ id: item.fileId, name: item.name }], 0, from)
                }}
                onRemoveFile={(key) => {
                  const target = props.attachments.items().find((entry) => entry.key === key)
                  removeInlineFileChip(target?.fileId, key)
                  props.attachments.remove(key)
                }}
                onRetry={(key) => props.attachments.retry(key)}
              />
            </div>
          </Show>
          <div class="flex min-w-0 flex-1 items-end ps-3.5 pe-1.5 pt-1 group-data-sheet/field:min-h-0 group-data-sheet/field:items-stretch group-data-sheet/field:pt-6">
            <div ref={mount} class="[scrollbar-width:thin] [scrollbar-gutter:stable] min-w-0 flex-1 cursor-text overflow-y-auto pe-2 max-h-[min(14rem,40dvh)] group-data-sheet/field:max-h-none" data-edge-fade="y" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), focusField())}>
              <div
                ref={(el) => (shell = el)}
                class={"relative wrap-break-word whitespace-break-spaces [font-feature-settings:'liga'_0] [font-variant-ligatures:none] " + inputRich}
                data-shell=""
                contenteditable="plaintext-only"
                role="textbox"
                aria-multiline="true"
                aria-label={placeholder()}
                enterkeyhint="send"
                onFocus={() => boot()}
                onInput={(event) => {
                  const value = event.currentTarget.textContent ?? ""
                  event.currentTarget.firstElementChild?.classList.toggle("is-editor-empty", value === "")
                  setEmpty(value.trim() === "")
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.isComposing) return
                  event.preventDefault()
                  queued = event.shiftKey ? "line" : "send"
                  boot()
                }}
              >
                <p class="is-empty is-editor-empty" data-placeholder={placeholder()}>
                  <br />
                </p>
              </div>
            </div>
          </div>
        </div>
        <Show
          when={pendingAction(props.draftKey)}
          fallback={
        <TooltipLabel
          label={held() ? "Sending when files finish" : "Send"}
          render={(trigger) => (
            <Pressable {...trigger} type="submit" class="relative hit-coarse mt-2 mr-1 grid flex-none place-items-center z-1 size-8 self-center justify-self-end rounded-rounded bg-accent text-accent-fg shadow-xs [grid-area:send] transition-[scale,background-color,opacity] duration-(--speed-feedback) ease-out-quint active:scale-(--scale-press) data-empty:bg-surface-pressed data-empty:text-fg-muted data-empty:shadow-none data-held:bg-info-solid pointer-fine:[&:not([data-empty])]:hover:bg-accent-hover" data-empty={blank() || tooLong() ? "" : undefined} data-held={held() ? "" : undefined} aria-label={held() ? "Sending when files finish" : "Send"}>
              <Icon class="size-4" name="arrow-up" />
            </Pressable>
          )}
        />
          }
        >
          {(action) => <PendingPrimaryActions action={action()} blank={blank()} />}
        </Show>
      </form>
    </div>
  )
}
