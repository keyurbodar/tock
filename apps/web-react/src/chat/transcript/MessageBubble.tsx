import { useEffect, useState, type ReactNode } from "react"
import { Check, Clock, Copy, FileText, Image as ImageIcon } from "lucide-react"
import { dirOf } from "~/lib/dir"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import type { MarkdownRenderProps, MessageAttachment, OpenFileTarget } from "./types"

export interface UserMessageBubbleProps {
  readonly role: "user"
  readonly text: string
  readonly timestamp?: number
  readonly attachments?: readonly MessageAttachment[]
  readonly tail?: boolean
  readonly groupNext?: boolean
  readonly status?: "sending" | "queued" | "placed"
  readonly isRoutine?: boolean
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly className?: string
}

export interface AssistantMessageBubbleProps {
  readonly role: "assistant"
  readonly text: string
  readonly timestamp?: number
  readonly isStreaming?: boolean
  readonly sessionId?: string
  readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly className?: string
}

export type MessageBubbleProps = UserMessageBubbleProps | AssistantMessageBubbleProps

function PlainMarkdownFallback({ content }: { readonly content: string }) {
  return (
    <div className="chat-markdown whitespace-pre-wrap break-words" dir={dirOf(content)}>
      {content}
    </div>
  )
}

function CopyButton({ text, label = "Copy message" }: { readonly text: string; readonly label?: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])

  const handleCopy = () => {
    if (!text) return
    void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => undefined)
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      className={cn(
        "inline-flex size-6 items-center justify-center rounded-md text-muted transition-colors duration-snap ease-out",
        "hover:bg-fill-ghost-hover hover:text-primary",
      )}
    >
      {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
    </button>
  )
}

function AttachmentStrip({
  attachments,
  onOpenFile,
}: {
  readonly attachments: readonly MessageAttachment[]
  readonly onOpenFile?: (file: OpenFileTarget) => void
}) {
  if (attachments.length === 0) return null

  return (
    <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
      {attachments.map((att) => {
        const isImage = Boolean(att.url && att.mimeType?.startsWith("image/"))
        if (isImage && att.url) {
          return (
            <button
              key={att.id}
              type="button"
              onClick={() =>
                onOpenFile?.({
                  id: att.id,
                  title: att.name,
                  url: att.url,
                  mime: att.mimeType,
                })
              }
              className="group/img relative overflow-hidden rounded-xl border border-line bg-surface-1 transition-transform duration-snap ease-out active:scale-[0.98]"
            >
              <img
                src={att.url}
                alt={att.name}
                loading="lazy"
                className="max-h-48 max-w-64 object-cover"
              />
              <span className="sr-only">{att.name}</span>
            </button>
          )
        }

        return (
          <button
            key={att.id}
            type="button"
            onClick={() =>
              onOpenFile?.({
                id: att.id,
                path: att.path,
                title: att.name,
                url: att.url,
                mime: att.mimeType,
              })
            }
            className={cn(
              "inline-flex max-w-56 items-center gap-1.5 rounded-full border border-line bg-surface-1 px-2.5 py-1 text-caption font-medium text-secondary",
              "transition-colors duration-snap ease-out hover:bg-fill-control-hover hover:text-primary",
            )}
          >
            {att.mimeType?.startsWith("image/") ? (
              <ImageIcon className="size-3.5 shrink-0 text-muted" />
            ) : (
              <FileText className="size-3.5 shrink-0 text-muted" />
            )}
            <span className="truncate">{att.name}</span>
          </button>
        )
      })}
    </div>
  )
}

export function MessageBubble(props: MessageBubbleProps) {
  if (props.role === "user") {
    const {
      text,
      timestamp,
      attachments = [],
      tail = true,
      groupNext = false,
      status,
      isRoutine,
      onOpenFile,
      className,
    } = props

    const timeText = shortTime(timestamp)
    const isPending = status === "sending" || status === "queued"

    return (
      <div
        className={cn(
          "group flex w-full flex-col items-end",
          groupNext ? "mb-1" : "mb-3",
          className,
        )}
      >
        <div className="flex max-w-[min(82%,34rem)] flex-col items-end">
          <AttachmentStrip attachments={attachments} onOpenFile={onOpenFile} />

          {text.length > 0 && (
            <div className="flex items-end gap-1.5">
              <div
                className={cn(
                  "flex shrink-0 items-center gap-1 self-center opacity-0 transition-opacity duration-fast ease-out",
                  "group-hover:opacity-100 group-focus-within:opacity-100",
                )}
              >
                {timeText && <span className="select-none text-2xs text-muted">{timeText}</span>}
                <CopyButton text={text} />
              </div>

              <div
                className={cn(
                  "tk-bubble-me whitespace-pre-wrap break-words transition-opacity duration-fast ease-out",
                  status === "sending" && "opacity-70",
                  status === "queued" && "opacity-85",
                )}
                data-tail={tail ? "true" : undefined}
                data-group-next={groupNext ? "true" : undefined}
                dir={dirOf(text)}
              >
                {isRoutine && (
                  <span className="mb-1 inline-block rounded-chip bg-fill-control px-1.5 py-0.5 text-3xs font-medium uppercase tracking-wide text-secondary">
                    Routine
                  </span>
                )}
                <div>{text}</div>
              </div>
            </div>
          )}

          {isPending && (
            <div className="mt-1 mr-1.5 flex items-center gap-1 text-2xs text-muted">
              <Clock className="size-3" />
              <span>{status === "queued" ? "Queued" : "Sending…"}</span>
            </div>
          )}
        </div>
      </div>
    )
  }

  const {
    text,
    timestamp,
    isStreaming = false,
    sessionId,
    renderMarkdown,
    onOpenFile,
    onOpenArtifact,
    onOpenThread,
    className,
  } = props

  const timeText = shortTime(timestamp)

  return (
    <div className={cn("group mb-3 flex w-full flex-col items-start", className)}>
      <div className="flex max-w-[min(100%,44rem)] flex-col items-start">
        <div className="tk-bubble-agent">
          {renderMarkdown ? (
            renderMarkdown({
              content: text,
              isStreaming,
              sessionId,
              onOpenFile,
              onOpenArtifact,
              onOpenThread,
            })
          ) : (
            <PlainMarkdownFallback content={text} />
          )}
        </div>

        {!isStreaming && (
          <div
            className={cn(
              "mt-1 flex items-center gap-1.5 pl-1 opacity-0 transition-opacity duration-fast ease-out",
              "group-hover:opacity-100 group-focus-within:opacity-100",
            )}
          >
            <CopyButton text={text} />
            {timeText && <span className="select-none text-2xs text-muted">{timeText}</span>}
          </div>
        )}
      </div>
    </div>
  )
}
