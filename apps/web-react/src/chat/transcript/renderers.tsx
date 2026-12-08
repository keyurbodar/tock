import { useEffect, useState, type ReactNode } from "react"
import { CalendarClock, Check, Copy, FileText, Mail, Reply, Sparkles } from "lucide-react"
import { m } from "@tock/client/i18n"
import type { MessagesTimelineRow } from "@tock/client/timeline/MessagesTimeline.logic"
import { formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import type { Pending } from "@tock/client/tock/pending"
import type { TockTimelineCard, TockTimelineInput } from "@tock/client/tock/turnItems"
import type { TimelineMarkdownProps } from "~/components/chat/Timeline"
import { replyToMessage } from "~/chat/quote"
import { cn } from "~/lib/utils"
import { useLiveMessageText } from "~/state/app-store"
import { MessageBubble } from "./MessageBubble"
import type {
  MarkdownRenderProps,
  MessageAttachment,
  OpenFileTarget,
  SurfaceRenderProps,
} from "./types"

type Row<K extends MessagesTimelineRow["kind"]> = Extract<MessagesTimelineRow, { kind: K }>

const FILE_LINK_RE = /\[([^\]\n]+)\]\(tock-file:([\w-]+)\)/g

function extractInlineFileAttachments(text: string): readonly MessageAttachment[] {
  const attachments: MessageAttachment[] = []
  for (const match of text.matchAll(FILE_LINK_RE)) {
    const name = match[1]
    const id = match[2]
    if (name && id) {
      attachments.push({ id, name })
    }
  }
  return attachments
}

function stripInlineFileLinks(text: string): string {
  return text.replace(FILE_LINK_RE, "").replace(/\n{3,}/g, "\n\n").trim()
}

function parseIsoTimestamp(iso: string | undefined): number | undefined {
  if (!iso) return undefined
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : undefined
}

/** Flattens inline thought preview markdown into compact single-line text matching t3code's thoughtPreviewMarkdown. */
function flattenThoughtPreview(text: string, fallback: string, maxLength: number): string {
  const collapsed = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[#>*\-\s]+/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
  if (!collapsed) return fallback
  return collapsed.length > maxLength ? `${collapsed.slice(0, maxLength)}…` : collapsed
}

export interface TimelineRendererCallbacks {
  readonly sessionId: string
  readonly timelineInput: TockTimelineInput
  readonly pendingById?: ReadonlyMap<string, Pending>
  readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
  readonly renderSurface?: (props: SurfaceRenderProps) => ReactNode
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
}

export function renderTimelineMarkdown(
  props: TimelineMarkdownProps,
  callbacks: Pick<
    TimelineRendererCallbacks,
    "sessionId" | "renderMarkdown" | "onOpenFile" | "onOpenArtifact" | "onOpenThread" | "onOpenImage"
  >,
): ReactNode {
  if (props.inline) {
    const preview = props.extensions?.preview
    const text = preview
      ? flattenThoughtPreview(props.text, preview.fallback, preview.maxLength)
      : props.text.replace(/\s+/g, " ").trim()
    return <span className={props.className}>{text}</span>
  }
  if (callbacks.renderMarkdown) {
    return callbacks.renderMarkdown({
      content: props.text,
      isStreaming: props.streaming,
      side: "agent",
      className: props.className,
      lineBreaks: props.lineBreaks,
      sessionId: callbacks.sessionId,
      onOpenFile: callbacks.onOpenFile,
      onOpenArtifact: callbacks.onOpenArtifact,
      onOpenThread: callbacks.onOpenThread,
      onOpenImage: callbacks.onOpenImage,
    })
  }
  return (
    <div
      className={cn(
        "chat-markdown w-full min-w-0 [overflow-wrap:anywhere] [word-break:break-word] text-body text-primary whitespace-pre-wrap",
        props.className,
      )}
    >
      {props.text}
    </div>
  )
}

function StreamingAssistantMessage({
  row,
  timestamp,
  callbacks,
}: {
  readonly row: Row<"message">
  readonly timestamp: number | undefined
  readonly callbacks: TimelineRendererCallbacks
}) {
  const msg = row.message
  // Mirrors T3 Code's TimelineAssistantRows.tsx:44 (`useAssistantMessageText`):
  // holds the unified timeline row stable while only the active streaming message's text grows at 60Hz.
  const liveText = useLiveMessageText(callbacks.sessionId, msg.id, Boolean(msg.streaming))
  return (
    <MessageBubble
      role="assistant"
      text={liveText ?? msg.text}
      messageRef={msg.id}
      timestamp={timestamp}
      isStreaming={msg.streaming}
      sessionId={callbacks.sessionId}
      groupedWithPrev={Boolean(row.groupedWithPrevious)}
      groupedWithNext={Boolean(row.groupedWithNext)}
      renderMarkdown={callbacks.renderMarkdown}
      onOpenFile={callbacks.onOpenFile}
      onOpenArtifact={callbacks.onOpenArtifact}
      onOpenThread={callbacks.onOpenThread}
      onOpenImage={callbacks.onOpenImage}
    />
  )
}

export function renderTimelineMessage(
  row: Row<"message">,
  callbacks: TimelineRendererCallbacks,
): ReactNode {
  const msg = row.message
  const timestamp = parseIsoTimestamp(msg.updatedAt ?? msg.createdAt)

  if (msg.role === "user") {
    const imageAttachments: MessageAttachment[] = (msg.attachments ?? []).map((att) => ({
      id: att.id,
      name: att.name,
      mimeType: att.mimeType,
      url:
        ("previewUrl" in att ? att.previewUrl : undefined) ??
        callbacks.timelineInput.attachmentUrlById.get(att.id),
    }))
    const inlineFiles = extractInlineFileAttachments(msg.text)
    const displayText = inlineFiles.length > 0 ? stripInlineFileLinks(msg.text) : msg.text
    const pending = callbacks.pendingById?.get(msg.id)
    const groupedWithPrev = Boolean(row.groupedWithPrevious)
    const groupedWithNext = Boolean(row.groupedWithNext)
    const tail = !groupedWithNext

    return (
      <MessageBubble
        role="user"
        text={displayText}
        messageRef={msg.id}
        sessionId={callbacks.sessionId}
        timestamp={timestamp}
        attachments={[...imageAttachments, ...inlineFiles]}
        tail={tail}
        groupNext={groupedWithNext}
        groupedWithPrev={groupedWithPrev}
        groupedWithNext={groupedWithNext}
        status={pending?.status}
        isRoutine={msg.createdBy === "system"}
        renderMarkdown={callbacks.renderMarkdown}
        onOpenFile={callbacks.onOpenFile}
        onOpenThread={callbacks.onOpenThread}
        onOpenImage={callbacks.onOpenImage}
      />
    )
  }

  if (msg.streaming) {
    return (
      <StreamingAssistantMessage
        row={row}
        timestamp={timestamp}
        callbacks={callbacks}
      />
    )
  }

  return (
    <MessageBubble
      role="assistant"
      text={msg.text}
      messageRef={msg.id}
      timestamp={timestamp}
      isStreaming={false}
      sessionId={callbacks.sessionId}
      groupedWithPrev={Boolean(row.groupedWithPrevious)}
      groupedWithNext={Boolean(row.groupedWithNext)}
      renderMarkdown={callbacks.renderMarkdown}
      onOpenFile={callbacks.onOpenFile}
      onOpenArtifact={callbacks.onOpenArtifact}
      onOpenThread={callbacks.onOpenThread}
      onOpenImage={callbacks.onOpenImage}
    />
  )
}

function AssistantMetaRowView({
  row,
  sessionId,
}: {
  readonly row: Row<"assistant-meta">
  readonly sessionId: string
}) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(t)
  }, [copied])

  const iso = row.message.updatedAt ?? row.message.createdAt
  const timeLabel =
    !row.assistantCopyStreaming && iso
      ? formatDayAwareTimestamp(iso, "locale", undefined, undefined, m)
      : ""
  const canCopy =
    row.showAssistantCopyButton &&
    !row.assistantCopyStreaming &&
    row.message.text.trim().length > 0

  return (
    <div className="min-w-0 max-w-full px-1">
      <div className="mt-0.5 flex items-center gap-1.5 text-caption text-secondary">
        {timeLabel && (
          <time dateTime={iso} className="tabular-nums text-muted">
            {timeLabel}
          </time>
        )}
        {canCopy && (
          <button
            type="button"
            aria-label={copied ? "Copied" : "Copy response"}
            onClick={() => {
              void navigator.clipboard
                ?.writeText(row.message.text)
                .then(() => setCopied(true))
                .catch(() => undefined)
            }}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-secondary transition-colors duration-snap hover:bg-fill-ghost-hover hover:text-primary"
          >
            {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
          </button>
        )}
        {!row.assistantCopyStreaming && (
          <button
            type="button"
            aria-label="Reply to message"
            onClick={() =>
              replyToMessage(sessionId, {
                ref: row.message.id,
                text: row.message.text,
              })
            }
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-secondary transition-colors duration-snap hover:bg-fill-ghost-hover hover:text-primary"
          >
            <Reply className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  )
}

export function renderTimelineAssistantMeta(
  row: Row<"assistant-meta">,
  sessionId: string,
): ReactNode {
  return <AssistantMetaRowView row={row} sessionId={sessionId} />
}

function CardView({
  card,
  sessionId,
  renderSurface,
}: {
  readonly card: TockTimelineCard
  readonly sessionId: string
  readonly renderSurface?: (props: SurfaceRenderProps) => ReactNode
}) {
  switch (card.type) {
    case "surface": {
      if (renderSurface) {
        return <>{renderSurface({ surface: card.surface, sessionId })}</>
      }
      return (
        <div className="tk-viz-in mb-3 max-w-[min(100%,44rem)] rounded-card border border-line bg-surface-panel p-4 shadow-panel-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-body font-medium text-primary">
              {card.surface.title || "Interactive Card"}
            </span>
            <span className="rounded-full bg-fill-control px-2 py-0.5 text-3xs font-medium text-muted">
              {card.surface.status}
            </span>
          </div>
          <p className="mt-1 text-caption text-secondary">
            {card.surface.layout.length} block{card.surface.layout.length === 1 ? "" : "s"}
          </p>
        </div>
      )
    }

    case "draft":
      return (
        <div className="tk-viz-in mb-3 max-w-[min(100%,44rem)] rounded-card border border-line bg-surface-panel p-4 shadow-panel-sm">
          <div className="flex items-center gap-2 text-caption font-medium text-secondary">
            <Mail className="size-3.5 text-muted" />
            <span>{card.channel || "Draft"}</span>
            {card.to && <span className="truncate text-muted">→ {card.to}</span>}
          </div>
          {card.subject && (
            <div className="mt-1 text-body font-medium text-primary">{card.subject}</div>
          )}
          <div className="mt-2 whitespace-pre-wrap break-words text-footnote text-secondary">
            {card.body}
          </div>
        </div>
      )

    case "routine":
      return (
        <div className="tk-viz-in mb-3 max-w-[min(100%,44rem)] rounded-card border border-line bg-surface-panel p-4 shadow-panel-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-body font-medium text-primary">
              <CalendarClock className="size-4 text-secondary" />
              <span>{card.name}</span>
            </div>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-3xs font-medium",
                card.enabled !== false ? "bg-success text-success" : "bg-fill-control text-muted",
              )}
            >
              {card.enabled !== false ? "Enabled" : "Paused"}
            </span>
          </div>
          <div className="mt-1 font-mono text-caption text-muted">
            {card.scheduleType}: {card.schedule}
          </div>
          {card.prompt && (
            <p className="mt-1.5 break-words text-footnote text-secondary">{card.prompt}</p>
          )}
        </div>
      )

    case "skill":
      return (
        <div className="tk-viz-in mb-3 max-w-[min(100%,44rem)] rounded-card border border-line bg-surface-panel p-4 shadow-panel-sm">
          <div className="flex items-center gap-2 text-body font-medium text-primary">
            <Sparkles className="size-4 text-secondary" />
            <span>/{card.name}</span>
          </div>
          {card.description && (
            <p className="mt-1 break-words text-footnote text-secondary">{card.description}</p>
          )}
        </div>
      )
  }
}

export function renderTimelineSentMessage(
  row: Row<"sent-message">,
  callbacks: Pick<TimelineRendererCallbacks, "sessionId" | "timelineInput" | "renderSurface">,
): ReactNode {
  const card =
    callbacks.timelineInput.cardsById.get(row.id) ??
    (row.text.startsWith("tock-card:")
      ? callbacks.timelineInput.cardsById.get(row.text.slice("tock-card:".length))
      : undefined)
  if (!card) return null
  return (
    <div className="min-w-0 px-1 py-0.5">
      <CardView
        card={card}
        sessionId={callbacks.sessionId}
        renderSurface={callbacks.renderSurface}
      />
    </div>
  )
}

export function renderTimelineProposedPlan(
  row: Row<"proposed-plan">,
  callbacks: Pick<
    TimelineRendererCallbacks,
    "sessionId" | "renderMarkdown" | "onOpenFile" | "onOpenArtifact" | "onOpenThread"
  >,
): ReactNode {
  const md = row.proposedPlan.planMarkdown
  const firstHeading = /^#\s+(.+)$/m.exec(md)?.[1]?.trim()
  return (
    <div className="tk-viz-in mb-3 max-w-[min(100%,44rem)] rounded-card border border-line bg-surface-panel p-4 shadow-panel-sm">
      <div className="mb-2 flex items-center gap-1.5 text-caption font-medium text-secondary">
        <FileText className="size-3.5 text-muted" />
        <span>{firstHeading || "Proposed plan"}</span>
      </div>
      {callbacks.renderMarkdown ? (
        callbacks.renderMarkdown({
          content: md,
          isStreaming: false,
          sessionId: callbacks.sessionId,
          onOpenFile: callbacks.onOpenFile,
          onOpenArtifact: callbacks.onOpenArtifact,
          onOpenThread: callbacks.onOpenThread,
        })
      ) : (
        <div className="chat-markdown whitespace-pre-wrap break-words text-body text-primary">
          {md}
        </div>
      )}
    </div>
  )
}

export function renderTimelineHtmlRender(row: Row<"html-render">): ReactNode {
  const ref = row.htmlRender
  return (
    <div className="min-w-0 px-1">
      <div className="tk-viz-in max-w-[min(100%,44rem)] rounded-card border border-line bg-surface-panel p-3 shadow-panel-sm">
        <div className="text-caption font-medium text-secondary">{ref.title || "Visual"}</div>
      </div>
    </div>
  )
}
