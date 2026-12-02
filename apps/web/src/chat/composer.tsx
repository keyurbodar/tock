import { limits } from "~/lib/limits"
import { keysFor } from "../shell/hotkeys"
import { FilePicker, SuggestList, SuggestOption } from "~/components/ui/suggest"
import { Button, Pressable } from "~/components/ui/button"
import { Keys } from "~/components/ui/command"
import { TooltipLabel } from "~/components/ui/tooltip"
import { menuItemClass, menuPopupClass, menuViewportClass } from "~/components/ui/menu"
import { cn } from "~/lib/utils"
import { behavior } from "~/lib/behavior"
const C = behavior.composer
import { ComposerBannerAttachment, ComposerNotice } from "~/components/chat/composer-banner"
import { socket, visibleTimeout } from "../lib/socket"
import { stackedThreadToast, toast } from "~/components/ui/toast"
import { Popover, PopoverContent } from "~/components/ui/popover"
import { CitationCommentEditor } from "~/components/chat/citation"
import type { AssistantCitation } from "@tock/client/contracts/assistantCitations"
import { findAssistantCitationSourceAnchor, type AssistantCitationSourceAnchor } from "@tock/client/lib/assistantTextSelection"
import { formatAssistantCitationHref, parseAssistantCitationHref, withAssistantCitationComment } from "@tock/client/shared/assistantCitations"
import { resolveAssistantCitationCommentDismissal } from "@tock/client/chat/assistantCitationCommentDismissal"
import { observeAssistantCitationCommentSource, openCitation } from "./citation"
import { getTimelinePageScrollKey } from "@tock/client/timeline/pageScrollController"
import { pasteTextToFocusComposer, shouldTypeToFocusComposer } from "@tock/client/timeline/composerFocusRedirect"
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { Menu, MenuContent, MenuItem, MenuItemDetail, MenuItemLabel, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from "~/components/ui/menu"
import type { Editor, JSONContent } from "@tiptap/core"
import { Icon, type IconName } from "~/components/ui/icon"
import { APPS, GROUP_NAMES, HELPERS, LeadOnly, skillList, viewOf, type View } from "./mention"
import type { MentionKind } from "@tock/protocol"
import { idb } from "../lib/idb"
import { pressable } from "../lib/keys"
import { app, fileList, newThreadId, titleOf } from "../state/app"
import { announce } from "../shell/announce"
import { setShortcutsOpen } from "../shell/shortcuts"
import { linkHref, linkTyped, triggerAt, type Trigger } from "./mention-input"
import type { MentionAttrs } from "./editor-kit"
import { extension, formatSize, readingLabel, withFiles, type Attachment, type createAttachments, type Rejection } from "./attachments"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { openLightbox } from "./lightbox-state"
import { MediaBroken } from "./files"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { appHotkeys } from "../shell/hotkeys"
import { writeTextToClipboard } from "~/components/ui/copy"
import { QuotePreview } from "./reply"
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

export const attach = (attachments: Attachments, files: Iterable<File>, from?: DOMRect) => refuse(attachments.add(files, from))

/** Puts text in the composer, replacing the draft, focused with the caret at the end (a picked follow-up). */
/** What you sent in a chat, newest first, without repeats (quoted replies keep only your words). */
const sentPrompts = (sessionId: string): string[] => {
  const seen = new Set<string>()
  const out: string[] = []
  const entries = app.threads[sessionId]?.entries ?? []
  for (let i = entries.length - 1; i >= 0; i--) {
    const model = entries[i]!.model ?? []
    for (let j = model.length - 1; j >= 0; j--) {
      const message = model[j]!
      if (message.role !== "user") continue
      const raw = typeof message.content === "string" ? message.content : message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n")
      const text = raw.replace(/^> \[[^\n]*\]\(tock-quote:[^)]*\)\s*/, "").trim()
      if (text && !seen.has(text)) (seen.add(text), out.push(text))
    }
  }
  return out
}

export const fillComposer = (text: string) => dispatchEvent(new CustomEvent("tock:composer-fill", { detail: text }))

/** t3code's onCite: the citation lands as a chip at the caret of its chat's composer, its comment editor open on the cited words. */
export const citeInComposer = (sessionId: string, citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) =>
  dispatchEvent(new CustomEvent("tock:composer-cite", { detail: { sessionId, citation, sourceAnchor } }))

/** The comment editor's anchor, as t3code's AssistantCitationChip: the cited words' last line, clamped to the response. */
const sourceRect = (anchor: AssistantCitationSourceAnchor) => () => {
  const rects = anchor.range.getClientRects()
  const rect = rects.item(rects.length - 1) ?? anchor.range.getBoundingClientRect()
  const bounds = anchor.source.getBoundingClientRect()
  const left = Math.min(Math.max(rect.left, bounds.left), bounds.right)
  const right = Math.max(Math.min(rect.right, bounds.right), left)
  return new DOMRect(left, rect.top, right - left, rect.height)
}

interface Commenting {
  readonly pos: number
  readonly citation: AssistantCitation
  readonly anchor: { getBoundingClientRect: () => DOMRect }
  readonly side: "top" | "bottom"
  readonly source?: AssistantCitationSourceAnchor
}

/**
 * The draft's rich text, in t3code's values: marks, code, lists, quotes, links, headings, rules and task lists, and long
 * unbroken input that wraps inside the field instead of running under Send.
 */
const inputRich =
  "min-h-10.25 py-[calc((--spacing(10.25)-1lh)/2)] text-sm leading-relaxed text-foreground caret-primary whitespace-pre-wrap outline-none [&_p]:m-0 [&_p.is-editor-empty:first-child]:relative [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:absolute [&_p.is-editor-empty:first-child]:before:inset-x-0 [&_p.is-editor-empty:first-child]:before:truncate [&_p.is-editor-empty:first-child]:before:text-placeholder [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)] min-w-0 wrap-anywhere break-words [&_strong]:font-semibold [&_code]:rounded-[5px] [&_code]:bg-foreground/10 [&_code]:px-1 [&_code]:font-mono [&_code]:text-[.9em] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ol]:m-0 [&_ol]:list-decimal [&_ol]:ps-5 [&_ul]:m-0 [&_ul]:list-disc [&_ul]:ps-5 [&_li_p]:m-0 [&_blockquote]:m-0 [&_blockquote]:ps-2.5 [&_blockquote]:text-foreground/90 [&_blockquote]:shadow-[inset_2px_0_0_color-mix(in_srgb,var(--foreground)_16%,transparent)] [&_a]:text-foreground [&_a]:underline [&_a]:decoration-primary/75 [&_a]:decoration-dotted [&_a]:underline-offset-[3px] [&_:is(h1,h2,h3)]:m-0 [&_:is(h1,h2,h3)]:text-[0.9375rem] [&_:is(h1,h2,h3)]:leading-[calc(20/15)] [&_:is(h1,h2,h3)]:font-semibold [&_:is(h1,h2,h3)]:tracking-[-0.006em] [&_hr]:my-2 [&_hr]:h-px [&_hr]:border-0 [&_hr]:bg-foreground/16 [&_hr.ProseMirror-selectednode]:bg-primary [&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:ps-0 [&_li[data-checked]]:flex [&_li[data-checked]]:items-start [&_li[data-checked]]:gap-1.5 [&_li[data-checked]>label]:grid [&_li[data-checked]>label]:h-[calc(20/15*1em)] [&_li[data-checked]>label]:flex-none [&_li[data-checked]>label]:place-items-center [&_li[data-checked]>label_input]:m-0 [&_li[data-checked]>label_input]:accent-primary [&_li[data-checked]>div]:min-w-0 [&_li[data-checked]>div]:flex-1 [&_li[data-checked=true]>div]:text-muted-foreground [&_li[data-checked=true]>div]:line-through"

/** The composer on screen: which chat it drafts for, whether its draft is empty, and how to put text in it. */
let mounted: { key: () => string; isEmpty: () => boolean; fill: (text: string) => void } | undefined
/** Failed sends waiting for their chat's composer to open. */
const refills = new Map<string, string>()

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
  const hasText = text.trim().length > 0
  toast(
    stackedThreadToast({
      type: "error",
      title: "Message not sent",
      description: hasText ? "Your new draft was kept. Copy the failed message to send it again." : "Your new draft was kept.",
      timeout: Infinity,
      data: { hideCopyButton: true },
      ...(hasText ? { action: { label: "Copy message", dismiss: false, onAction: () => void writeTextToClipboard(text, { target: "the message", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy the message." }).catch(() => undefined) } } : {}),
    }),
  )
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
              <Button size="xs" variant="ghost" onClick={() => socket.reconnectNow()}>
                {current() === "offline" ? "Reconnect" : "Retry now"}
              </Button>
            }
          />
        </ComposerBannerAttachment>
      )}
    </Show>
  )
}

function Card(props: { item: Attachment; from?: DOMRect; onRemove: () => void; onRetry: () => void; onOpen: (el: HTMLElement) => void; onPointerDown: (event: PointerEvent, el: HTMLElement) => void; onHover: (el: HTMLElement | null) => void }) {
  let el!: HTMLDivElement
  const collapse = () => {
    props.onHover(null)
    el.style.pointerEvents = "none"
    props.onRemove()
  }
  const retry = (event: MouseEvent) => {
    event.stopPropagation()
    props.onRetry()
  }
  let open!: HTMLButtonElement
  const [broken, setBroken] = createSignal(false)
  const label = () => (props.item.status === "uploading" ? `${props.item.name}, uploading ${formatSize(props.item.size * props.item.progress)} of ${formatSize(props.item.size)}` : props.item.status === "failed" ? `${props.item.name}, upload failed` : `Open ${props.item.name}`)
  return (
    <div
      ref={(node) => (el = node)}
      class="group/attach relative flex h-16 flex-none items-center gap-2.5 rounded-[14px] bg-muted data-[kind=doc]:w-49 data-[kind=doc]:ps-2.5 data-[kind=doc]:pe-3 data-[kind=image]:w-16 data-[status=failed]:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--destructive)_70%,transparent)] [&[data-kind=image]_img]:size-full [&[data-kind=image]_img]:object-cover data-[kind=image]:data-[status=uploading]:[&_img]:opacity-45 cursor-grab touch-pan-x transition-[opacity,scale,box-shadow,translate] duration-200 ease-out data-dragging:z-5 data-dragging:cursor-grabbing data-dragging:scale-105 data-dragging:shadow-lg data-[kind=image]:data-[status=uploading]:after:absolute data-[kind=image]:data-[status=uploading]:after:inset-0 data-[kind=image]:data-[status=uploading]:after:bg-black/42 data-[kind=image]:data-[status=uploading]:after:content-['']"
      data-kind={props.item.preview ? "image" : "doc"}
      data-status={props.item.status}
      data-key={props.item.key}
      onPointerDown={(event) => props.onPointerDown(event, el)}
      onPointerEnter={() => props.onHover(el)}
      onPointerLeave={() => props.onHover(null)}
    >
      <Pressable ref={open} class="flex size-full min-w-0 flex-col items-start justify-center gap-0.5 overflow-hidden rounded-[inherit] text-left aria-disabled:cursor-progress" aria-label={label()} aria-disabled={props.item.fileId ? undefined : "true"} onClick={() => props.item.fileId && props.onOpen(open)}>
        <Show
          when={props.item.preview}
          fallback={
            <>
              <span class="flex w-full min-w-0 items-center gap-2 text-sm text-foreground">
                <PierreEntryIcon pathValue={props.item.name} />
                <b class="min-w-0 flex-1 truncate font-normal">{props.item.name}</b>
              </span>
              <span class={"block w-full truncate text-xs text-secondary-label tabular-nums group-data-[status=failed]/attach:text-destructive-foreground" + (props.item.status === "reading" || props.item.status === "converting" ? " live-tool-shine" : "")}>
                {props.item.status === "failed" ? (props.item.error ?? "Upload failed") : props.item.status === "uploading" ? `${formatSize(props.item.size * props.item.progress)} of ${formatSize(props.item.size)}` : props.item.status === "converting" ? "Converting to JPEG" : props.item.status === "reading" ? readingLabel(props.item.name) : (props.item.meta ?? formatSize(props.item.size))}
              </span>
              <span class="absolute right-2 bottom-1.5 rounded bg-background/85 px-1 text-3xs text-foreground uppercase">{extension(props.item.name)}</span>
            </>
          }
        >
          {(src) => (
            <Show when={!broken()} fallback={<MediaBroken />}>
              <img src={src()} alt="" draggable={false} onError={() => setBroken(true)} />
            </Show>
          )}
        </Show>
      </Pressable>
      <Show when={props.item.status === "failed"}>
        <Pressable class="absolute right-2 bottom-1.5 z-1 h-5.5 rounded-full group-data-[kind=image]/attach:inset-0 group-data-[kind=image]/attach:m-auto group-data-[kind=image]/attach:w-max bg-foreground/16 px-2 text-xs font-semibold text-foreground" onPointerDown={(event) => event.stopPropagation()} onClick={retry}>
          Retry
        </Pressable>
      </Show>
      <Show when={props.item.status === "uploading"}>
        <span class="pointer-events-none absolute inset-x-2 bottom-1.5 h-0.5 overflow-hidden rounded-full bg-foreground/8 after:absolute after:inset-0 after:origin-left after:scale-x-(--upload-share) after:rounded-[inherit] after:bg-foreground/70 after:transition-transform after:duration-150 after:content-['']" aria-hidden="true" style={{ "--upload-share": String(props.item.progress) }} />
      </Show>
      <Pressable class="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-black/78 text-foreground opacity-0 shadow-[0_2px_6px_rgb(0_0_0/40%)] group-data-[status=failed]/attach:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 pointer-fine:group-hover/attach:opacity-100" aria-label={`Remove ${props.item.name}`} onPointerDown={(event) => event.stopPropagation()} onClick={collapse}>
        <Icon class="size-3" name="x" />
      </Pressable>
    </div>
  )
}

/** The tray's hover card (TDS PxHover, files): a bigger look at the file after hover intent. */
function Preview(props: { item: Attachment; left: number; bottom: number }) {
  return (
    <div class="pointer-events-none absolute z-40 flex w-70 origin-bottom-left flex-col gap-2.5 rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg/5 transition-[opacity,scale,translate] duration-150 ease-out starting:translate-y-1 starting:scale-96 starting:opacity-0" data-material="solid" aria-hidden="true" style={{ left: `${props.left}px`, bottom: `${props.bottom}px` }}>
      <Show when={props.item.preview}>{(src) => <img class="block h-40 w-full rounded-lg object-cover" src={src()} alt="" draggable={false} />}</Show>
      <div class="flex min-w-0 items-center gap-2.5">
        <Show when={!props.item.preview}>
          <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background/60">
            <PierreEntryIcon pathValue={props.item.name} />
          </span>
        </Show>
        <span class="min-w-0 flex-1">
          <b class="block truncate text-sm font-medium">{props.item.name}</b>
          <span class="block text-xs text-muted-foreground tabular-nums">{props.item.status === "failed" ? props.item.error : (props.item.meta ?? formatSize(props.item.size))}</span>
        </span>
      </div>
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

/** The typed part of a label, brightened (TDS ChipSystem menu). */
const marked = (label: string, query: string) => {
  const at = query ? label.toLowerCase().indexOf(query.toLowerCase()) : -1
  return at < 0 ? label : [label.slice(0, at), <mark>{label.slice(at, at + query.length)}</mark>, label.slice(at + query.length)]
}

const commands = [
  { key: "new", label: "new", hint: "Start a new chat", icon: "note-pencil" },
  { key: "files", label: "files", hint: "Add photos and files", icon: "paperclip" },
  { key: "paste", label: "paste", hint: "Paste from clipboard", icon: "clipboard-text" },
  { key: "shortcuts", label: "shortcuts", hint: "Keyboard shortcuts", icon: "keyboard" },
] as const

const apps = [
  { key: "drive", label: "Google Drive", icon: "google-drive-logo" },
  { key: "github", label: "GitHub", icon: "github-logo" },
  { key: "notion", label: "Notion", icon: "notion-logo" },
] as const

const drafts = new Map<string, JSONContent>()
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

export function Composer(props: { draftKey: string; channel?: string; working: boolean; attachments: Attachments; onSend: (text: string) => void; onStop: () => void }) {
  const navigate = useNavigate()
  const [empty, setEmpty] = createSignal(true)
  const [length, setLength] = createSignal(0)
  const [plusOpen, setPlusOpen] = createSignal(false)
  const [held, setHeld] = createSignal(false)
  const [trigger, setTrigger] = createSignal<Trigger | null>(null)
  const [active, setActive] = createSignal(0)
  const [caret, setCaret] = createSignal({ left: 0, bottom: 0 })
  const [preview, setPreview] = createSignal<{ key: string; left: number; bottom: number } | null>(null)
  const [glide, setGlide] = createSignal({ top: 0, height: 0 })
  let picker!: HTMLInputElement
  createHotkey(appHotkeys["composer.attach"], () => picker.click())
  let wrap!: HTMLDivElement
  /** Prompt history (t3code): -1 is the draft; 0 the newest message you sent here. */
  let recall = -1
  let stash = ""
  let recalled = ""
  let recalling = false
  /** The column pads to the composer's live height; a transcript pinned at its end follows in the same frame (its own observer would run a frame late). */
  const reserve = new ResizeObserver(([entry]) => {
    if (field && "sheet" in field.dataset) return
    const section = wrap.parentElement
    const scroller = section?.querySelector<HTMLElement>("[data-timeline-viewport]:not([data-kept])")
    const pinned = !!scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= behavior.columnBottomPx
    section?.style.setProperty("--composer-reserve", `${Math.ceil(entry!.borderBoxSize[0]!.blockSize)}px`)
    if (pinned) scroller.scrollTop = scroller.scrollHeight
  })
  onSettled(() => reserve.observe(wrap))
  /**
   * t3code's type-to-focus (composerFocusRedirect.ts shouldTypeToFocusComposer, useChatShortcuts'
   * insertTextAtEnd): a printable key typed anywhere in the chat lands at the end of the composer.
   */
  const typeToFocus = (event: KeyboardEvent) => {
    if (!shouldTypeToFocusComposer(event) || !wrap.isConnected) return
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

  /** t3code's AssistantCitationChip comment editor: one citation's comment, edited in a popover on its words or its chip. */
  const [commenting, setCommenting] = createSignal<Commenting>()
  let draftComment: string | null = null
  let tint: (() => void) | undefined
  const citationAt = (pos: number) => {
    const node = editor?.state.doc.nodeAt(pos)
    return node?.type.name === "citation" ? parseAssistantCitationHref(String(node.attrs.href)) : null
  }
  const openComment = (next: Commenting) => {
    tint?.()
    draftComment = null
    const anchor = next.source ?? findAssistantCitationSourceAnchor(document, next.citation)
    tint = anchor ? observeAssistantCitationCommentSource({ anchor, citation: next.citation, onUnavailable: () => undefined }) : undefined
    setCommenting(next)
  }
  const closeComment = () => {
    tint?.()
    tint = undefined
    setCommenting(undefined)
    editor?.commands.focus()
  }
  const saveComment = (comment: string) => {
    const at = untrack(commenting)
    if (!editor || !at || !citationAt(at.pos)) return closeComment()
    const href = formatAssistantCitationHref(withAssistantCitationComment(at.citation, comment))
    editor.view.dispatch(editor.state.tr.setNodeMarkup(at.pos, undefined, { href }))
    closeComment()
  }
  const onCite = (event: Event) => {
    const { sessionId, citation, sourceAnchor } = (event as CustomEvent<{ sessionId: string; citation: AssistantCitation; sourceAnchor: AssistantCitationSourceAnchor }>).detail
    if (sessionId !== key || !editor) return
    const pos = editor.state.selection.from
    editor.chain().insertContentAt(pos, [{ type: "citation", attrs: { href: formatAssistantCitationHref(citation) } }, { type: "text", text: " " }]).run()
    openComment({ pos, citation, anchor: { getBoundingClientRect: sourceRect(sourceAnchor) }, side: "bottom", source: sourceAnchor })
  }
  addEventListener("tock:composer-cite", onCite)
  onCleanup(() => (removeEventListener("tock:composer-cite", onCite), tint?.()))
  /** The chip's pencil opens its comment editor; its words go to the cited response. */
  const onChipPress = (event: MouseEvent) => {
    const chip = (event.target as Element | null)?.closest<HTMLElement>("[data-assistant-citation-chip]")
    if (!chip || !editor) return
    const citation = parseAssistantCitationHref(chip.dataset.href ?? "")
    if (!citation) return
    event.preventDefault()
    if (!(event.target as Element).closest("[data-citation-comment-trigger]")) return void openCitation(citation)
    const pos = editor.view.posAtDOM(chip, 0)
    const at = citationAt(pos) ? pos : pos - 1
    openComment({ pos: at, citation, anchor: chip, side: "top" })
  }
  let list: HTMLDivElement | undefined
  let editorEl: HTMLDivElement | undefined
  let tray: HTMLDivElement | undefined
  const blank = () => empty() && props.attachments.items().length === 0
  const pending = () => props.attachments.items().filter((item) => item.status === "converting" || item.status === "uploading" || item.status === "reading")
  const failed = () => props.attachments.items().filter((item) => item.status === "failed")
  const tooLong = () => length() > limits["prompt-chars"]
  const [height, setHeight] = createSignal<number>(C.height)
  let editor: Editor | undefined
  let kit: Kit | undefined
  let shell: HTMLDivElement | undefined
  let loading: Promise<void> | undefined
  let queued: "line" | "send" | null = null
  let field!: HTMLDivElement
  const [sheet, setSheet] = createSignal(false)
  const reach = () => field.getBoundingClientRect().bottom - (wrap.parentElement?.getBoundingClientRect().top ?? 0) - C.header - C.sheetTop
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
  let hoverTimer: ReturnType<typeof setTimeout> | undefined
  let key = ""
  let teardown = () => {}
  const stop = () => props.working && blank()
  const add = (files: Iterable<File>) => attach(props.attachments, files, wrap.querySelector("[data-composer-plus]")?.getBoundingClientRect())

  const save = (forKey: string) => {
    clearTimeout(saveTimer)
    if (!editor || !forKey) return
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
    setLength(editor.getText().length)
  }

  const load = (content: JSONContent | undefined) => {
    if (!editor) return
    const doc = content ? editor.schema.nodeFromJSON(content) : editor.schema.topNodeType.createAndFill()!
    editor.view.updateState(kit!.EditorState.create({ doc, plugins: editor.state.plugins }))
    setTrigger(null)
    sync()
  }

  const restore = (forKey: string) => {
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
      return
    }
    const broken = untrack(failed)
    if (broken.length > 0) {
      // The reason docks in the composer.
      noteComposer(broken.length > 1 ? `Fix or remove ${broken.length} files, then send again` : `Fix or remove ${broken[0]!.name}, then send again`)
      return
    }
    const waiting = untrack(pending)
    if (waiting.length > 0) {
      setHeld(true)
      return
    }
    setHeld(false)
    setPreview(null)
    props.onSend(withFiles(text(), props.attachments.files()))
    props.attachments.clear()
    load(undefined)
    save(key)
    if (untrack(sheet)) expand(false)
    editor.view.focus()
  }

  createEffect(
    () => held() && pending().length === 0,
    (ready) => {
      if (ready) untrack(submit)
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
    // The owner's real files from the server, this chat's first, then newest.
    const files = untrack(fileList)
      .filter((file) => hit(file.name))
      .sort((a, b) => Number(b.sessionId === props.draftKey) - Number(a.sessionId === props.draftKey))
      .map((file) => [file.id, file.name] as const)
    return [
      ...Object.keys(HELPERS).filter(hit).map((key) => item("helper", key, "helper")),
      ...[...files].filter(([, name]) => hit(name)).slice(0, limit).map(([id, name]) => item("file", `${id}/${name}`, extension(name).toLowerCase())),
      ...Object.entries(APPS).filter(([key, entry]) => hit(entry.label) || hit(key)).map(([key]) => item("app", key, "app")),
    ]
  })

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

  function runCommand(command: string) {
    clearTrigger()
    if (command === "new") navigate(`/t/${newThreadId()}`)
    if (command === "files") picker.click()
    if (command === "paste") void plus("clipboard")
    if (command === "shortcuts") setShortcutsOpen(true)
  }

  const watchTrigger = () => {
    if (!editor) return
    const next = triggerAt(editor.view)
    const before = untrack(trigger)
    if (!next || before?.from !== next.from || before.query !== next.query) setActive(0)
    setTrigger(next)
    if (!next) return
    const at = editor.view.coordsAtPos(next.from)
    const host = wrap.getBoundingClientRect()
    setCaret({ left: at.left - host.left, bottom: host.bottom - at.top + C.menuOffset })
  }

  const longPaste = (value: string) => {
    const lines = value.split("\n").length
    if (lines <= limits["paste-lines"]) return false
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

  const hover = (key: string, el: HTMLElement | null) => {
    clearTimeout(hoverTimer)
    if (!el || drag) return setPreview(null)
    hoverTimer = setTimeout(() => {
      const box = el.getBoundingClientRect()
      const host = wrap.getBoundingClientRect()
      setPreview({ key, left: Math.max(0, Math.min(box.left - host.left, host.width - C.hoverCard)), bottom: host.bottom - box.top + C.menuOffset * 2 })
    }, C.previewOpenMs)
  }

  let drag: { key: string; el: HTMLElement; x: number; from: number; to: number; moved: boolean; cards: HTMLElement[]; centers: number[] } | null = null
  const grab = (event: PointerEvent, key: string, el: HTMLElement) => {
    if (event.button !== 0 || !tray) return
    const cards = [...tray.querySelectorAll<HTMLElement>("[data-key]")]
    drag = { key, el, x: event.clientX, from: cards.indexOf(el), to: cards.indexOf(el), moved: false, cards, centers: cards.map((card) => card.getBoundingClientRect().left + card.offsetWidth / 2) }
  }
  const dragMove = (event: PointerEvent) => {
    if (!drag) return
    const dx = event.clientX - drag.x
    if (!drag.moved && Math.abs(dx) < C.dragSlop) return
    if (!drag.moved) {
      drag.moved = true
      drag.el.dataset.dragging = ""
      clearTimeout(hoverTimer)
      setPreview(null)
    }
    drag.el.style.translate = `${dx}px 0`
    const center = drag.centers[drag.from]! + dx
    const to = drag.centers.filter((other, index) => index !== drag!.from && other < center).length
    drag.to = to
    const shift = drag.el.offsetWidth + C.cardGap
    drag.cards.forEach((card, index) => {
      if (card === drag!.el) return
      const moves = drag!.from < index && index <= to ? -shift : to <= index && index < drag!.from ? shift : 0
      card.style.translate = moves ? `${moves}px 0` : ""
    })
  }
  const drop = () => {
    if (!drag) return
    const done = drag
    drag = null
    if (!done.moved) return
    addEventListener("click", (event) => (event.stopPropagation(), event.preventDefault()), { capture: true, once: true })
    for (const card of done.cards) {
      card.style.transition = "none"
      card.style.translate = ""
      delete card.dataset.dragging
    }
    props.attachments.move(done.key, done.to)
    requestAnimationFrame(() => {
      for (const card of done.cards) card.style.transition = ""
    })
  }

  createEffect(
    () => [active(), suggestions().length] as const,
    ([index]) => {
      const row = list?.querySelectorAll<HTMLElement>("[role=option]")[index]
      if (row) setGlide({ top: row.offsetTop, height: row.offsetHeight })
    },
  )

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
    const { Editor, StarterKit, Markdown, Placeholder, Mention, Citation, MentionSource, CodeHighlight, CodeExit, RichTextExtensions, backspaceMention, linkSelection, exitCodeBlockOnClosingFence, convertCodeFenceOnEnter, splitOrLiftListItem } = kit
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
        Citation,
        MentionSource,
        CodeHighlight,
        CodeExit,
        Placeholder.configure({ placeholder: () => (props.channel ? `Message #${props.channel}` : "Message toast") }),
      ],
      editorProps: {
        handlePaste: (_view, event) => {
          const files = [...(event.clipboardData?.files ?? [])]
          if (files.length > 0) {
            add(files)
            return true
          }
          const value = event.clipboardData?.getData("text/plain") ?? ""
          if (longPaste(value) || pasteLink(value)) return true
          const html = event.clipboardData?.getData("text/html") ?? ""
          if (!html) return pasteMarkdown(value)
          if (!STRUCTURED_HTML.test(html)) return false
          // The clipboard port is big and paste is a user-time action: it loads with the markdown chunk, not first paint.
          void import("@tock/client/timeline/markdown-clipboard").then(
            (module) => pasteMarkdown(module.serializeRenderedMarkdownFragment(new DOMParser().parseFromString(html, "text/html").body)),
            () => pasteMarkdown(value),
          )
          return true
        },
        attributes: { class: inputRich, role: "textbox", "aria-multiline": "true", "aria-label": "Message toast", enterkeyhint: "send" },
        handleKeyDown: (view, event) => {
          // t3code's prompt history: Up in an empty composer (or while stepping through history) brings back what you
          // sent in this chat, newest first; Down steps forward and past the newest back to the draft you had.
          if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && !untrack(trigger)) {
            const sent = untrack(() => sentPrompts(props.draftKey))
            const browsing = recall >= 0
            const atEdge = event.key === "ArrowUp" ? view.state.selection.from <= 1 : view.state.selection.to >= view.state.doc.content.size - 1
            // While stepping through history nothing has been typed (typing leaves it), so Up and Down keep stepping.
            if (sent.length && (browsing || (atEdge && event.key === "ArrowUp" && editor?.isEmpty))) {
              const next = event.key === "ArrowUp" ? Math.min(recall + 1, sent.length - 1) : recall - 1
              if (next === recall) return false
              event.preventDefault()
              if (recall < 0) stash = editor?.getMarkdown() ?? ""
              recall = next
              const text = next < 0 ? stash : sent[next]!
              // The update this fires runs inside run(), so the text it should recognise is set first.
              recalling = true
              editor?.chain().setContent(text, { emitUpdate: true }).focus("end").run()
              recalling = false
              recalled = editor?.getMarkdown() ?? text
              return true
            }
          }
          const list = untrack(suggestions)
          if (untrack(trigger) && list.length > 0) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault()
              setActive((index) => (index + (event.key === "ArrowDown" ? 1 : list.length - 1)) % list.length)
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
        if (recall >= 0 && !recalling && next.getMarkdown() !== recalled) recall = -1
        if (transaction.docChanged && linkTyped(next.view)) return
        if (untrack(held)) setHeld(false)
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
    if (focused) editor.commands.focus(1 + caret)
    if (replay === "line") editor.commands.splitBlock()
    if (replay === "send") submit()
  }

  let observer: ResizeObserver | undefined
  const mount = (element: HTMLDivElement) => {
    editorEl = element
    element.addEventListener("mousedown", onChipPress)
    observer = new ResizeObserver(() => setHeight(Math.min((element.firstElementChild as HTMLElement | null)?.offsetHeight ?? element.scrollHeight, C.max)))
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
    window.addEventListener("pointermove", dragMove)
    window.addEventListener("pointerup", drop)
    window.addEventListener("pointercancel", drop)
    teardown = () => {
      observer?.disconnect()
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", outside)
      window.removeEventListener("pointermove", dragMove)
      window.removeEventListener("pointerup", drop)
      window.removeEventListener("pointercancel", drop)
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
    clearTimeout(hoverTimer)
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

  const heldLabel = () => {
    const waiting = pending()
    return waiting.length > 1 ? `Sending when ${waiting.length} files finish` : `Sending when ${waiting[0]?.name ?? "the file"} finishes`
  }
  const previewed = () => {
    const current = preview()
    const item = current && props.attachments.items().find((entry) => entry.key === current.key)
    return item && current ? { item, left: current.left, bottom: current.bottom } : null
  }

  return (
    <div ref={wrap} data-composer-wrap="" class="group/composer pointer-events-none absolute inset-x-0 bottom-0 z-4 mx-auto *:pointer-events-auto w-[calc(100%-2.5rem)] px-0 in-data-narrow:px-3 max-w-(--chat-content-max-width) pb-[calc(--spacing(3.5)+env(safe-area-inset-bottom,0px))] [--chat-composer-drawer-inset:1.375rem] [--chat-composer-glass-surface:var(--card)] [--chat-composer-outline:rgb(0_0_0/8%)] dark:[--chat-composer-glass-surface:var(--surface-raised)] dark:[--chat-composer-highlight:rgb(255_255_255/3%)] dark:[--chat-composer-outline:color-mix(in_srgb,var(--color-white)_5%,transparent)] [&_:focus:not(:focus-visible)]:outline-none">
      <div ref={veil} class="dialog-backdrop pointer-events-none invisible fixed inset-0 -z-1 opacity-0 [contain:strict] group-has-data-sheet/composer:visible group-has-data-sheet/composer:opacity-100" aria-hidden="true" />
      <Show when={trigger() && suggestions().length > 0}>
        <SuggestList ref={(el) => (list = el)} class={cn(menuPopupClass, menuViewportClass, "absolute z-40 w-70 flex-col origin-[--spacing(3.5)_100%]")} data-suggest="" kind={trigger()?.char === "/" ? "command" : "mention"} label={trigger()?.char === "@" ? "Mention a helper, file or app" : trigger()?.char === "#" ? "Mention a channel" : "Skills and commands"} style={{ left: 0, transform: `translateX(${caret().left}px)`, bottom: `${caret().bottom}px` }}>
          <span class="pointer-events-none absolute inset-x-1.25 top-0 z-0 rounded-sm bg-accent transition-[translate,height] duration-150 ease-out" aria-hidden="true" style={{ translate: `0 ${glide().top}px`, height: `${glide().height}px` }} />
          <For each={suggestions()} keyed={(item) => item.key}>
            {(item, index) => (
              <>
              <Show when={item().group !== undefined && item().group !== suggestions()[index() - 1]?.group}>
                <span class="block truncate px-2 py-1.5 text-xs font-medium text-muted-foreground">{item().group}</span>
              </Show>
              <SuggestOption class={menuItemClass + " relative z-1 data-highlighted:bg-transparent"} active={index() === active()} onHover={() => void setActive(index())} onPick={() => item().run()}>
                <span class="flex size-4 shrink-0 items-center justify-center text-secondary-label">
                  <Show when={item().view} fallback={<Icon class="size-4" name={item().icon ?? "command"} />}>{(view) => <LeadOnly view={view()} />}</Show>
                </span>
                <span class={"min-w-0 truncate font-sans text-xs font-medium" + (trigger()?.char === "/" ? " max-w-[45%] shrink-0" : " flex-1")}>{marked(item().label, trigger()?.query ?? "")}</span>
                <Show when={item().meta}>
                  <span class={"min-w-0 truncate text-left text-xs text-secondary-label" + (trigger()?.char === "/" ? " flex-1" : " flex-none")}>{item().meta}</span>
                </Show>
              </SuggestOption>
              </>
            )}
          </For>
        </SuggestList>
      </Show>
      <Show when={previewed()}>{(current) => <Preview item={current().item} left={current().left} bottom={current().bottom} />}</Show>
      <Show when={held() && pending().length > 0}>
        <div data-held="" class="mx-auto mb-2 flex w-fit max-w-full items-center gap-2 rounded-full py-1.5 ps-3 pe-1.5 text-xs text-muted-foreground dropdown-glass shadow-lg/5 [&_b]:truncate [&_b]:font-medium [&_b]:text-foreground" role="status" aria-live="polite">
          <span class="inline-block size-3 shrink-0 rounded-full border-[1.5px] border-current border-e-transparent text-info motion-safe:animate-spin" aria-hidden="true" />
          <b>{heldLabel()}</b>
          <span>Edit or press Esc to cancel</span>
          <Pressable class="h-5 rounded-full bg-foreground/10 px-2.5 font-medium text-foreground" onMouseDown={(e) => e.preventDefault()} onClick={() => setHeld(false)}>
            Cancel
          </Pressable>
        </div>
      </Show>
      <Show when={tooLong()}>
        <p class="mb-2 text-xs text-destructive-foreground" role="alert">
          {(length() - limits["prompt-chars"]).toLocaleString()} characters over the limit. Attach long text as a file instead.
        </p>
      </Show>
      <Show when={note()}>
        {(current) => (
          <p class="mb-2 text-xs text-destructive-foreground data-[tone=mono]:text-muted-foreground" data-tone={current().tone} role="status">
            {current().text}
          </p>
        )}
      </Show>
      <Popover
        open={commenting() !== undefined}
        modal={false}
        onOpenChange={(open, details) => {
          if (open) return
          const at = untrack(commenting)
          const dismissal = resolveAssistantCitationCommentDismissal({ reason: details.reason, draft: draftComment, savedComment: at?.citation.comment })
          if (dismissal.kind === "keep-open") return details.cancel()
          if (dismissal.kind === "commit") return saveComment(dismissal.comment)
          closeComment()
        }}
      >
        <PopoverContent anchor={commenting()?.anchor} side={commenting()?.side ?? "top"} align="end" initialFocus="textarea" finalFocus="none" aria-label="Edit citation comment" class="w-80 py-2 px-3" onPointerDown={(event: PointerEvent) => event.stopPropagation()}>
          <Show when={commenting()} keyed={false}>
            {(at) => (
              <CitationCommentEditor
                comment={at().citation.comment}
                onDraftChange={(comment) => (draftComment = comment)}
                onSubmit={saveComment}
                onSubmitAndSend={(comment) => (saveComment(comment), submit())}
                onCancel={closeComment}
              />
            )}
          </Show>
        </PopoverContent>
      </Popover>
      <ConnectionNotice />
      <QuotePreview sessionId={props.draftKey} />
      <form class="group/row relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-0 [grid-template-areas:'field_field'_'plus_.']" onSubmit={(e) => (e.preventDefault(), submit())}>
        <FilePicker ref={(el) => (picker = el)} multiple onFiles={add} />
        <Menu open={plusOpen()} onOpenChange={(next) => setPlusOpen(next)} onAction={(value) => void plus(String(value))}>
          <TooltipLabel
            label="Add"
            render={(trigger) => (
              <MenuTrigger {...trigger} data-composer-plus="" class="group/plus grid flex-none place-items-center mt-2 ml-1 size-7.5 rounded-lg bg-transparent text-muted-foreground shadow-none [grid-area:plus] aria-expanded:text-foreground pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground active:scale-[0.97]" aria-label="Add">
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
            <MenuSeparator />
            <MenuSub>
              <MenuSubTrigger>
                <Icon name="plug" />
                <MenuItemLabel>From an App</MenuItemLabel>
              </MenuSubTrigger>
              <MenuSubContent>
                <For each={apps} keyed={(entry) => entry.key}>
                  {(entry) => (
                    <MenuItem value={entry().key} disabled>
                      <Icon name={entry().icon} />
                      <MenuItemLabel>{entry().label}</MenuItemLabel>
                      <MenuItemDetail class="text-xs">Soon</MenuItemDetail>
                    </MenuItem>
                  )}
                </For>
              </MenuSubContent>
            </MenuSub>
          </MenuContent>
        </Menu>
        <Pressable class="absolute -top-4.25 left-1/2 z-2 grid h-6 w-15 -translate-x-1/2 cursor-ns-resize touch-none place-items-center opacity-0 transition-opacity duration-150 ease-out group-has-data-sheet/row:opacity-100 group-has-data-tall/row:opacity-100 focus-visible:opacity-100 pointer-fine:group-hover/row:opacity-100 before:h-1 before:w-9 before:rounded-full before:bg-foreground/16 before:content-[''] hover:before:bg-foreground/20 active:before:scale-[0.97]" aria-label={sheet() ? "Collapse composer" : "Expand composer"} aria-expanded={sheet() ? "true" : "false"} onClick={() => expand(!untrack(sheet))} />
        <div ref={mountField} class="group/field relative isolate flex min-w-0 flex-col items-stretch justify-end overflow-hidden rounded-2xl shadow-composer [grid-area:field] transition-[background-color,box-shadow] duration-150 ease-out before:pointer-events-none before:absolute before:inset-0 before:-z-1 before:rounded-[inherit] before:bg-(--chat-composer-glass-surface)/(--glass-opacity) before:backdrop-blur-(--glass-blur) before:backdrop-saturate-(--glass-saturation) not-supports-[((backdrop-filter:blur(1px))_or_(-webkit-backdrop-filter:blur(1px)))]:before:bg-(--chat-composer-glass-surface) after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-(--chat-composer-outline) data-invalid:after:border-destructive/70 data-sheet:h-(--sheet-to)! data-settling:transition-none! dark:shadow-none dark:after:inset-shadow-2xs dark:after:inset-shadow-(color:--chat-composer-highlight)" data-invalid={tooLong() ? "" : undefined} data-tall={height() > C.height || props.attachments.items().length > 0 ? "" : undefined} style={{ height: `${height() + (props.attachments.items().length > 0 ? C.attachTray : 0)}px` }}>
          <Show when={props.attachments.items().length > 0}>
            <div ref={(el) => ((tray = el), 0)} class="flex h-33 flex-none gap-2 overflow-x-auto pe-2.5 pb-0.5 [scrollbar-width:none] ps-3 [mask:linear-gradient(90deg,transparent,black_--spacing(3),black_calc(100%-(--spacing(3))),transparent)]" data-edge-fade="x">
              <For each={props.attachments.items()} keyed={(item) => item.key}>
                {(item) => (
                  <Card
                    item={item()}
                    from={props.attachments.origin(item().key)}
                    onRemove={() => props.attachments.remove(item().key)}
                    onRetry={() => props.attachments.retry(item().key)}
                    onOpen={(el) => {
                      const ready = props.attachments.items().filter((entry) => entry.fileId)
                      openLightbox(ready.map((entry) => ({ id: entry.fileId!, name: entry.name })), ready.findIndex((entry) => entry.key === item().key), el)
                    }}
                    onPointerDown={(event, el) => grab(event, item().key, el)}
                    onHover={(el) => hover(item().key, el)}
                  />
                )}
              </For>
            </div>
          </Show>
          <div class="flex min-w-0 flex-1 items-end ps-3.25 pe-13 group-data-sheet/field:min-h-0 group-data-sheet/field:items-stretch group-data-sheet/field:pt-6">
            <div ref={mount} class="[scrollbar-width:none] [&::-webkit-scrollbar]:hidden min-w-0 flex-1 cursor-text overflow-y-auto max-h-35 group-data-sheet/field:max-h-none" data-edge-fade="y" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), focusField())}>
              <div
                ref={(el) => (shell = el)}
                class={"relative wrap-break-word whitespace-break-spaces [font-feature-settings:'liga'_0] [font-variant-ligatures:none] " + inputRich}
                data-shell=""
                contenteditable="plaintext-only"
                role="textbox"
                aria-multiline="true"
                aria-label="Message toast"
                enterkeyhint="send"
                onFocus={() => boot()}
                onInput={(event) => {
                  const value = event.currentTarget.textContent ?? ""
                  event.currentTarget.firstElementChild?.classList.toggle("is-editor-empty", value === "")
                  setEmpty(value.trim() === "")
                  setLength(value.length)
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.isComposing) return
                  event.preventDefault()
                  queued = event.shiftKey ? "line" : "send"
                  boot()
                }}
              >
                <p class="is-empty is-editor-empty" data-placeholder="Message toast">
                  <br />
                </p>
              </div>
            </div>
          </div>
        </div>
        <TooltipLabel
          label={stop() ? "Stop" : held() ? "Sending when files finish" : "Send"}
          render={(trigger) => (
            <Pressable {...trigger} type="submit" class="grid flex-none place-items-center z-1 size-10.25 self-end justify-self-end rounded-[10px] bg-transparent text-foreground/90 shadow-none [grid-area:field] active:scale-[0.97] data-empty:text-muted-foreground data-held:text-info data-stop:bg-transparent data-stop:text-destructive pointer-fine:[&:not([data-empty])]:hover:text-foreground" onClick={(event) => stop() && (event.preventDefault(), event.detail <= 1 && props.onStop())} data-empty={(blank() || tooLong()) && !stop() ? "" : undefined} data-held={held() ? "" : undefined} data-stop={stop() ? "" : undefined} aria-label={stop() ? "Stop" : held() ? "Sending when files finish" : "Send"}>
              <Icon class="size-5" name={stop() ? "stop" : "arrow-elbow-down-left"} />
            </Pressable>
          )}
        />
      </form>
    </div>
  )
}
