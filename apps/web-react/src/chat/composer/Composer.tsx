import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type RefObject,
} from "react"
import { LexicalComposer, type InitialConfigType } from "@lexical/react/LexicalComposer"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { ContentEditable } from "@lexical/react/LexicalContentEditable"
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary"
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin"
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin"
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin"
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  KEY_ENTER_COMMAND,
  PASTE_COMMAND,
  type EditorState,
} from "lexical"
import { ArrowUp, AtSign, Loader2, Paperclip, Square, WifiOff } from "lucide-react"
import { cn } from "~/lib/utils"
import {
  abortThread,
  pushAppToast,
  sendMessage,
  useConnection,
  useThreadLive,
} from "~/state/app-store"
import { useWorkspaceStore } from "~/state/workspace-store"
import {
  AttachmentStrip,
  extractClipboardFiles,
  extractDroppedFiles,
  useComposerAttachments,
} from "./AttachmentStrip"
import { MentionNode } from "./MentionNode"
import { MentionPlugin } from "./MentionPlugin"
import { PageDataChip } from "./PageDataChip"
import { QueueStrip } from "./QueueStrip"
import {
  composeOutgoingText,
  hasComposerContent,
  serializeEditorState,
  serializeLexicalState,
} from "./serializer"

interface ComposerBridge {
  readText: () => string
  clear: () => void
  focus: () => void
  insertAtTrigger: () => void
}

function ComposerBridgePlugin({
  bridgeRef,
  menuOpenRef,
  onSubmitRef,
  onPasteFilesRef,
}: {
  readonly bridgeRef: RefObject<ComposerBridge | null>
  readonly menuOpenRef: RefObject<boolean>
  readonly onSubmitRef: RefObject<() => void>
  readonly onPasteFilesRef: RefObject<(files: File[]) => void>
}) {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    bridgeRef.current = {
      readText: () => serializeEditorState(editor),
      clear: () => {
        editor.update(() => {
          const root = $getRoot()
          root.clear()
          const paragraph = $createParagraphNode()
          root.append(paragraph)
          paragraph.select()
        })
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
      unregisterEnter()
      unregisterPaste()
    }
  }, [editor, menuOpenRef, onPasteFilesRef, onSubmitRef])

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
    <span
      data-connection-status={connection}
      className="inline-flex items-center gap-1 rounded-full bg-warning px-2 py-0.5 text-caption font-medium text-warning"
    >
      <WifiOff className="size-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  )
})

const ComposerSubmitActions = memo(function ComposerSubmitActions({
  sessionId,
  canSend,
  hasUploading,
  onSend,
}: {
  readonly sessionId: string
  readonly canSend: boolean
  readonly hasUploading: boolean
  readonly onSend: () => void
}) {
  const { runActive } = useThreadLive(sessionId)

  const handleStop = () => {
    void abortThread(sessionId)
  }

  return (
    <div className="flex items-center gap-1.5">
      {runActive ? (
        <>
          {canSend ? (
            <button
              type="button"
              disabled={hasUploading}
              onClick={onSend}
              aria-label="Queue follow-up message"
              title="Queue follow-up (Enter)"
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-fill-control text-primary transition-colors duration-fast hover:bg-fill-control-hover disabled:pointer-events-none disabled:opacity-50"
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
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-fill-danger text-on-danger shadow-sm transition-colors duration-fast hover:bg-fill-danger-hover"
          >
            <Square className="size-3.5 fill-current" aria-hidden="true" />
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={!canSend || hasUploading}
          onClick={onSend}
          aria-label="Send message"
          title="Send message (Enter)"
          className={cn(
            "inline-flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors duration-fast",
            canSend && !hasUploading
              ? "bg-fill-accent text-on-accent shadow-sm hover:bg-fill-accent-hover"
              : "bg-fill-disabled text-button-disabled pointer-events-none",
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

const COMPOSER_THEME = {
  paragraph: "m-0",
}

export function Composer({
  sessionId,
  onFocus,
}: {
  readonly sessionId: string
  readonly onFocus?: () => void
}) {
  const [hasText, setHasText] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const dragDepthRef = useRef(0)
  const menuOpenRef = useRef(false)
  const bridgeRef = useRef<ComposerBridge | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const hasPageData = useWorkspaceStore((s) => s.pageDataAttachment !== null)
  const attachments = useComposerAttachments(sessionId)

  const initialConfig = useMemo<InitialConfigType>(
    () => ({
      namespace: "tock-composer",
      nodes: [MentionNode],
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

  const handleEditorChange = useCallback((editorState: EditorState) => {
    const serialized = serializeLexicalState(editorState)
    const nextHasText = serialized.length > 0
    setHasText((prev) => (prev === nextHasText ? prev : nextHasText))
  }, [])

  const handleMenuOpenChange = useCallback((open: boolean) => {
    menuOpenRef.current = open
  }, [])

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

    const outgoingText = composeOutgoingText({
      text: rawText,
      attachments: attachments.readyAttachments,
      pageData: pageDataAttachment,
    })

    void sendMessage(
      sessionId,
      outgoingText,
      attachments.readyAttachments.length > 0 ? { attachments: attachments.readyAttachments } : undefined,
    )

    bridgeRef.current?.clear()
    setHasText(false)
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

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : []
    if (files.length > 0) {
      attachments.addFiles(files)
    }
    event.target.value = ""
  }

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types.includes("Files")) return
    event.preventDefault()
    dragDepthRef.current += 1
    setIsDragging(true)
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types.includes("Files")) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "copy"
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types.includes("Files")) return
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDragging(false)
    }
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    dragDepthRef.current = 0
    setIsDragging(false)
    const files = extractDroppedFiles(event.dataTransfer)
    if (files.length > 0) {
      attachments.addFiles(files)
    }
  }

  const canSend = hasComposerContent(
    hasText ? "x" : "",
    attachments.readyAttachments,
    hasPageData,
  )

  return (
    <div
      data-composer-dock=""
      className="glass-composer-dock w-full shrink-0 px-(--workspace-gutter) pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="mx-auto w-full max-w-(--chat-content-max-width)">
        <QueueStrip sessionId={sessionId} />

        <LexicalComposer initialConfig={initialConfig}>
          <div className="relative">
            <MentionPlugin onMenuOpenChange={handleMenuOpenChange} />
            <HistoryPlugin />
            <OnChangePlugin onChange={handleEditorChange} ignoreSelectionChange />
            <ComposerBridgePlugin
              bridgeRef={bridgeRef}
              menuOpenRef={menuOpenRef}
              onSubmitRef={onSubmitRef}
              onPasteFilesRef={onPasteFilesRef}
            />

            <div
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                "glass-composer relative rounded-composer border transition-colors duration-fast",
                isDragging
                  ? "border-accent ring-2 ring-fill-accent/40"
                  : "border-hairline focus-within:border-strong",
              )}
            >
              {isDragging ? (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-composer bg-accent-layer text-footnote font-medium text-accent">
                  Drop files to attach
                </div>
              ) : null}

              <div className="px-3.5 pt-3">
                <PageDataChip />
                <AttachmentStrip
                  items={attachments.items}
                  onRemove={attachments.removeAttachment}
                  onRetry={attachments.retryAttachment}
                />
              </div>

              <div className="relative">
                <RichTextPlugin
                  contentEditable={
                    <ContentEditable
                      aria-label="Message composer"
                      onFocus={onFocus}
                      className="lexical-composer-input w-full px-3.5 pb-2 pt-0.5 tk-scroll"
                    />
                  }
                  placeholder={
                    <div className="pointer-events-none absolute top-0.5 left-3.5 right-3.5 truncate select-none text-body text-muted">
                      Message Tock… Use @ files, # channels, / skills
                    </div>
                  }
                  ErrorBoundary={LexicalErrorBoundary}
                />
              </div>

              <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
                <div className="flex items-center gap-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={handleFileInputChange}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Attach files"
                    title="Attach files"
                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-secondary transition-colors duration-fast hover:bg-fill-button-ghost-hover hover:text-primary"
                  >
                    <Paperclip className="size-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => bridgeRef.current?.insertAtTrigger()}
                    aria-label="Mention file"
                    title="Mention file (@)"
                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-secondary transition-colors duration-fast hover:bg-fill-button-ghost-hover hover:text-primary"
                  >
                    <AtSign className="size-4" aria-hidden="true" />
                  </button>

                  <ConnectionStatus />
                </div>

                <ComposerSubmitActions
                  sessionId={sessionId}
                  canSend={canSend}
                  hasUploading={attachments.hasUploading}
                  onSend={handleSend}
                />
              </div>
            </div>
          </div>
        </LexicalComposer>
      </div>
    </div>
  )
}
