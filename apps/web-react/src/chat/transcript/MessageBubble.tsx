import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react"
import { m } from "@tock/client/i18n"
import {
  formatChatTimestampTooltip,
  formatDayAwareTimestamp,
  formatShortTimestamp,
} from "@tock/client/timeline/timestampFormat"
import { fileParts, splitMentions } from "@tock/protocol"
import {
  Check,
  Clock,
  Copy,
  FileText,
  Image as ImageIcon,
  MoreHorizontal,
  Reply,
  SmilePlus,
} from "lucide-react"
import { authorOf, parseQuote, replyToMessage, type ParsedQuote } from "~/chat/quote"
import {
  BURST_PARTICLES,
  QUICK_REACTIONS,
  toggleMessageReaction,
  useMessageReaction,
  type ReactionEntry,
} from "~/chat/reactions"
import { ContextChip } from "~/components/chat/ContextChip"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover"
import { dirOf } from "~/lib/dir"
import { cn } from "~/lib/utils"
import { plainText, titleOf, useSessions } from "~/state/app-store"
import { useStoredFilesQuery } from "~/state/queries"
import type { MarkdownRenderProps, MessageAttachment, OpenFileTarget } from "./types"

export interface UserMessageBubbleProps {
  readonly role: "user"
  readonly text: string
  readonly messageRef?: string
  readonly sessionId?: string
  readonly timestamp?: number
  readonly attachments?: readonly MessageAttachment[]
  readonly tail?: boolean
  readonly groupNext?: boolean
  readonly groupedWithPrev?: boolean
  readonly groupedWithNext?: boolean
  readonly status?: "sending" | "queued" | "placed"
  readonly isRoutine?: boolean
  readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
  readonly className?: string
}

export interface AssistantMessageBubbleProps {
  readonly role: "assistant"
  readonly text: string
  readonly messageRef?: string
  readonly timestamp?: number
  readonly isStreaming?: boolean
  readonly sessionId?: string
  readonly groupedWithPrev?: boolean
  readonly groupedWithNext?: boolean
  readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
  readonly className?: string
}

export type MessageBubbleProps = UserMessageBubbleProps | AssistantMessageBubbleProps

type BurstParticleStyle = CSSProperties & {
  "--dx": string
  "--dy": string
  "--tk-particle": string
}

const IMAGE_NAME_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|heic)$/i
const HIGHLIGHT_CLASSES = [
  "ring-2",
  "ring-fill-accent",
  "ring-offset-2",
  "ring-offset-page",
  "transition-shadow",
  "duration-base",
] as const

const activeFlashTimers = new WeakMap<HTMLElement, number>()

function scrollToQuotedMessage(ref: string): void {
  if (typeof document === "undefined" || !ref) return
  const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(ref) : ref
  const target = document.querySelector<HTMLElement>(`[data-timeline-column] [data-ref="${escaped}"]`)
  if (!target) return

  target.scrollIntoView({ behavior: "smooth", block: "center" })

  const existing = activeFlashTimers.get(target)
  if (existing !== undefined) window.clearTimeout(existing)

  target.classList.add(...HIGHLIGHT_CLASSES)
  const timer = window.setTimeout(() => {
    target.classList.remove(...HIGHLIGHT_CLASSES)
    activeFlashTimers.delete(target)
  }, 1400)
  activeFlashTimers.set(target, timer)
}

function formatBubbleTimestamp(timestamp?: number): {
  readonly label: string
  readonly tooltip: string
  readonly iso: string
} | null {
  if (timestamp === undefined || !Number.isFinite(timestamp)) return null
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return null
  const iso = date.toISOString()
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()

  const label = sameDay
    ? `Today ${formatShortTimestamp(iso, "locale")}`
    : formatDayAwareTimestamp(iso, "locale", now.getTime(), undefined, m)
  const tooltip = formatChatTimestampTooltip(iso, "locale", m)

  return { label, tooltip, iso }
}

function shouldTriggerDoubleClickReply(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest("a, button, input, textarea, [data-mention], [data-quote-card]")) {
    return false
  }
  const selection = typeof window !== "undefined" ? window.getSelection() : null
  if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
    return false
  }
  return true
}

function PlainMarkdownFallback({ content }: { readonly content: string }) {
  return (
    <div className="chat-markdown whitespace-pre-wrap break-words" dir={dirOf(content)}>
      {content}
    </div>
  )
}

function QuotedReplyCard({
  quote,
  side,
}: {
  readonly quote: ParsedQuote
  readonly side: "me" | "agent"
}) {
  const author = authorOf(quote.ref)
  return (
    <button
      type="button"
      data-quote-card=""
      onClick={(event) => {
        event.stopPropagation()
        scrollToQuotedMessage(quote.ref)
      }}
      aria-label={`Jump to quoted message from ${author}`}
      className={cn(
        "mb-1.5 flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border-s-2 border-current/30 px-2.5 py-1 text-left text-caption transition-colors duration-snap ease-out",
        side === "me"
          ? "bg-black/10 text-current hover:bg-black/15"
          : "bg-fill-control-hover/70 text-secondary hover:bg-fill-control-hover hover:text-primary",
      )}
    >
      <Reply className="size-3 shrink-0 opacity-70" aria-hidden="true" />
      <span className="shrink-0 font-medium">{author}</span>
      <span className="min-w-0 flex-1 truncate opacity-80">{quote.excerpt}</span>
    </button>
  )
}

function ReactionBadge({
  side,
  reaction,
  onClear,
}: {
  readonly side: "me" | "agent"
  readonly reaction: ReactionEntry | undefined
  readonly onClear: () => void
}) {
  const mountedRef = useRef(false)
  const [burstSeq, setBurstSeq] = useState(0)
  const seq = reaction?.seq ?? 0

  useEffect(() => {
    if (mountedRef.current && seq > 0) {
      setBurstSeq(seq)
    }
    mountedRef.current = true
  }, [seq])

  if (!reaction) return null
  const isBursting = burstSeq === reaction.seq && reaction.seq > 0

  return (
    <button
      type="button"
      aria-label={`Remove ${reaction.emoji} reaction`}
      onClick={(event) => {
        event.stopPropagation()
        onClear()
      }}
      className={cn("tk-react-badge", side === "agent" ? "right-2" : "left-2")}
      data-new={isBursting ? "" : undefined}
    >
      <span>{reaction.emoji}</span>
      {isBursting && (
        <span className="tk-react-burst" aria-hidden="true">
          {BURST_PARTICLES.map((particle, index) => {
            const style: BurstParticleStyle = {
              "--dx": particle.dx,
              "--dy": particle.dy,
              "--tk-particle": particle.color,
            }
            return <i key={index} style={style} />
          })}
        </span>
      )}
    </button>
  )
}

const ACTION_ICON_BTN =
  "inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-secondary transition-colors duration-snap ease-out hover:bg-fill-ghost-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fill-accent"

function MuseActionBar({
  side,
  sessionId,
  messageRef,
  copyText,
  replyText,
  timestamp,
  selectedEmoji,
  onOpenChange,
}: {
  readonly side: "me" | "agent"
  readonly sessionId?: string
  readonly messageRef?: string
  readonly copyText: string
  readonly replyText: string
  readonly timestamp?: number
  readonly selectedEmoji?: string
  readonly onOpenChange?: (open: boolean) => void
}) {
  const [reactOpen, setReactOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    onOpenChange?.(reactOpen || moreOpen)
  }, [moreOpen, onOpenChange, reactOpen])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])

  const formattedTime = useMemo(() => formatBubbleTimestamp(timestamp), [timestamp])
  const canInteract = Boolean(sessionId && messageRef)

  const handleCopy = () => {
    if (!copyText) return
    void navigator.clipboard?.writeText(copyText).then(() => setCopied(true)).catch(() => undefined)
  }

  const handleReply = () => {
    if (!sessionId || !messageRef) return
    replyToMessage(sessionId, { ref: messageRef, text: replyText })
  }

  const handleToggleReaction = (emoji: string) => {
    if (!sessionId || !messageRef) return
    toggleMessageReaction(sessionId, messageRef, emoji)
    setReactOpen(false)
  }

  const align = side === "me" ? "end" : "start"

  const pill = (
    <div
      role="toolbar"
      aria-label="Message actions"
      className="inline-flex items-center gap-0.5 rounded-full border border-hairline bg-surface-panel/95 p-0.5 shadow-sm backdrop-blur-sm"
    >
      {canInteract && (
        <Popover open={reactOpen} onOpenChange={setReactOpen}>
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label="React"
                title="React"
                className={cn(ACTION_ICON_BTN, reactOpen && "bg-fill-ghost-selected text-primary")}
              />
            }
          >
            <SmilePlus className="size-3.5" aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align={align}
            sideOffset={6}
            padding="none"
            className="rounded-full"
          >
            <div
              role="toolbar"
              aria-label="Quick reactions"
              className="flex items-center gap-0.5 p-1"
            >
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={`React with ${emoji}`}
                  onClick={() => handleToggleReaction(emoji)}
                  className={cn(
                    "flex size-8 cursor-pointer items-center justify-center rounded-full text-title leading-none text-primary transition-[scale,background-color] duration-snap ease-out hover:bg-fill-ghost-hover active:scale-(--tock-scale-press)",
                    selectedEmoji === emoji && "bg-fill-ghost-selected",
                  )}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}

      {canInteract && (
        <button
          type="button"
          aria-label="Reply"
          title="Reply"
          onClick={handleReply}
          className={ACTION_ICON_BTN}
        >
          <Reply className="size-3.5" aria-hidden="true" />
        </button>
      )}

      <Menu open={moreOpen} onOpenChange={setMoreOpen}>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label="More actions"
              title="More actions"
              className={cn(ACTION_ICON_BTN, moreOpen && "bg-fill-ghost-selected text-primary")}
            />
          }
        >
          <MoreHorizontal className="size-3.5" aria-hidden="true" />
        </MenuTrigger>
        <MenuContent width="content" align={align} sideOffset={6}>
          <MenuItem closeOnClick={false} onClick={handleCopy}>
            {copied ? (
              <Check className="size-3.5 text-success" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            <span>{copied ? "Copied" : "Copy message"}</span>
          </MenuItem>
          {formattedTime && (
            <>
              <MenuSeparator />
              <div className="px-2.5 py-1 text-2xs tabular-nums text-muted">
                <time dateTime={formattedTime.iso}>{formattedTime.tooltip || formattedTime.label}</time>
              </div>
            </>
          )}
        </MenuContent>
      </Menu>
    </div>
  )

  const timeEl = formattedTime ? (
    <time
      dateTime={formattedTime.iso}
      title={formattedTime.tooltip}
      className="select-none whitespace-nowrap text-2xs tabular-nums text-muted"
    >
      {formattedTime.label}
    </time>
  ) : null

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {side === "me" ? (
        <>
          {timeEl}
          {pill}
        </>
      ) : (
        <>
          {pill}
          {timeEl}
        </>
      )}
    </div>
  )
}

function UserMentionsBody({
  parts,
  onOpenFile,
  onOpenThread,
}: {
  readonly parts: ReturnType<typeof splitMentions>
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenThread?: (threadId: string) => void
}) {
  const sessions = useSessions()
  const { data: storedFiles = [] } = useStoredFilesQuery()

  const storedFileById = useMemo(
    () => new Map(storedFiles.map((file) => [file.id, file])),
    [storedFiles],
  )

  return (
    <div>
      {parts.map((part, idx) => {
        if (typeof part === "string") return <span key={idx}>{part}</span>

        if (part.kind === "file") {
          const { id, name } = fileParts(part.value)
          const stored = storedFileById.get(id)
          const resolvedLabel =
            stored?.name ?? (name !== id ? name : `file-${id.slice(0, 8)}`)
          const fileUrl = `/api/files/${encodeURIComponent(id)}`
          const isImage =
            Boolean(stored?.mime?.startsWith("image/")) || IMAGE_NAME_RE.test(resolvedLabel)

          return (
            <ContextChip
              key={idx}
              kind="file"
              value={part.value}
              label={resolvedLabel}
              sizeBytes={stored?.size}
              thumbSrc={isImage ? fileUrl : undefined}
              className="mx-0.5"
              onClick={() =>
                onOpenFile?.({
                  id,
                  title: resolvedLabel,
                  url: fileUrl,
                  mime: stored?.mime,
                })
              }
            />
          )
        }

        if (part.kind === "channel") {
          const session = sessions.find((s) => s.id === part.value)
          const label = session ? titleOf(session) : part.value
          return (
            <ContextChip
              key={idx}
              kind="channel"
              value={part.value}
              label={label}
              className="mx-0.5"
              onClick={() => onOpenThread?.(part.value)}
            />
          )
        }

        return (
          <ContextChip
            key={idx}
            kind={part.kind}
            value={part.value}
            className="mx-0.5"
          />
        )
      })}
    </div>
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
  const parts = useMemo(() => splitMentions(text), [text])
  if (parts.length === 1 && typeof parts[0] === "string") {
    return <div>{text}</div>
  }
  return (
    <UserMentionsBody
      parts={parts}
      onOpenFile={onOpenFile}
      onOpenThread={onOpenThread}
    />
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
  const [actionsOpen, setActionsOpen] = useState(false)
  const reaction = useMessageReaction(props.sessionId, props.messageRef)
  const parsedQuote = useMemo(() => parseQuote(props.text), [props.text])
  const displayBody = parsedQuote ? parsedQuote.body : props.text

  if (props.role === "user") {
    const {
      messageRef,
      sessionId,
      timestamp,
      attachments = [],
      tail,
      groupNext,
      groupedWithPrev = false,
      groupedWithNext,
      status,
      isRoutine,
      renderMarkdown,
      onOpenFile,
      onOpenThread,
      onOpenImage,
      className,
    } = props

    const effectiveGroupNext = groupedWithNext ?? groupNext ?? false
    const effectiveTail = tail ?? !effectiveGroupNext
    const isPending = status === "sending" || status === "queued"
    const cleanReplyText = plainText(displayBody)

    const handleDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
      if (!sessionId || !messageRef || isPending) return
      if (!shouldTriggerDoubleClickReply(event)) return
      replyToMessage(sessionId, { ref: messageRef, text: cleanReplyText })
    }

    return (
      <div
        data-side="me"
        className={cn(
          "group flex w-full items-center justify-end gap-sm",
          reaction && "pb-4",
          className,
        )}
      >
        {!isPending && (
          <div
            className={cn(
              "flex shrink-0 items-center transition-opacity duration-fast ease-out",
              actionsOpen
                ? "opacity-100"
                : "opacity-0 pointer-coarse:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100",
            )}
          >
            <MuseActionBar
              side="me"
              sessionId={sessionId}
              messageRef={messageRef}
              copyText={displayBody}
              replyText={cleanReplyText}
              timestamp={timestamp}
              selectedEmoji={reaction?.emoji}
              onOpenChange={setActionsOpen}
            />
          </div>
        )}

        <div className={cn(BUBBLE_COLUMN_CLASS, "items-end")}>
          <AttachmentStrip
            attachments={attachments}
            onOpenFile={onOpenFile}
            onOpenImage={onOpenImage}
          />

          {(displayBody.length > 0 || Boolean(parsedQuote)) && (
            <div
              data-user-message-bubble=""
              data-ref={messageRef}
              onDoubleClick={handleDoubleClick}
              className={cn(
                "tk-bubble-me min-w-0 max-w-full [--context-chip-message-ink:currentColor] transition-opacity duration-fast ease-out",
                status === "sending" && "opacity-70",
                status === "queued" && "opacity-85",
              )}
              data-tail={effectiveTail ? "true" : undefined}
              data-group-prev={groupedWithPrev ? "true" : undefined}
              data-group-next={effectiveGroupNext ? "true" : undefined}
              dir={dirOf(displayBody)}
            >
              {isRoutine && (
                <span className="mb-1 inline-block rounded-chip bg-fill-control px-1.5 py-0.5 text-3xs font-medium uppercase tracking-wide text-secondary">
                  Routine
                </span>
              )}
              {parsedQuote && <QuotedReplyCard quote={parsedQuote} side="me" />}
              {displayBody.length > 0 &&
                (renderMarkdown ? (
                  renderMarkdown({
                    content: displayBody,
                    isStreaming: false,
                    side: "me",
                    sessionId,
                    onOpenFile,
                    onOpenThread,
                    onOpenImage,
                  })
                ) : (
                  <UserTextWithMentions
                    text={displayBody}
                    onOpenFile={onOpenFile}
                    onOpenThread={onOpenThread}
                  />
                ))}
            </div>
          )}

          {sessionId && messageRef && (
            <ReactionBadge
              side="me"
              reaction={reaction}
              onClear={() => {
                if (reaction) toggleMessageReaction(sessionId, messageRef, reaction.emoji)
              }}
            />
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
    messageRef,
    timestamp,
    isStreaming = false,
    sessionId,
    groupedWithPrev = false,
    groupedWithNext = false,
    renderMarkdown,
    onOpenFile,
    onOpenArtifact,
    onOpenThread,
    onOpenImage,
    className,
  } = props

  const cleanReplyText = plainText(displayBody)

  const handleDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!sessionId || !messageRef || isStreaming) return
    if (!shouldTriggerDoubleClickReply(event)) return
    replyToMessage(sessionId, { ref: messageRef, text: cleanReplyText })
  }

  return (
    <div
      data-side="agent"
      className={cn(
        "group flex w-full items-center justify-start gap-sm",
        reaction && "pb-4",
        className,
      )}
    >
      <div className={cn(BUBBLE_COLUMN_CLASS, "items-start")}>
        <div
          data-agent-message-bubble=""
          data-ref={messageRef}
          data-group-prev={groupedWithPrev ? "true" : undefined}
          data-group-next={groupedWithNext ? "true" : undefined}
          dir="auto"
          onDoubleClick={handleDoubleClick}
          className="tk-bubble-agent min-w-0 max-w-full"
        >
          {parsedQuote && <QuotedReplyCard quote={parsedQuote} side="agent" />}
          {renderMarkdown ? (
            renderMarkdown({
              content: displayBody,
              isStreaming,
              sessionId,
              onOpenFile,
              onOpenArtifact,
              onOpenThread,
              onOpenImage,
            })
          ) : (
            <PlainMarkdownFallback content={displayBody} />
          )}
        </div>

        {sessionId && messageRef && (
          <ReactionBadge
            side="agent"
            reaction={reaction}
            onClear={() => {
              if (reaction) toggleMessageReaction(sessionId, messageRef, reaction.emoji)
            }}
          />
        )}
      </div>

      {!isStreaming && (
        <div
          className={cn(
            "flex shrink-0 items-center transition-opacity duration-fast ease-out",
            actionsOpen
              ? "opacity-100"
              : "opacity-0 pointer-coarse:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100",
          )}
        >
          <MuseActionBar
            side="agent"
            sessionId={sessionId}
            messageRef={messageRef}
            copyText={displayBody}
            replyText={cleanReplyText}
            timestamp={timestamp}
            selectedEmoji={reaction?.emoji}
            onOpenChange={setActionsOpen}
          />
        </div>
      )}
    </div>
  )
}
