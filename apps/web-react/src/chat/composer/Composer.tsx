import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react"
import { CodeHighlightNode, CodeNode } from "@lexical/code"
import { AutoLinkNode, LinkNode } from "@lexical/link"
import { ListItemNode, ListNode } from "@lexical/list"
import { CHECK_LIST, TRANSFORMERS } from "@lexical/markdown"
import { CheckListPlugin } from "@lexical/react/LexicalCheckListPlugin"
import { LexicalComposer, type InitialConfigType } from "@lexical/react/LexicalComposer"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { ContentEditable } from "@lexical/react/LexicalContentEditable"
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary"
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin"
import { LinkPlugin } from "@lexical/react/LexicalLinkPlugin"
import { ListPlugin } from "@lexical/react/LexicalListPlugin"
import { MarkdownShortcutPlugin } from "@lexical/react/LexicalMarkdownShortcutPlugin"
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin"
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin"
import { HeadingNode, QuoteNode } from "@lexical/rich-text"
import {
  buildComposerPromptHistoryEntries,
  stepComposerPromptHistory,
  type ComposerPromptHistoryEntry,
  type ComposerPromptHistoryMessage,
  type ComposerPromptHistoryPosition,
} from "@tock/client/chat/composerPromptHistory"
import {
  fileParts,
  MAIN_THREAD_ID,
  splitMentions,
  type EntryRecord,
  type MentionKind,
} from "@tock/protocol"
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  COMMAND_PRIORITY_NORMAL,
  FORMAT_TEXT_COMMAND,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_DOWN_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  PASTE_COMMAND,
  type EditorState,
  type LexicalNode,
} from "lexical"
import {
  ArrowUp,
  AtSign,
  CornerUpLeft,
  Loader2,
  Paperclip,
  Plus,
  Square,
  WifiOff,
} from "lucide-react"
import { clearQuote, excerpt, quoteFor, useQuote, withQuote } from "~/chat/quote"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "~/components/ui"
import { splitPageData } from "~/lib/page-data-codec"
import { cn } from "~/lib/utils"
import {
  abortThread,
  pushAppToast,
  sendMessage,
  titleOf,
  useAppStore,
  useConnection,
  useSessionById,
  useThreadLive,
} from "~/state/app-store"
import { useWorkspaceStore } from "~/state/workspace-store"
import {
  AttachmentStrip,
  extractClipboardFiles,
  extractDroppedFiles,
  useComposerAttachments,
} from "./AttachmentStrip"
import { AutoLinkChipPlugin, linkHref, PROGRAMMATIC_EDIT_TAG } from "./AutoLinkChipPlugin"
import { $createMentionNode, MentionNode } from "./MentionNode"
import { MentionPlugin } from "./MentionPlugin"
import { PageDataChip } from "./PageDataChip"
import { QueueStrip } from "./QueueStrip"
import {
  composeOutgoingText,
  hasComposerContent,
  serializeEditorState,
  serializeLexicalState,
} from "./serializer"

const COMPOSER_NODES = [
  HeadingNode,
  QuoteNode,
  ListNode,
  ListItemNode,
  CodeNode,
  CodeHighlightNode,
  LinkNode,
  AutoLinkNode,
  MentionNode,
]

const COMPOSER_MARKDOWN_TRANSFORMERS = [CHECK_LIST, ...TRANSFORMERS]

const COMPOSER_THEME = {
  paragraph: "m-0",
  heading: {
    h1: "m-0 text-base font-semibold leading-snug text-primary",
    h2: "m-0 text-base font-semibold leading-snug text-primary",
    h3: "m-0 text-footnote font-semibold leading-snug text-primary",
  },
  quote: "m-0 pl-2.5 text-secondary shadow-[inset_2px_0_0_var(--cds-fill-secondary)]",
  list: {
    ul: "m-0 list-disc pl-5",
    ol: "m-0 list-decimal pl-5",
    checklist: "m-0 list-none pl-0",
    listitem: "my-0.5",
    listitemChecked:
      "relative cursor-pointer pl-5 text-secondary line-through outline-none before:absolute before:left-0 before:top-[0.22em] before:size-3.5 before:rounded-xs before:border before:border-(--cds-fill-accent) before:bg-fill-accent before:content-[''] after:absolute after:left-[0.28rem] after:top-[0.38em] after:h-2 after:w-1 after:rotate-45 after:border-r-2 after:border-b-2 after:border-(--cds-on-primary) after:content-['']",
    listitemUnchecked:
      "relative cursor-pointer pl-5 outline-none before:absolute before:left-0 before:top-[0.22em] before:size-3.5 before:rounded-xs before:border before:border-(--cds-border-line) before:bg-surface-0 before:content-['']",
    nested: {
      listitem: "list-none",
    },
  },
  code: "my-1 block overflow-x-auto rounded-lg bg-fill-secondary/70 px-2.5 py-1.5 font-mono text-caption leading-relaxed text-primary",
  link: "text-primary underline decoration-(--cds-text-accent) decoration-dotted underline-offset-[3px]",
  text: {
    bold: "font-semibold",
    italic: "italic",
    strikethrough: "line-through",
    underline: "underline",
    code: "rounded-sm bg-fill-secondary px-1 py-px font-mono text-[0.9em] text-primary",
  },
}

const OVERLAY_SELECTORS = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-slot="menu-content"]',
  '[data-slot="popover-content"]',
  '[data-slot="dialog-content"]',
  "[data-sheet]",
].join(", ")

const SINGLE_LINE_HEIGHT_PX = 48
const COMPACT_SNAP_PX = 52
const DEFAULT_EXPANDED_MAX_PX = 448

function isSafeLinkUrl(url: string): boolean {
  return linkHref(url) !== null
}

/** Extract recallable user prompts from committed transcript entries (oldest first). */
export function extractSentPromptHistory(
  entries: readonly EntryRecord[],
): ComposerPromptHistoryEntry[] {
  const messages: ComposerPromptHistoryMessage[] = []
  for (const entry of entries) {
    for (const [index, message] of (entry.model ?? []).entries()) {
      if (message.role !== "user") continue
      const rawText =
        typeof message.content === "string"
          ? message.content
          : message.content
              .flatMap((block) => (block.type === "text" ? [block.text] : []))
              .join("\n")
      messages.push({
        id: `${entry.id}:${index}`,
        role: message.role,
        text: splitPageData(rawText).text,
      })
    }
  }
  return buildComposerPromptHistoryEntries(messages)
}

function resolveHydratedMentionLabel(kind: MentionKind, value: string): string {
  if (kind === "file") {
    const { name } = fileParts(value)
    return name || value
  }
  if (kind === "channel") {
    const session = useAppStore.getState().sessions.find((entry) => entry.id === value)
    return session ? titleOf(session) : value
  }
  if (kind === "helper" || kind === "app" || kind === "date") {
    return ""
  }
  return value
}

function $isCaretOnFirstLine(): boolean {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
  const root = $getRoot()
  const firstBlock = root.getFirstChild()
  if (!firstBlock) return true
  const anchorNode = selection.anchor.getNode()
  if (anchorNode === root) return selection.anchor.offset === 0
  const topLevel = anchorNode.getTopLevelElement()
  if (topLevel !== firstBlock) return false

  if ($isTextNode(anchorNode)) {
    const textBefore = anchorNode.getTextContent().slice(0, selection.anchor.offset)
    if (textBefore.includes("\n")) return false
  }

  let cursor: LexicalNode | null = anchorNode
  while (cursor && cursor !== firstBlock) {
    let sibling = cursor.getPreviousSibling()
    while (sibling) {
      if ($isLineBreakNode(sibling) || sibling.getTextContent().includes("\n")) {
        return false
      }
      sibling = sibling.getPreviousSibling()
    }
    cursor = cursor.getParent()
  }
  return true
}

function $isCaretOnLastLine(): boolean {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
  const root = $getRoot()
  const lastBlock = root.getLastChild()
  if (!lastBlock) return true
  const anchorNode = selection.anchor.getNode()
  if (anchorNode === root) return selection.anchor.offset >= root.getChildrenSize()
  const topLevel = anchorNode.getTopLevelElement()
  if (topLevel !== lastBlock) return false

  if ($isTextNode(anchorNode)) {
    const textAfter = anchorNode.getTextContent().slice(selection.anchor.offset)
    if (textAfter.includes("\n")) return false
  }

  let cursor: LexicalNode | null = anchorNode
  while (cursor && cursor !== lastBlock) {
    let sibling = cursor.getNextSibling()
    while (sibling) {
      if ($isLineBreakNode(sibling) || sibling.getTextContent().includes("\n")) {
        return false
      }
      sibling = sibling.getNextSibling()
    }
    cursor = cursor.getParent()
  }
  return true
}

interface ComposerBridge {
  readText: () => string
  setText: (text: string) => void
  clear: () => void
  focus: () => void
  insertAtTrigger: () => void
}

function ComposerBridgePlugin({
  bridgeRef,
  menuOpenRef,
  onSubmitRef,
  onPasteFilesRef,
  onEscapeRef,
  onHistoryStepRef,
}: {
  readonly bridgeRef: RefObject<ComposerBridge | null>
  readonly menuOpenRef: RefObject<boolean>
  readonly onSubmitRef: RefObject<() => void>
  readonly onPasteFilesRef: RefObject<(files: File[]) => void>
  readonly onEscapeRef: RefObject<() => boolean>
  readonly onHistoryStepRef: RefObject<(direction: "backward" | "forward") => boolean>
}) {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    bridgeRef.current = {
      readText: () => serializeEditorState(editor),
      setText: (text: string) => {
        editor.update(
          () => {
            const root = $getRoot()
            root.clear()
            const lines = text.length > 0 ? text.split("\n") : [""]
            let lastParagraph = $createParagraphNode()
            for (const line of lines) {
              const paragraph = $createParagraphNode()
              for (const part of splitMentions(line)) {
                if (typeof part === "string") {
                  if (part.length > 0) {
                    paragraph.append($createTextNode(part))
                  }
                } else {
                  paragraph.append(
                    $createMentionNode({
                      kind: part.kind,
                      value: part.value,
                      label: resolveHydratedMentionLabel(part.kind, part.value),
                    }),
                  )
                }
              }
              root.append(paragraph)
              lastParagraph = paragraph
            }
            lastParagraph.selectEnd()
          },
          { tag: PROGRAMMATIC_EDIT_TAG, discrete: true },
        )
      },
      clear: () => {
        editor.update(
          () => {
            const root = $getRoot()
            root.clear()
            const paragraph = $createParagraphNode()
            root.append(paragraph)
            paragraph.select()
          },
          { tag: PROGRAMMATIC_EDIT_TAG },
        )
      },
      focus: () => {
        editor.focus()
      },
      insertAtTrigger: () => {
        editor.focus()
        editor.update(() => {
          let selection = $getSelection()
          if (!$isRangeSelection(selection)) {
            const root = $getRoot()
            root.selectEnd()
            selection = $getSelection()
          }
          if (!$isRangeSelection(selection)) return
          const anchorNode = selection.anchor.getNode()
          const textBefore = anchorNode.getTextContent().slice(0, selection.anchor.offset)
          const needsSpace = textBefore.length > 0 && !/[\s(]$/.test(textBefore)
          selection.insertText(needsSpace ? " @" : "@")
        })
      },
    }
    return () => {
      bridgeRef.current = null
    }
  }, [bridgeRef, editor])

  useEffect(() => {
    const unregisterFormatKeys = editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        if (event.isComposing || event.altKey) return false
        const hasMod = event.metaKey || event.ctrlKey
        if (!hasMod) return false
        const key = event.key.toLowerCase()
        if (!event.shiftKey && key === "b") {
          event.preventDefault()
          editor.dispatchCommand(FORMAT_TEXT_COMMAND, "bold")
          return true
        }
        if (!event.shiftKey && key === "i") {
          event.preventDefault()
          editor.dispatchCommand(FORMAT_TEXT_COMMAND, "italic")
          return true
        }
        if (!event.shiftKey && key === "e") {
          event.preventDefault()
          editor.dispatchCommand(FORMAT_TEXT_COMMAND, "code")
          return true
        }
        if (event.shiftKey && key === "x") {
          event.preventDefault()
          editor.dispatchCommand(FORMAT_TEXT_COMMAND, "strikethrough")
          return true
        }
        return false
      },
      COMMAND_PRIORITY_NORMAL,
    )

    const unregisterArrowUp = editor.registerCommand(
      KEY_ARROW_UP_COMMAND,
      (event) => {
        if (
          menuOpenRef.current ||
          !event ||
          event.shiftKey ||
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.isComposing
        ) {
          return false
        }
        if (!$isCaretOnFirstLine()) return false
        if (!onHistoryStepRef.current("backward")) return false
        event.preventDefault()
        return true
      },
      COMMAND_PRIORITY_LOW,
    )

    const unregisterArrowDown = editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      (event) => {
        if (
          menuOpenRef.current ||
          !event ||
          event.shiftKey ||
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.isComposing
        ) {
          return false
        }
        if (!$isCaretOnLastLine()) return false
        if (!onHistoryStepRef.current("forward")) return false
        event.preventDefault()
        return true
      },
      COMMAND_PRIORITY_LOW,
    )

    const unregisterEnter = editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => {
        if (!event || event.shiftKey || event.isComposing || menuOpenRef.current) {
          return false
        }
        event.preventDefault()
        onSubmitRef.current()
        return true
      },
      COMMAND_PRIORITY_LOW,
    )

    const unregisterEscape = editor.registerCommand(
      KEY_ESCAPE_COMMAND,
      (event) => {
        if (menuOpenRef.current) return false
        if (!onEscapeRef.current()) return false
        event?.preventDefault()
        return true
      },
      COMMAND_PRIORITY_LOW,
    )

    const unregisterPaste = editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        if (!(event instanceof ClipboardEvent)) return false
        const files = extractClipboardFiles(event.clipboardData)
        if (files.length === 0) return false
        onPasteFilesRef.current(files)
        const plain = event.clipboardData?.getData("text/plain") ?? ""
        if (!plain) {
          event.preventDefault()
          return true
        }
        return false
      },
      COMMAND_PRIORITY_HIGH,
    )

    return () => {
      unregisterFormatKeys()
      unregisterArrowUp()
      unregisterArrowDown()
      unregisterEnter()
      unregisterEscape()
      unregisterPaste()
    }
  }, [editor, menuOpenRef, onEscapeRef, onHistoryStepRef, onPasteFilesRef, onSubmitRef])

  return null
}

const ConnectionStatus = memo(function ConnectionStatus() {
  const connection = useConnection()
  if (connection === "open") return null
  const label =
    connection === "connecting"
      ? "Reconnecting…"
      : connection === "unauthorized"
        ? "Sign in required"
        : "Offline"
  return (
    <div className="mb-2 flex items-center">
      <span
        data-connection-status={connection}
        className="inline-flex items-center gap-1 rounded-full bg-warning px-2.5 py-0.5 text-caption font-medium text-warning"
      >
        <WifiOff className="size-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    </div>
  )
})

const ReplyBar = memo(function ReplyBar({
  sessionId,
  onCancel,
}: {
  readonly sessionId: string
  readonly onCancel: () => void
}) {
  const quote = useQuote(sessionId)
  if (!quote) return null
  return (
    <div
      data-reply-bar=""
      className="mb-1.5 flex min-w-0 items-center justify-between gap-2 px-1.5 text-caption text-secondary"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <CornerUpLeft className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
        <span className="min-w-0 truncate">Replying to “{excerpt(quote.text)}”</span>
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-caption font-medium text-muted transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary"
      >
        Cancel reply
      </button>
    </div>
  )
})

const ComposerSubmitActions = memo(function ComposerSubmitActions({
  sessionId,
  canSend,
  hasUploading,
}: {
  readonly sessionId: string
  readonly canSend: boolean
  readonly hasUploading: boolean
}) {
  const { runActive } = useThreadLive(sessionId)

  const handleStop = () => {
    void abortThread(sessionId)
  }

  return (
    <div className="relative z-1 my-2 me-2 flex items-center gap-1.5 justify-self-end [grid-area:send]">
      {runActive ? (
        <>
          {canSend ? (
            <button
              type="submit"
              disabled={hasUploading}
              aria-label="Queue follow-up message"
              title="Queue follow-up (Enter)"
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-fill-primary text-on-primary transition-colors duration-fast hover:bg-fill-primary-hover disabled:pointer-events-none disabled:bg-fill-disabled disabled:text-button-disabled"
            >
              {hasUploading ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <ArrowUp className="size-4" aria-hidden="true" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleStop}
            aria-label="Stop response"
            title="Stop response"
            className={cn(
              "inline-flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors duration-fast",
              canSend
                ? "bg-fill-secondary text-primary hover:bg-fill-secondary-hover"
                : "bg-fill-primary text-on-primary hover:bg-fill-primary-hover",
            )}
          >
            <Square className="size-3 fill-current" aria-hidden="true" />
          </button>
        </>
      ) : (
        <button
          type="submit"
          disabled={!canSend || hasUploading}
          data-empty={!canSend ? "" : undefined}
          aria-label="Send message"
          title="Send message (Enter)"
          className={cn(
            "inline-flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors duration-fast",
            canSend && !hasUploading
              ? "bg-fill-primary text-on-primary hover:bg-fill-primary-hover"
              : "pointer-events-none bg-fill-disabled text-button-disabled",
          )}
        >
          {hasUploading ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <ArrowUp className="size-4" aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  )
})

export function Composer({
  sessionId,
  channel,
  onFocus,
}: {
  readonly sessionId: string
  readonly channel?: string
  readonly onFocus?: () => void
}) {
  const [hasText, setHasText] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [plusOpen, setPlusOpen] = useState(false)
  const [isExpanded, setIsExpanded] = useState(false)
  const [customHeight, setCustomHeight] = useState<number | null>(null)
  const [isOverflowTall, setIsOverflowTall] = useState(false)

  const dragDepthRef = useRef(0)
  const menuOpenRef = useRef(false)
  const bridgeRef = useRef<ComposerBridge | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const historyPosRef = useRef<ComposerPromptHistoryPosition | null>(null)
  const draftStashRef = useRef("")
  const expandDragRef = useRef<{
    pointerId: number
    startY: number
    startHeight: number
    dragged: boolean
    lastHeight: number
  } | null>(null)

  const session = useSessionById(sessionId)
  const hasPageData = useWorkspaceStore((s) => s.pageDataAttachment !== null)
  const activeQuote = useQuote(sessionId)
  const attachments = useComposerAttachments(sessionId)

  const channelName =
    channel ??
    (sessionId !== MAIN_THREAD_ID &&
    (session?.meta?.title || session?.plainTitle || session?.title)
      ? titleOf(session)
      : undefined)
  const placeholderText = channelName ? `Message #${channelName}` : "Message Claude"

  const initialConfig = useMemo<InitialConfigType>(
    () => ({
      namespace: "tock-composer",
      nodes: COMPOSER_NODES,
      theme: COMPOSER_THEME,
      onError: (error: Error) => {
        pushAppToast({
          type: "error",
          title: "Editor error",
          description: error.message,
        })
      },
    }),
    [],
  )

  useEffect(() => {
    historyPosRef.current = null
    draftStashRef.current = ""
  }, [sessionId])

  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const check = () => {
      const next = el.scrollHeight > SINGLE_LINE_HEIGHT_PX
      setIsOverflowTall((prev) => (prev === next ? prev : next))
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!activeQuote) return
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      if (menuOpenRef.current || isExpanded || customHeight !== null) return
      if (
        event.target instanceof Element &&
        event.target.closest("input, textarea, select") &&
        !event.target.closest("[data-composer-dock]")
      ) {
        return
      }
      if (document.querySelector(OVERLAY_SELECTORS)) return
      event.preventDefault()
      clearQuote(sessionId)
    }
    window.addEventListener("keydown", onWindowKeyDown)
    return () => window.removeEventListener("keydown", onWindowKeyDown)
  }, [activeQuote, customHeight, isExpanded, sessionId])

  const handleEditorChange = useCallback((editorState: EditorState) => {
    const serialized = serializeLexicalState(editorState)
    const nextHasText = serialized.length > 0
    setHasText((prev) => (prev === nextHasText ? prev : nextHasText))
    const pos = historyPosRef.current
    if (pos && pos.recalled !== serialized) {
      historyPosRef.current = null
    }
    const el = scrollRef.current
    if (el) {
      const nextTall = el.scrollHeight > SINGLE_LINE_HEIGHT_PX
      setIsOverflowTall((prev) => (prev === nextTall ? prev : nextTall))
    }
  }, [])

  const handleMenuOpenChange = useCallback((open: boolean) => {
    menuOpenRef.current = open
  }, [])

  const handleHistoryStep = useCallback(
    (direction: "backward" | "forward"): boolean => {
      const bridge = bridgeRef.current
      if (!bridge) return false
      const currentPrompt = bridge.readText()
      const committed = useAppStore.getState().committed[sessionId]
      const entries = extractSentPromptHistory(committed?.entries ?? [])
      const currentPos = historyPosRef.current

      const step = stepComposerPromptHistory({
        direction,
        entries,
        position: currentPos,
        currentPrompt,
      })

      if (step) {
        if (!currentPos) {
          draftStashRef.current = currentPrompt
        }
        const nextText = step.position === null ? draftStashRef.current : step.prompt
        if (step.position === null) {
          historyPosRef.current = null
          draftStashRef.current = ""
        } else {
          historyPosRef.current = step.position
        }
        bridge.setText(nextText)
        if (step.position !== null) {
          const actual = bridge.readText()
          historyPosRef.current = { entryId: step.position.entryId, recalled: actual }
        }
        return true
      }

      if (direction === "forward" && currentPos && currentPrompt === "") {
        const restored = draftStashRef.current
        historyPosRef.current = null
        draftStashRef.current = ""
        bridge.setText(restored)
        return true
      }

      return false
    },
    [sessionId],
  )

  const handleCancelReply = useCallback(() => {
    clearQuote(sessionId)
    bridgeRef.current?.focus()
  }, [sessionId])

  const handleSend = useCallback(() => {
    if (attachments.hasUploading) {
      pushAppToast({
        type: "info",
        title: "Uploads in progress",
        description: "Wait a moment for attachments to finish uploading before sending.",
      })
      return
    }
    const rawText = bridgeRef.current?.readText() ?? ""
    const { pageDataAttachment, setPageDataAttachment } = useWorkspaceStore.getState()
    if (!hasComposerContent(rawText, attachments.readyAttachments, pageDataAttachment !== null)) {
      return
    }

    const quote = quoteFor(sessionId)
    const composedText = composeOutgoingText({
      text: rawText,
      attachments: attachments.readyAttachments,
      pageData: pageDataAttachment,
    })
    const outgoingText = withQuote(quote, composedText)

    void sendMessage(
      sessionId,
      outgoingText,
      attachments.readyAttachments.length > 0 ? { attachments: attachments.readyAttachments } : undefined,
    )

    bridgeRef.current?.clear()
    historyPosRef.current = null
    draftStashRef.current = ""
    if (quote) {
      clearQuote(sessionId)
    }
    setHasText(false)
    setIsExpanded(false)
    setCustomHeight(null)
    setIsOverflowTall(false)
    attachments.clearAttachments()
    if (pageDataAttachment) {
      setPageDataAttachment(null)
    }
    bridgeRef.current?.focus()
  }, [attachments, sessionId])

  const onSubmitRef = useRef(handleSend)
  onSubmitRef.current = handleSend

  const onPasteFilesRef = useRef(attachments.addFiles)
  onPasteFilesRef.current = attachments.addFiles

  const onHistoryStepRef = useRef(handleHistoryStep)
  onHistoryStepRef.current = handleHistoryStep

  const handleEscape = useCallback(() => {
    if (isExpanded || customHeight !== null) {
      setIsExpanded(false)
      setCustomHeight(null)
      return true
    }
    if (quoteFor(sessionId)) {
      clearQuote(sessionId)
      return true
    }
    return false
  }, [customHeight, isExpanded, sessionId])

  const onEscapeRef = useRef(handleEscape)
  onEscapeRef.current = handleEscape

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    handleSend()
  }

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : []
    if (files.length > 0) {
      attachments.addFiles(files)
    }
    event.target.value = ""
    bridgeRef.current?.focus()
  }

  const handleMentionMenuClick = () => {
    requestAnimationFrame(() => {
      bridgeRef.current?.insertAtTrigger()
    })
  }

  const toggleExpanded = useCallback(() => {
    if (isExpanded || customHeight !== null) {
      setIsExpanded(false)
      setCustomHeight(null)
    } else {
      setIsExpanded(true)
      bridgeRef.current?.focus()
    }
  }, [customHeight, isExpanded])

  const handleExpandPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const currentHeight = scrollRef.current?.getBoundingClientRect().height ?? 40
    expandDragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: currentHeight,
      dragged: false,
      lastHeight: currentHeight,
    }
  }

  const handleExpandPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = expandDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const deltaY = drag.startY - event.clientY
    if (!drag.dragged && Math.abs(deltaY) < 4) return
    drag.dragged = true
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight
    const maxHeight = Math.max(224, Math.floor(viewportHeight * 0.6))
    const nextHeight = Math.min(maxHeight, Math.max(40, Math.round(drag.startHeight + deltaY)))
    drag.lastHeight = nextHeight
    setCustomHeight(nextHeight)
    setIsExpanded(nextHeight > 224)
  }

  const handleExpandPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = expandDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    expandDragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!drag.dragged) {
      toggleExpanded()
      return
    }
    if (drag.lastHeight <= COMPACT_SNAP_PX) {
      setCustomHeight(null)
      setIsExpanded(false)
    }
    bridgeRef.current?.focus()
  }

  const handleExpandPointerCancel = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = expandDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    expandDragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const handleExpandKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      toggleExpanded()
    }
  }

  const handleDragEnter = (event: DragEvent<HTMLFormElement>) => {
    if (!event.dataTransfer?.types.includes("Files")) return
    event.preventDefault()
    dragDepthRef.current += 1
    setIsDragging(true)
  }

  const handleDragOver = (event: DragEvent<HTMLFormElement>) => {
    if (!event.dataTransfer?.types.includes("Files")) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "copy"
  }

  const handleDragLeave = (event: DragEvent<HTMLFormElement>) => {
    if (!event.dataTransfer?.types.includes("Files")) return
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDragging(false)
    }
  }

  const handleDrop = (event: DragEvent<HTMLFormElement>) => {
    event.preventDefault()
    dragDepthRef.current = 0
    setIsDragging(false)
    const files = extractDroppedFiles(event.dataTransfer)
    if (files.length > 0) {
      attachments.addFiles(files)
    }
  }

  const hasAttachments = attachments.items.length > 0
  const isSheet = isExpanded || customHeight !== null
  const isTall = isOverflowTall || hasAttachments || isSheet

  const editorHeightStyle: CSSProperties | undefined =
    customHeight !== null
      ? { height: `${customHeight}px` }
      : isExpanded
        ? { height: `min(${DEFAULT_EXPANDED_MAX_PX}px, 56dvh)` }
        : undefined

  const canSend = hasComposerContent(
    hasText ? "x" : "",
    attachments.readyAttachments,
    hasPageData,
  )

  return (
    <div
      data-composer-dock=""
      className="glass-composer-dock mx-auto w-full max-w-(--chat-content-max-width) shrink-0 px-3 pb-3 sm:px-5"
    >
      <ConnectionStatus />
      <PageDataChip />
      <QueueStrip sessionId={sessionId} />
      <ReplyBar sessionId={sessionId} onCancel={handleCancelReply} />

      <LexicalComposer initialConfig={initialConfig}>
        <div className="relative">
          <MentionPlugin onMenuOpenChange={handleMenuOpenChange} />
          <AutoLinkChipPlugin />
          <MarkdownShortcutPlugin transformers={COMPOSER_MARKDOWN_TRANSFORMERS} />
          <ListPlugin />
          <CheckListPlugin />
          <LinkPlugin validateUrl={isSafeLinkUrl} />
          <HistoryPlugin />
          <OnChangePlugin onChange={handleEditorChange} ignoreSelectionChange />
          <ComposerBridgePlugin
            bridgeRef={bridgeRef}
            menuOpenRef={menuOpenRef}
            onSubmitRef={onSubmitRef}
            onPasteFilesRef={onPasteFilesRef}
            onEscapeRef={onEscapeRef}
            onHistoryStepRef={onHistoryStepRef}
          />

          <form
            data-chat-composer-form="true"
            onSubmit={handleFormSubmit}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className="group/row relative grid grid-cols-[minmax(0,1fr)_auto] items-end gap-0 [grid-template-areas:'field_send'_'plus_plus']"
          >
            <div
              aria-hidden="true"
              className={cn(
                "glass-composer pointer-events-none self-stretch rounded-composer transition-shadow duration-fast [grid-area:1/1/2/3]",
                isDragging && "ring-2 ring-fill-accent/60",
              )}
            />

            {isDragging ? (
              <div className="pointer-events-none z-20 flex items-center justify-center self-stretch rounded-composer bg-accent-layer text-footnote font-medium text-accent [grid-area:1/1/2/3]">
                Drop files to attach
              </div>
            ) : null}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileInputChange}
            />

            <Menu open={plusOpen} onOpenChange={setPlusOpen}>
              <MenuTrigger
                type="button"
                data-composer-plus=""
                aria-label="Add context"
                title="Add"
                className="hit-coarse relative ms-[7px] mt-1.5 inline-flex size-7 cursor-pointer items-center justify-center justify-self-start rounded-md text-secondary transition-colors duration-fast outline-none [grid-area:plus] hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus aria-expanded:bg-fill-ghost-hover aria-expanded:text-primary"
              >
                <Plus className="size-4" aria-hidden="true" />
              </MenuTrigger>
              <MenuContent side="top" align="start" sideOffset={4}>
                <MenuItem onClick={() => fileInputRef.current?.click()}>
                  <Paperclip className="size-4" aria-hidden="true" />
                  <span>Add files</span>
                </MenuItem>
                <MenuItem onClick={handleMentionMenuClick}>
                  <AtSign className="size-4" aria-hidden="true" />
                  <span>Mention (@)</span>
                </MenuItem>
              </MenuContent>
            </Menu>

            <button
              type="button"
              onPointerDown={handleExpandPointerDown}
              onPointerMove={handleExpandPointerMove}
              onPointerUp={handleExpandPointerUp}
              onPointerCancel={handleExpandPointerCancel}
              onKeyDown={handleExpandKeyDown}
              aria-label={isSheet ? "Collapse composer" : "Expand composer"}
              aria-expanded={isSheet}
              className="hit-coarse absolute -top-4.25 left-1/2 z-20 grid h-6 w-15 -translate-x-1/2 cursor-ns-resize place-items-center opacity-0 transition-opacity duration-snap ease-out outline-none before:h-1 before:w-9 before:rounded-full before:bg-fill-ghost-hover before:content-[''] hover:before:bg-fill-secondary group-has-data-sheet/row:opacity-100 group-has-data-tall/row:opacity-100 focus-visible:opacity-100 pointer-fine:group-hover/row:opacity-100"
            />

            <div
              data-sheet={isSheet ? "" : undefined}
              data-tall={isTall ? "" : undefined}
              className="group/field relative z-1 my-1 flex min-w-0 flex-col items-stretch justify-end overflow-hidden [grid-area:field]"
            >
              {hasAttachments ? (
                <div className="flex-none px-3.5 pt-2.5" data-composer-attachments="">
                  <AttachmentStrip
                    items={attachments.items}
                    onRemove={attachments.removeAttachment}
                    onRetry={attachments.retryAttachment}
                  />
                </div>
              ) : null}

              <div
                ref={scrollRef}
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) {
                    event.preventDefault()
                    bridgeRef.current?.focus()
                  }
                }}
                style={editorHeightStyle}
                className={cn(
                  "tk-scroll relative min-w-0 flex-1 cursor-text overflow-y-auto [scrollbar-gutter:stable]",
                  !isSheet && "max-h-[min(14rem,40dvh)]",
                )}
              >
                <RichTextPlugin
                  contentEditable={
                    <ContentEditable
                      aria-label={placeholderText}
                      onFocus={onFocus}
                      className={cn(
                        "lexical-composer-input min-h-[24px] w-full ps-4 pe-1.5",
                        hasAttachments ? "pt-0.5 pb-2.5" : "py-2.5",
                        isSheet && "min-h-full",
                      )}
                    />
                  }
                  placeholder={
                    <div
                      className={cn(
                        "pointer-events-none absolute right-1.5 left-4 truncate select-none text-body text-muted",
                        hasAttachments ? "top-0.5" : "top-2.5",
                      )}
                    >
                      {placeholderText}
                    </div>
                  }
                  ErrorBoundary={LexicalErrorBoundary}
                />
              </div>
            </div>

            <ComposerSubmitActions
              sessionId={sessionId}
              canSend={canSend}
              hasUploading={attachments.hasUploading}
            />
          </form>
        </div>
      </LexicalComposer>
    </div>
  )
}
