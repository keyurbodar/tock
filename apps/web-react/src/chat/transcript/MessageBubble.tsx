import { useEffect, useState, type ReactNode } from "react"
import { fileParts, splitMentions } from "@tock/protocol"
import { Check, Clock, Copy, FileText, Hash, Image as ImageIcon } from "lucide-react"
import { dirOf } from "~/lib/dir"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import { titleOf, useSessions } from "~/state/app-store"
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
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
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
  readonly onOpenImage?: (src: string, alt: string) => void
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

function UserTextWithMentions({
  text,
  onOpenFile,
  onOpenThread,
}: {
  readonly text: string
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenThread?: (threadId: string) => void
}) {
  const sessions = useSessions()
  const parts = splitMentions(text)
  if (parts.length === 1 && typeof parts[0] === "string") {
    return <div>{text}</div>
  }
  return (
    <div>
      {parts.map((part, idx) => {
        if (typeof part === "string") return <span key={idx}>{part}</span>
        if (part.kind === "file") {
          const { id, name } = fileParts(part.value)
          const label = name !== id ? name : `file-${id.slice(0, 8)}`
          return (
            <button
              key={idx}
              type="button"
              data-slot="context-chip"
              data-mention=""
              data-kind="file"
              onClick={() =>
                onOpenFile?.({
                  id,
                  title: label,
                  url: `/api/files/${encodeURIComponent(id)}`,
                })
              }
              className="mx-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-chip bg-black/15 px-1.5 py-0.5 align-baseline text-footnote font-medium text-current transition-colors hover:bg-black/25"
            >
              <FileText className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          )
        }
        if (part.kind === "channel") {
          const session = sessions.find((s) => s.id === part.value)
          const label = session ? titleOf(session) : part.value
          return (
            <button
              key={idx}
              type="button"
              data-slot="context-chip"
              data-mention=""
              data-kind="channel"
              onClick={() => onOpenThread?.(part.value)}
              className="mx-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-chip bg-black/15 px-1.5 py-0.5 align-baseline text-footnote font-medium text-current transition-colors hover:bg-black/25"
            >
              <Hash className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          )
        }
        return (
          <span
            key={idx}
            data-slot="context-chip"
            data-mention=""
            data-kind={part.kind}
            className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-chip bg-black/15 px-1.5 py-0.5 align-baseline text-footnote font-medium text-current"
          >
            {part.kind === "skill" ? `/${part.value}` : part.value}
          </span>
        )
      })}
    </div>
  )
}

function AttachmentStrip({
  attachments,
  onOpenFile,
  onOpenImage,
}: {
  readonly attachments: readonly MessageAttachment[]
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenImage?: (src: string, alt: string) => void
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
              onClick={() => {
                if (onOpenImage && att.url) {
                  onOpenImage(att.url, att.name)
                } else {
                  onOpenFile?.({
                    id: att.id,
                    title: att.name,
                    url: att.url,
                    mime: att.mimeType,
                  })
                }
              }}
              className="group/img relative cursor-zoom-in overflow-hidden rounded-xl border border-line bg-surface-1 transition-transform duration-snap ease-out active:scale-[0.98]"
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

const BUBBLE_COLUMN_CLASS =
  "relative flex w-fit min-w-0 max-w-[max(calc(100%-clamp(7.5rem,37.5%-2.25rem,15rem)),12rem)] flex-col max-md:max-w-full"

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
      onOpenThread,
      onOpenImage,
      className,
    } = props

    const timeText = shortTime(timestamp)
    const isPending = status === "sending" || status === "queued"

    return (
      <div
        className={cn(
          "group flex w-full items-center justify-end gap-sm",
          groupNext ? "mb-1" : "mb-3",
          className,
        )}
      >
        <div
          className={cn(
            "flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-fast ease-out",
            "group-hover:opacity-100 group-focus-within:opacity-100",
          )}
        >
          {timeText && <span className="select-none text-2xs text-muted">{timeText}</span>}
          <CopyButton text={text} />
        </div>

        <div className={cn(BUBBLE_COLUMN_CLASS, "items-end")}>
          <AttachmentStrip
            attachments={attachments}
            onOpenFile={onOpenFile}
            onOpenImage={onOpenImage}
          />

          {text.length > 0 && (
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
              <UserTextWithMentions
                text={text}
                onOpenFile={onOpenFile}
                onOpenThread={onOpenThread}
              />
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
    onOpenImage,
    className,
  } = props

  const timeText = shortTime(timestamp)

  return (
    <div className={cn("group mb-3 flex w-full items-center justify-start gap-sm", className)}>
      <div className={cn(BUBBLE_COLUMN_CLASS, "items-start")}>
        <div className="tk-bubble-agent">
          {renderMarkdown ? (
            renderMarkdown({
              content: text,
              isStreaming,
              sessionId,
              onOpenFile,
              onOpenArtifact,
              onOpenThread,
              onOpenImage,
            })
          ) : (
            <PlainMarkdownFallback content={text} />
          )}
        </div>
      </div>

      {!isStreaming && (
        <div
          className={cn(
            "flex shrink-0 items-center gap-1.5 opacity-0 transition-opacity duration-fast ease-out",
            "group-hover:opacity-100 group-focus-within:opacity-100",
          )}
        >
          <CopyButton text={text} />
          {timeText && <span className="select-none text-2xs text-muted">{timeText}</span>}
        </div>
      )}
    </div>
  )
}
