import { openPane } from "~/state/workspace"
import type { JSX } from "@solidjs/web"
import { limits } from "~/lib/limits"
import { ComposerCommandMenu, type ComposerCommandItem, type ComposerTriggerMatch } from "~/components/chat/ComposerCommandMenu"
import { createSuggestController } from "~/components/ui/suggest"
import { Button, buttonClass, Pressable } from "~/components/ui/button"
import { cn } from "~/lib/utils"
import { TooltipLabel } from "~/components/ui/tooltip"
import { behavior } from "~/lib/behavior"
const C = behavior.composer
import { ComposerBannerAttachment, ComposerBannerDock, ComposerNotice } from "~/components/chat/composer-banner"
import { ComposerStash } from "~/components/chat/ComposerStash"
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
import { Icon } from "~/components/ui/icon"
import { APPS, GROUP_NAMES, HELPERS, rememberFileSize, skillList, viewOf } from "./mention"
import type { MentionKind } from "@tock/protocol"
import { idb } from "../lib/idb"
import { pressable } from "../lib/keys"
import { app, fileList, newThreadId, titleOf } from "../state/app"
import { announce } from "~/lib/announce"
import { setShortcutsOpen } from "../shell/shortcuts"
import { editorAdapter, linkHref, linkTyped, opensLine, PROGRAM_EDIT, type EditorAdapter } from "./mention-input"
import { extension, isMedia, withFiles, type createAttachments, type Rejection } from "./attachments"
import { getComposerPromptLengthValidationMessage } from "@tock/client/chat/composerSubmission"
import { clipboardHtmlImageContent, imagesToAttachBesidePastedText, shouldHandleComposerAttachmentPaste } from "@tock/client/chat/composerAttachmentFiles"
import { buildComposerPromptHistoryEntries, stepComposerPromptHistory, type ComposerPromptHistoryEntry, type ComposerPromptHistoryMessage, type ComposerPromptHistoryPosition } from "@tock/client/chat/composerPromptHistory"
import { openLightbox } from "./lightbox-state"
import { useShortcut } from "~/components/ui/shortcuts"
import { appHotkeys } from "../shell/hotkeys"
import { writeTextToClipboard } from "~/components/ui/copy"
import { overlayOpen, QuotePreview } from "./reply"
import { ComposerAttachInput, createComposerAttachPicker, ComposerAttachmentFileList, ComposerChipUploadStatus, ComposerAttachmentMediaRow, fileAttachments, mediaAttachments, videoAttachments } from "~/components/chat/ComposerAttachmentStrip"
import { STATUS_LABEL, statusOf } from "../lib/status"
import { clearPageDataAttachment, formatPageDataForPrompt, pageDataAttachment, splitPageData } from "~/state/page-data"
import { PageDataChip } from "./page-data-chip"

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
        text: splitPageData(typeof message.content === "string" ? message.content : message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n")).text,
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
  "min-h-7 ps-1.5 py-[calc((--spacing(7)-1lh)/2)] text-base pointer-fine:text-prose text-primary caret-(--cds-text-accent) whitespace-pre-wrap outline-none [&_p]:m-0 [&_p+p]:mt-1.5 [&_p.is-editor-empty:first-child]:relative [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:absolute [&_p.is-editor-empty:first-child]:before:inset-x-0 [&_p.is-editor-empty:first-child]:before:truncate [&_p.is-editor-empty:first-child]:before:text-muted [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)] min-w-0 wrap-anywhere break-words [&_strong]:font-semibold [&_code]:rounded-sm [&_code]:bg-fill-secondary [&_code]:px-1 [&_code]:font-mono [&_code]:text-[.9em] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ol]:m-0 [&_ol]:list-decimal [&_ol]:ps-5 [&_ul]:m-0 [&_ul]:list-disc [&_ul]:ps-5 [&_li_p]:m-0 [&_blockquote]:m-0 [&_blockquote]:ps-2.5 [&_blockquote]:text-primary [&_blockquote]:shadow-[inset_2px_0_0_var(--cds-fill-secondary)] [&_a]:text-primary [&_a]:underline [&_a]:decoration-(--cds-text-accent) [&_a]:decoration-dotted [&_a]:underline-offset-[3px] [&_:is(h1,h2,h3)]:m-0 [&_:is(h1,h2,h3)]:text-base [&_:is(h1,h2,h3)]:leading-(--text-body--line-height) [&_:is(h1,h2,h3)]:font-semibold [&_:is(h1,h2,h3)]:tracking-(--text-base--letter-spacing) [&_hr]:my-2 [&_hr]:h-px [&_hr]:border-0 [&_hr]:bg-fill-secondary [&_hr.ProseMirror-selectednode]:bg-fill-accent [&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:ps-0 [&_li[data-checked]]:flex [&_li[data-checked]]:items-start [&_li[data-checked]]:gap-1.5 [&_li[data-checked]>label]:grid [&_li[data-checked]>label]:h-[calc(20/15*1em)] [&_li[data-checked]>label]:flex-none [&_li[data-checked]>label]:place-items-center [&_li[data-checked]>label_input]:m-0 [&_li[data-checked]>label_input]:accent-(--cds-fill-accent) [&_li[data-checked]>div]:min-w-0 [&_li[data-checked]>div]:flex-1 [&_li[data-checked=true]>div]:text-secondary [&_li[data-checked=true]>div]:line-through"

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
        class="inline-grid h-8 shrink-0 cursor-pointer place-items-center whitespace-nowrap rounded-full bg-fill-accent px-4 text-base font-medium text-on-accent shadow-sm outline-none transition-[scale,background-color] duration-snap ease-out hover:bg-fill-accent-hover active:scale-(--tock-scale-press) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent disabled:pointer-events-none disabled:opacity-64 disabled:shadow-none sm:h-7 sm:text-body"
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

const commands = [
  { key: "new", label: "new", hint: "Start a new chat", icon: "note-pencil" },
  { key: "stash", label: "stash", hint: "Stash current draft for later", icon: "bookmark-simple" },
  { key: "files", label: "files", hint: "Add photos and files", icon: "paperclip" },
  { key: "paste", label: "paste", hint: "Paste from clipboard", icon: "clipboard-text" },
  { key: "shortcuts", label: "shortcuts", hint: "Keyboard shortcuts", icon: "keyboard" },
] as const

/**
 * Each chat's draft as document JSON, newest last. A draft is data, never a live EditorState: a state carries the plugin
 * instances of the editor that made it, and handing it to another editor corrupts both. The map holds the most recent
 * chats only; an evicted draft is still in IndexedDB.
 */
const drafts = new Map<string, JSONContent>()
const DRAFTS_KEPT = 32
/** How long the editor chunk waits for an idle page before it loads anyway. */
const BOOT_IDLE_MS = 1500
const keepDraft = (key: string, json: JSONContent) => {
  drafts.delete(key)
  drafts.set(key, json)
  for (const oldest of drafts.keys()) {
    if (drafts.size <= DRAFTS_KEPT) break
    drafts.delete(oldest)
  }
}
const PENDING_REF = "pending:"
const isPendingChip = (node: JSONContent) => node.type === "mention" && node.attrs?.kind === "file" && typeof node.attrs.value === "string" && node.attrs.value.startsWith(PENDING_REF)
/** A draft as it is stored: a chip for an upload still in flight names nothing a later session can resolve, so it is left out. */
const storable = (node: JSONContent): JSONContent => (node.content ? { ...node, content: node.content.filter((child) => !isPendingChip(child)).map(storable) } : node)
/** Text as the document it was typed as: a blank line starts a paragraph and a single newline is a line break. Never parsed as HTML or Markdown. */
const sourceContent = (value: string): JSONContent[] =>
  value
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((block) => ({ type: "paragraph", content: block.split("\n").flatMap((line, index) => [...(index > 0 ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]) }))
const URL_ONLY = /^https?:\/\/\S+$/
const STRUCTURED_HTML = /<(table|h[1-6]|ul|ol|blockquote|pre|hr)[\s>]/i
const MARKDOWN = /(^|\n)(#{1,6} |[-*+] |\d+\. |> |```|---)|~~[^~\n]+~~|\*\*[^*\n]+\*\*|(^|\s)_[^_\n]+_(\s|$)|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)/
const TABLE_ROW = /^\s*\|.*\|\s*$/
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/
/** Whether Markdown holds a GFM table: the composer has no table node, so a table stays as typed source (t3code markdown-clipboard.ts). */
const hasTable = (markdown: string) => markdown.split("\n").some((line, index, lines) => TABLE_ROW.test(line) && TABLE_RULE.test(lines[index + 1] ?? ""))

export function Composer(props: { draftKey: string; channel?: string; working: boolean; attachments: Attachments; onSend: (text: string) => void; onEmptySend?: () => void; dock?: JSX.Element }) {
  const navigate = useNavigate()
  const [empty, setEmpty] = createSignal(true)
  const [plusOpen, setPlusOpen] = createSignal(false)
  const [held, setHeld] = createSignal(false)
  /** The @, # or / match at the caret, as ui-sdk's TriggerMenu reports it; lineStart is whether it opens its line. */
  const [trigger, setTrigger] = createSignal<(ComposerTriggerMatch & { readonly lineStart: boolean }) | null>(null)
  const menu = createSuggestController()
  const [adapter, setAdapter] = createSignal<EditorAdapter>()
  const onMatchChange = (match: ComposerTriggerMatch | null) => {
    const start = menu.getMatch()?.start
    setTrigger(match && editor && start !== undefined ? { ...match, lineStart: opensLine(editor.view, start) } : null)
  }
  const picker = createComposerAttachPicker()
  useShortcut(appHotkeys["composer.attach"], () => void picker.open())
  let wrap!: HTMLDivElement
  /** Prompt history (t3code's composerPromptHistory): null while you are on your own draft. */
  let history: ComposerPromptHistoryPosition | null = null
  let stash = ""
  let recalled = ""
  let recalling = false
  /** The column pads to the composer's live height; a transcript pinned at its end follows in the same frame (its own observer would run a frame late). */
  const reserve = new ResizeObserver(([entry]) => {
    if (untrack(sheet)) return
    const section = wrap.parentElement
    const scroller = section?.querySelector<HTMLElement>("[data-timeline-viewport]:not([data-kept])")
    const pinned = !!scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= behavior.columnBottomPx
    setComposerReserve(`${Math.ceil(entry!.borderBoxSize[0]!.blockSize)}px`)
    // The readers restyle in Solid's own flush (a microtask, so before this frame paints); the pinned transcript follows
    // right after it. Flushing here, inside the observer, would re-enter layout and loop the observer.
    if (pinned) queueMicrotask(() => queueMicrotask(() => (scroller.scrollTop = scroller.scrollHeight)))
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
    if (!shouldTypeToFocusComposer(event) || event.keyCode === 229 || !wrap.isConnected) return
    // "?" opens the shortcuts sheet, and an open dialog, menu or listbox owns the keyboard.
    if (event.key === "?" || overlayOpen()) return
    // Space on a focused button or link presses it; it is not typed.
    if (event.key === " " && pressable(document.activeElement)) return
    // A docked question takes 1-9 as picks (QuestionDock), so they are not typed.
    if (pendingQuestion(props.draftKey) && /^[1-9]$/.test(event.key)) return
    event.preventDefault()
    if (editor) {
      // A text node, never a string: a string is parsed as HTML.
      editor.chain().focus("end").insertContent({ type: "text", text: event.key }).run()
      return
    }
    // Before the editor chunk lands the static shell is the composer; its text carries into the editor.
    focusField("end")
    document.execCommand("insertText", false, event.key)
    boot()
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
    boot()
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
  /** Replaces the draft with text, as source. Before the editor chunk lands the text waits for it as this chat's refill. */
  const setText = (value: string) => {
    if (!editor) {
      refills.set(key, value)
      boot()
      return
    }
    // The program wrote this, not the user: it must not open the @ / # / slash menu.
    editor.chain().setMeta(PROGRAM_EDIT, true).setContent({ type: "doc", content: sourceContent(value) }, { emitUpdate: true }).focus("end").run()
  }
  const fill = (event: Event) => untrack(() => setText((event as CustomEvent<string>).detail))
  addEventListener("tock:composer-fill", fill)
  onCleanup(() => removeEventListener("tock:composer-fill", fill))
  const self = { key: () => key, isEmpty: () => (editor ? editor.isEmpty : untrack(empty)), fill: setText }
  mounted = self
  onCleanup(() => mounted === self && (mounted = undefined))

  let editorEl: HTMLDivElement | undefined
  const blank = () => empty() && props.attachments.items().length === 0 && pageDataAttachment() === null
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
    return props.channel ? `Message #${props.channel}` : "Message Claude"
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
  /**
   * How tall the sheet may be: from the field's bottom up to the column's top, inside what is visible. A phone's
   * keyboard shrinks the visual viewport and leaves the layout alone, so the visible top and bottom come from it.
   */
  const reach = () => {
    const view = window.visualViewport
    const top = Math.max(wrap.parentElement?.getBoundingClientRect().top ?? 0, view?.offsetTop ?? 0)
    const bottom = Math.min(field.getBoundingClientRect().bottom, view ? view.offsetTop + view.height : window.innerHeight)
    return Math.max(C.height, Math.floor(bottom - top - C.header - C.sheetTop))
  }
  const [sheetReach, setSheetReach] = createSignal(0)
  const syncSheetReach = () => {
    if (field && untrack(sheet)) setSheetReach(reach())
    measure?.()
  }
  const sheetObserver = new ResizeObserver(syncSheetReach)
  onSettled(() => {
    if (wrap.parentElement) sheetObserver.observe(wrap.parentElement)
  })
  window.addEventListener("resize", syncSheetReach)
  window.visualViewport?.addEventListener("resize", syncSheetReach)
  window.visualViewport?.addEventListener("scroll", syncSheetReach)
  onCleanup(() => {
    sheetObserver.disconnect()
    window.removeEventListener("resize", syncSheetReach)
    window.visualViewport?.removeEventListener("resize", syncSheetReach)
    window.visualViewport?.removeEventListener("scroll", syncSheetReach)
  })
  const mountField = (el: HTMLDivElement) => (field = el)
  /** The sheet takes the column's height above the field at once: Tock's own, so it has no t3code motion to borrow. */
  const expand = (open: boolean) => {
    if (open) setSheetReach(reach())
    setSheet(open)
    if (open) focusField()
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
  const pendingRefId = (key: string) => `${PENDING_REF}${key}`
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
  /** The chat whose draft the editor shows. It trails props.draftKey for the moment a switch takes, so a chat's chips never land in another chat's draft. */
  const [shown, setShown] = createSignal("")
  /** A restored draft already holds its attachments' chips: they count as inserted (and resolved), not as new. */
  const adoptInlineAttachments = () => {
    const ids = scanInlineFiles()
    for (const item of untrack(() => props.attachments.items())) {
      if (ids.has(pendingRefId(item.key))) insertedAttachments.add(item.key)
      if (item.fileId && ids.has(item.fileId)) insertedAttachments.add(item.key), resolvedAttachments.add(item.key)
    }
  }
  createEffect(
    () =>
      shown() !== "" && shown() !== props.draftKey
        ? []
        : props.attachments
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
    if (editor.isEmpty) {
      drafts.delete(forKey)
      void idb.del("drafts", forKey)
      return
    }
    const json = editor.getJSON()
    // In memory the draft keeps its uploading chips (this page's uploads can still resolve them); on disk it does not.
    keepDraft(forKey, json)
    void idb.put("drafts", forKey, storable(json))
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
    let doc = editor.schema.topNodeType.createAndFill()!
    try {
      if (content) doc = editor.schema.nodeFromJSON(content)
    } catch {
      // A draft from an older schema is dropped, not thrown at the user.
    }
    // A fresh state for this editor, built from data with this editor's own plugins.
    editor.view.updateState(kit!.EditorState.create({ doc, plugins: editor.state.plugins }))
    menu.close()
    setTrigger(null)
    sync()
    adoptInlineAttachments()
  }

  /** Text typed into the shell before the editor landed, added after the draft it joins (or as the whole draft). */
  const appendEarly = (early: string) => {
    if (!editor || !early) return
    const content = sourceContent(early)
    if (editor.isEmpty) editor.chain().setMeta(PROGRAM_EDIT, true).setContent({ type: "doc", content }, { emitUpdate: true }).run()
    else editor.chain().setMeta(PROGRAM_EDIT, true).insertContentAt(editor.state.doc.content.size, content).run()
  }

  /** Shows a chat's draft: from memory at once, else from IndexedDB when it arrives. `early` is what was typed meanwhile, which a stored draft never replaces. */
  const restore = (forKey: string, early = "") => {
    const cached = drafts.get(forKey)
    load(cached)
    appendEarly(early)
    const refill = refills.get(forKey)
    if (refill !== undefined && editor) {
      refills.delete(forKey)
      if (editor.isEmpty) setText(refill)
      return
    }
    if (!cached)
      void idb.get<JSONContent>("drafts", forKey).then((stored) => {
        if (!stored || key !== forKey || !editor) return
        // Only the early text may be in the way; anything typed in the editor since wins over the stored draft.
        const untouched = editor.isEmpty || (early !== "" && editor.getText({ blockSeparator: "\n\n" }) === early.replace(/\r\n?/g, "\n"))
        if (!untouched) return
        keepDraft(forKey, stored)
        // The early text sits at the draft's end either way, so the caret keeps its distance from the end.
        const focused = editor.isFocused
        const fromEnd = editor.state.doc.content.size - editor.state.selection.to
        load(stored)
        appendEarly(early)
        if (focused) editor.commands.focus(Math.max(1, editor.state.doc.content.size - fromEnd))
      })
  }

  const text = () => (editor?.isEmpty ? "" : (editor?.getMarkdown().replace(/&nbsp;|\u00a0/g, " ").trim() ?? ""))

  /** T3Code's held send: a send while files upload or read waits for them, then goes on its own; editing or Esc cancels it. */
  const submit = () => {
    // Send pressed before the editor chunk landed: the send waits for it, like Enter in the shell.
    if (!editor) {
      queued = "send"
      boot()
      return
    }
    const pageData = untrack(pageDataAttachment)
    if ((!text() && props.attachments.items().length === 0 && pageData === null) || tooLong()) {
      // An empty send while a question is docked answers it with the picks made (t3code's Submit).
      if (!text() && props.attachments.items().length === 0 && pageData === null) props.onEmptySend?.()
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
    const bodyText = withFiles(text(), unreferenced)
    const outgoing = pageData
      ? `[Page data]\n${formatPageDataForPrompt(pageData)}\n\n${bodyText}`.trimEnd()
      : bodyText
    props.onSend(outgoing)
    if (pageData) clearPageDataAttachment()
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
  const suggestions = createMemo<ComposerCommandItem[]>(() => {
    const current = trigger()
    if (!current) return []
    const query = current.query.toLowerCase()
    const hit = (label: string) => label.toLowerCase().includes(query)
    /** Tock's suggestions in t3code's row kinds: a file is a path, a channel a thread, a skill a slash command. */
    const item = (kind: MentionKind, value: string, meta: string): ComposerCommandItem => {
      const view = viewOf(kind, value)
      const label = kind === "skill" ? `/${view.label}` : view.label
      return { id: `${kind}:${value}`, kind: kind === "file" ? "path" : kind === "channel" ? "thread" : kind === "skill" ? "slash-command" : "mention", group: GROUP_NAMES[kind], label, description: meta, path: kind === "file" ? label : undefined, view, mention: { kind, value, label: view.label } }
    }
    const limit = limits["mention-results"]
    if (current.char === "/") {
      const skills = skillList().filter((skill) => hit(skill.name)).slice(0, limit).map((skill) => item("skill", skill.name, "skill"))
      const runs = current.lineStart
        ? commands.filter((command) => command.label.startsWith(query)).map((command): ComposerCommandItem => ({ id: command.key, kind: "slash-command", group: "Commands", label: `/${command.label}`, description: command.hint, icon: command.icon, run: () => runCommand(command.key) }))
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
      ...files.slice(0, limit).map(([id, name]) => item("file", `${id}/${name}`, extension(name).toLowerCase())),
      ...Object.entries(APPS).filter(([key, entry]) => hit(entry.label) || hit(key)).map(([key]) => item("app", key, "app")),
    ]
  })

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
    if (event.defaultPrevented || event.isComposing || !wrap.isConnected) return
    // A dialog, a menu or another field owns its keys: Mod+S there is not the composer's stash. The stash's own list is.
    if (!untrack(stashOpen) && overlayOpen()) return
    if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]") && !event.target.closest("[data-composer-wrap]")) return
    event.preventDefault()
    if (!blank()) stashDraft()
    else if (stashed().length > 0) setStashOpen((open) => !open)
  }
  window.addEventListener("keydown", onStashHotkey)
  onCleanup(() => window.removeEventListener("keydown", onStashHotkey))

  /** A slash command, run once the menu has removed its trigger text. */
  function runCommand(command: (typeof commands)[number]["key"]) {
    if (command === "new") navigate(`/t/${newThreadId()}`)
    if (command === "stash") stashDraft()
    if (command === "files") picker.open()
    if (command === "paste") void pasteClipboard()
    if (command === "shortcuts") setShortcutsOpen(true)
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

  /**
   * The editor chunk (TipTap, ProseMirror) loads when the composer is about to be used (a key, a press or a paste in
   * the shell, the pointer entering the composer) or once the page is idle after first paint. Never during it: the
   * chunk's parse and the editor's first layout would compete with the transcript's.
   */
  let composing = false
  let landed: (() => void) | undefined
  const boot = () => {
    if (loading) return
    loading = (async () => {
      const loaded = await import("./editor-kit")
      if (!editorEl || editor) return
      kit = loaded
      const create = () => editorEl && !editor && createEditor(loaded, editorEl)
      // An input method composing in the shell keeps the shell: removing it mid-composition drops the composition.
      if (composing) landed = create
      else create()
    })().catch(() => {
      loading = undefined
    })
  }
  let idle: number | undefined
  const bootWhenIdle = () => {
    if (loading || idle !== undefined) return
    idle = typeof requestIdleCallback === "function" ? requestIdleCallback(boot, { timeout: BOOT_IDLE_MS }) : window.setTimeout(boot, BOOT_IDLE_MS)
  }
  onCleanup(() => {
    if (idle === undefined) return
    if (typeof cancelIdleCallback === "function") cancelIdleCallback(idle)
    else clearTimeout(idle)
  })

  /** The shell hands over without a visible swap: its text, focus and caret move into the editor, and a key pressed meanwhile replays. */
  const createEditor = (kit: Kit, element: HTMLDivElement) => {
    const { Editor, StarterKit, Markdown, Placeholder, Mention, MentionSource, CodeHighlight, CodeExit, RichTextExtensions, backspaceMention, linkSelection, exitCodeBlockOnClosingFence, convertCodeFenceOnEnter, splitOrLiftListItem } = kit
    // The shell's placeholder paragraph is a lone <br>, which reads as one newline: that is not typed text.
    const typed = (shell?.textContent ?? "").replace(/^\n$/, "")
    const focused = !!shell && document.activeElement === shell
    /** How far from the end of what was typed the caret sat: the early text lands at the draft's end, so the distance from there holds. */
    let fromEnd = 0
    const selection = getSelection()
    if (focused && shell && selection?.focusNode && shell.contains(selection.focusNode)) {
      try {
        const range = document.createRange()
        range.selectNodeContents(shell)
        range.setStart(selection.focusNode, selection.focusOffset)
        fromEnd = Math.min(typed.length, range.toString().length)
      } catch {
        fromEnd = 0
      }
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
          // An input method owns every key while it composes (Safari reports its keys as 229 with isComposing already
          // false), so this runs before prompt history, the menu, Escape, Backspace and Mod+Enter.
          if (event.isComposing || event.keyCode === 229) return false
          // The @ / # / slash menu took the key (an arrow, Enter, Tab or Escape) before it reached the editor.
          if (event.defaultPrevented) return true
          // t3code's prompt history: Up in an empty composer (or while stepping through history) brings back what you
          // sent in this chat, newest first; Down steps forward and past the newest back to the draft you had.
          if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && !menu.isOpen()) {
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
              setText(text)
              recalling = false
              recalled = editor?.getMarkdown() ?? text
              return true
            }
            // Back past the draft you had starts over with it, as t3code's forward step does at the top.
            if (step === null && history && event.key === "ArrowDown" && current === "") {
              event.preventDefault()
              const text = stash
              history = null
              stash = ""
              recalling = true
              setText(text)
              recalling = false
              recalled = editor?.getMarkdown() ?? text
              return true
            }
          }
          if (event.key === "Escape") {
            if (menu.isOpen()) return true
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
          if (event.key !== "Enter" || !editor) return false
          if (editor.isActive("codeBlock")) return !event.shiftKey && exitCodeBlockOnClosingFence(view.state, view.dispatch)
          if (convertCodeFenceOnEnter(view.state, view.dispatch)) return event.preventDefault(), true
          if (event.shiftKey && editor.isActive("blockquote") && view.state.selection.$from.parent.content.size === 0) return editor.commands.lift("blockquote")
          if (event.shiftKey) return splitOrLiftListItem(editor) || editor.commands.splitBlock()
          event.preventDefault()
          submit()
          return true
        },
      },
      // ui-sdk's TriggerMenu follows the editor through its adapter: every edit and caret move, appended ones included.
      onTransaction: ({ editor: next, transaction }) => untrack(adapter)?.transaction(transaction, transaction.before, next.state.doc),
      onUpdate: ({ editor: next, transaction }) => {
        // Typing leaves history; the update our own recall made (it can land a tick later) does not.
        if (history && !recalling && next.getMarkdown() !== recalled) history = null
        if (transaction.docChanged && linkTyped(next.view)) return
        if (untrack(held)) setHeld(false)
        if (transaction.docChanged) scanInlineFiles()
        sync()
        clearTimeout(saveTimer)
        const forKey = key
        saveTimer = setTimeout(() => save(forKey), C.draftSaveMs)
      },
    })
    setAdapter(editorAdapter(editor.view))
    if (shell) observer?.unobserve(shell)
    shell?.remove()
    shell = undefined
    observer?.observe(editor.view.dom)
    // The saved draft comes back first; what was typed into the shell meanwhile joins it instead of replacing it.
    const joinedDraft = typed !== "" && drafts.has(key)
    restore(key, typed)
    setShown(key)
    for (const item of untrack(() => props.attachments.items())) {
      if (item.status === "failed" || insertedAttachments.has(item.key)) continue
      insertedAttachments.add(item.key)
      if (isMedia(item.name, item.mime) && editor.isEmpty) continue
      const refId = item.fileId ?? pendingRefId(item.key)
      if (item.fileId) resolvedAttachments.add(item.key)
      insertInlineAttachment(refId, item.name, item.size, item.preview)
    }
    // Positions are clamped to the document, so a chip made from the early text cannot put the caret out of range.
    if (focused) editor.commands.focus(typed ? Math.max(1, editor.state.doc.content.size - 1 - fromEnd) : "end")
    if (replay === "line") editor.commands.splitBlock()
    // A send queued from the shell sends what the shell showed. Joined to a saved draft it would send words nobody
    // saw there, so it waits for a second Enter instead.
    if (replay === "send" && !joinedDraft) submit()
  }

  let observer: ResizeObserver | undefined
  let measure: (() => void) | undefined
  const mount = (element: HTMLDivElement) => {
    editorEl = element
    measure = () => {
      const cap = Math.min(C.max, Math.floor((window.visualViewport?.height ?? window.innerHeight) * 0.4))
      setHeight(Math.min((element.firstElementChild as HTMLElement | null)?.offsetHeight ?? element.scrollHeight, Math.max(C.height, cap)))
    }
    observer = new ResizeObserver(measure)
    observer.observe(element.firstElementChild ?? element)
    teardown = () => observer?.disconnect()
  }
  // After first paint and once the page is idle; a key, press or paste in the shell, or the pointer entering, boots at once.
  onSettled(bootWhenIdle)

  function plus(action: string) {
    if (action === "files") picker.open()
    if (action === "make") openPane("make")
    if (action === "session") openPane("sessions")
  }

  /** The /paste command: what the clipboard holds goes in as a paste would, files attached and text as source. */
  async function pasteClipboard() {
    if (!editor) return
    try {
      const files: File[] = []
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((entry) => entry !== "text/plain" && entry !== "text/html")
        if (type) files.push(new File([await item.getType(type)], `pasted.${type.split("/")[1] ?? "bin"}`, { type }))
        else if (item.types.includes("text/plain")) {
          const value = await (await item.getType("text/plain")).text()
          if (!longPaste(value) && !pasteLink(value)) pasteMarkdown(value)
        }
      }
      add(files)
    } catch {
      noteComposer("Tock couldn’t read the clipboard. Paste with the keyboard instead.", "mono")
    }
    editor.commands.focus("end")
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
      // Each chat has its own attachments (thread.tsx), so the tray handed in is already the destination's: nothing to clear.
      setHeld(false)
      key = next
      restore(next)
      if (editor) setShown(next)
      if (matchMedia("(pointer: fine)").matches) focusField()
    },
  )

  return (
    <div ref={wrap} data-composer-wrap="" class="group/composer pointer-events-none absolute inset-x-0 bottom-0 z-4 mx-auto *:pointer-events-auto w-[calc(100%-1.5rem)] px-0 in-data-narrow:px-3 max-w-(--chat-content-max-width) pb-[calc(--spacing(1)+env(safe-area-inset-bottom,0px))] [--chat-composer-drawer-inset:1.25rem] [--chat-composer-glass-surface:var(--cds-surface-popover)] [--chat-composer-outline:var(--composer-outline)] [--chat-composer-highlight:var(--composer-highlight)] [&_:focus:not(:focus-visible)]:outline-none">
      {/* The sheet's veil covers the chat behind it: a press there closes the sheet and goes no further. */}
      <div
        class="bg-backdrop pointer-events-none! invisible fixed inset-0 -z-1 opacity-0 [contain:strict] data-open:pointer-events-auto! data-open:visible data-open:opacity-100"
        data-open={sheet() ? "" : undefined}
        aria-hidden="true"
        onPointerDown={(event) => {
          event.preventDefault()
          event.stopPropagation()
          expand(false)
        }}
        onClick={(event) => event.stopPropagation()}
      />
      <ComposerCommandMenu
        editor={adapter()}
        controller={menu}
        items={suggestions()}
        label={trigger()?.char === "@" ? "Mention a helper, file or app" : trigger()?.char === "#" ? "Mention a channel" : "Skills and commands"}
        onMatchChange={onMatchChange}
      />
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
          <p class="mb-2 text-caption text-danger transition-opacity duration-snap ease-out starting:opacity-0" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <Show when={!tooLong() && chars() > limits["prompt-chars"] * 0.9}>
        <p class="mb-2 text-caption text-secondary tabular-nums transition-opacity duration-snap ease-out starting:opacity-0">{`${chars().toLocaleString()} / ${limits["prompt-chars"].toLocaleString()}`}</p>
      </Show>
      <Show when={note()}>
        {(current) => (
          <p class="mb-2 text-caption text-danger transition-opacity duration-snap ease-out starting:opacity-0 data-[tone=mono]:text-secondary" data-tone={current().tone} role="status">
            {current().text}
          </p>
        )}
      </Show>
      <ConnectionNotice />
      <QuotePreview sessionId={props.draftKey} />
      <PageDataChip />
      {props.dock}
      <Show when={app.threads[props.draftKey]?.fresh === true && pendingApproval(props.draftKey)} keyed>
        {(approval) => <ApprovalDock sessionId={props.draftKey} approval={approval} />}
      </Show>
      <Show when={stashed().length > 0}>
        <ComposerBannerDock class="justify-end">
          <ComposerStash entries={stashed()} open={stashOpen()} onOpenChange={setStashOpen} onRestore={restoreStash} onDelete={deleteStash} />
        </ComposerBannerDock>
      </Show>
      <form data-chat-composer-form="true" onPointerEnter={boot} class="group/row relative grid grid-cols-[minmax(0,1fr)_auto] items-end gap-0 [grid-template-areas:'field_send'_'plus_plus'] before:pointer-events-none before:rounded-composer before:bg-surface-popover before:shadow-composer before:content-[''] before:self-stretch before:[grid-area:1/1/2/3] has-data-invalid:before:bg-tint-red" onSubmit={(e) => (e.preventDefault(), submit())}>
        <ComposerAttachInput controller={picker} addComposerAttachments={addComposerAttachments} focusComposer={() => focusField()} />
        <Menu open={plusOpen()} onOpenChange={(next) => setPlusOpen(next)} onAction={(value) => plus(String(value))}>
          <TooltipLabel
            label="Add"
            render={(trigger) => (
              <MenuTrigger {...trigger} data-composer-plus="" class={cn(buttonClass("ghost", "icon-xs"), "hit-coarse ms-[7px] mt-2 justify-self-start [grid-area:plus]")} aria-label="Add context">
                <Icon name="plus" class="size-4" />
              </MenuTrigger>
            )}
          />
          <MenuContent side="top" align="start" sideOffset={C.menuOffset}>
            <MenuItem value="files">
              <Icon name="paperclip" />
              <MenuItemLabel>Add files</MenuItemLabel>
            </MenuItem>
            <MenuItem value="make">
              <Icon name="shapes" />
              <MenuItemLabel>Make</MenuItemLabel>
            </MenuItem>
            <MenuItem value="session">
              <Icon name="laptop" />
              <MenuItemLabel>New session</MenuItemLabel>
            </MenuItem>
            {/* Tock has no connectors yet: the row is drawn as Duet draws it, and does nothing. */}
            <MenuItem value="connectors" disabled>
              <Icon name="plug" />
              <MenuItemLabel>Connectors</MenuItemLabel>
            </MenuItem>
          </MenuContent>
        </Menu>
        <Pressable class="absolute -top-4.25 left-1/2 z-2 grid h-6 w-15 -translate-x-1/2 cursor-pointer hit-coarse place-items-center opacity-0 transition-opacity duration-snap ease-out group-has-data-sheet/row:opacity-100 group-has-data-tall/row:opacity-100 focus-visible:opacity-100 pointer-fine:group-hover/row:opacity-100 before:h-1 before:w-9 before:rounded-full before:bg-fill-ghost-hover before:content-[''] hover:before:bg-fill-secondary" aria-label={sheet() ? "Collapse composer" : "Expand composer"} aria-expanded={sheet() ? "true" : "false"} onClick={() => expand(!untrack(sheet))} />
        <div ref={mountField} class="group/field relative isolate my-2 ms-2 flex min-w-0 flex-col items-stretch justify-end overflow-hidden [grid-area:field]" data-sheet={sheet() ? "" : undefined} data-invalid={tooLong() ? "" : undefined} data-tall={height() > C.height || showAttachmentStrip() ? "" : undefined} style={{ height: `${sheet() ? sheetReach() : height() + (showAttachmentStrip() ? trayHeight() : 0)}px` }}>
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
            <div ref={mount} class="[scrollbar-gutter:stable] min-w-0 flex-1 cursor-text overflow-y-auto pe-2 max-h-[min(14rem,40dvh)] group-data-sheet/field:max-h-none" data-edge-fade="y" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), focusField())}>
              <div
                ref={(el) => (shell = el)}
                class={"relative wrap-break-word whitespace-break-spaces [font-feature-settings:'liga'_0] [font-variant-ligatures:none] " + inputRich}
                data-shell=""
                contenteditable="plaintext-only"
                role="textbox"
                aria-multiline="true"
                aria-label={placeholder()}
                enterkeyhint="send"
                onFocus={bootWhenIdle}
                onPointerDown={boot}
                onPaste={boot}
                onCompositionStart={() => (composing = true)}
                onCompositionEnd={() => {
                  composing = false
                  // The editor chunk landed mid-composition and waited: the text the composition committed carries over.
                  const create = landed
                  landed = undefined
                  if (create) queueMicrotask(create)
                }}
                onInput={(event) => {
                  const value = event.currentTarget.textContent ?? ""
                  event.currentTarget.firstElementChild?.classList.toggle("is-editor-empty", value === "")
                  setEmpty(value.trim() === "")
                  boot()
                }}
                onKeyDown={(event) => {
                  boot()
                  // An input method's Enter commits its composition (Safari reports it as 229 with isComposing already false).
                  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return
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
            <Pressable {...trigger} type="submit" class={cn(buttonClass("primary", "icon-sm"), "z-1 my-2 me-2 justify-self-end [grid-area:send] data-held:bg-fill-accent")} data-empty={blank() || tooLong() ? "" : undefined} data-held={held() ? "" : undefined} aria-label={held() ? "Sending when files finish" : "Send"}>
              <Icon class="size-5" name="arrow-up" />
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
