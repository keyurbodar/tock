import { useEffect, useMemo, type ReactNode } from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { AlertCircle, CalendarClock, FileText, Mail, Sparkles, Square } from "lucide-react"
import type { TockTimelineCard } from "@tock/client/tock/turnItems"
import { cn } from "~/lib/utils"
import { useThreadCommitted } from "~/state/app-store"
import { MessageBubble } from "./MessageBubble"
import {
  normalizeCommittedRows,
  type MarkdownRenderProps,
  type NormalizedRow,
  type OpenFileTarget,
  type SurfaceRenderProps,
} from "./types"
import { WorkLog } from "./WorkLog"

export interface CommittedListProps {
  readonly sessionId: string
  readonly scrollElement: HTMLElement | null
  readonly topPadding?: number
  readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
  readonly renderSurface?: (props: SurfaceRenderProps) => ReactNode
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
  readonly onRowCountChange?: () => void
  readonly className?: string
}

function estimateRowHeight(row: NormalizedRow | undefined): number {
  if (!row) return 72
  switch (row.kind) {
    case "day":
      return 40
    case "user":
      return Math.min(280, 48 + Math.ceil(row.text.length / 48) * 20 + (row.attachments.length > 0 ? 44 : 0))
    case "assistant":
      return Math.min(480, 56 + Math.ceil(row.text.length / 64) * 22)
    case "worklog":
      return 40
    case "card":
      return 180
    case "plan":
      return 160
    case "error":
      return 76
    case "interrupt":
      return 36
    default: {
      const _exhaustive: never = row
      return _exhaustive
    }
  }
}

function CardFallback({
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
            <p className="mt-1.5 text-footnote text-secondary break-words">{card.prompt}</p>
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
            <p className="mt-1 text-footnote text-secondary break-words">{card.description}</p>
          )}
        </div>
      )
  }
}

/**
 * CRITICAL PERFORMANCE INVARIANT:
 * `<CommittedList>` subscribes ONLY to `useThreadCommitted(sessionId)`.
 * It MUST NEVER subscribe to `useThreadLive(sessionId)`.
 * Virtualized with `@tanstack/react-virtual` using dynamic `measureElement`.
 */
export function CommittedList({
  sessionId,
  scrollElement,
  topPadding = 16,
  renderMarkdown,
  renderSurface,
  onOpenFile,
  onOpenArtifact,
  onOpenThread,
  onOpenImage,
  onRowCountChange,
  className,
}: CommittedListProps) {
  const committed = useThreadCommitted(sessionId)

  const { rows } = useMemo(
    () =>
      normalizeCommittedRows({
        sessionId,
        entries: committed.entries,
        steps: committed.steps,
        placed: committed.placed,
        pending: committed.pending,
        error: committed.error,
      }),
    [sessionId, committed.entries, committed.steps, committed.placed, committed.pending, committed.error],
  )

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollElement,
    estimateSize: (index) => estimateRowHeight(rows[index]),
    getItemKey: (index) => rows[index]?.id ?? index,
    overscan: 8,
    paddingStart: topPadding,
  })

  const totalSize = virtualizer.getTotalSize()

  useEffect(() => {
    if (rows.length > 0 && totalSize > 0) {
      onRowCountChange?.()
    }
  }, [onRowCountChange, rows.length, totalSize])

  const virtualItems = virtualizer.getVirtualItems()

  if (rows.length === 0) {
    if (!committed.loaded) {
      return (
        <div className={cn("flex flex-col gap-3 pt-16 pb-4", className)} aria-busy="true">
          <div className="ml-auto h-9 w-48 animate-skeleton rounded-bubble bg-fill-control" />
          <div className="h-14 w-72 animate-skeleton rounded-bubble bg-fill-control" />
        </div>
      )
    }
    return <div style={{ height: topPadding }} aria-hidden="true" />
  }

  return (
    <div
      data-committed-list=""
      className={cn("relative w-full", className)}
      style={{ height: `${virtualizer.getTotalSize()}px` }}
      role="log"
      aria-live="off"
    >
      {virtualItems.map((virtualRow) => {
        const row = rows[virtualRow.index]
        if (!row) return null

        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={virtualizer.measureElement}
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${virtualRow.start}px)` }}
          >
            {renderRow(row, {
              sessionId,
              renderMarkdown,
              renderSurface,
              onOpenFile,
              onOpenArtifact,
              onOpenThread,
              onOpenImage,
            })}
          </div>
        )
      })}
    </div>
  )
}

function renderRow(
  row: NormalizedRow,
  ctx: {
    readonly sessionId: string
    readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
    readonly renderSurface?: (props: SurfaceRenderProps) => ReactNode
    readonly onOpenFile?: (file: OpenFileTarget) => void
    readonly onOpenArtifact?: (artifactId: string, title?: string) => void
    readonly onOpenThread?: (threadId: string) => void
    readonly onOpenImage?: (src: string, alt: string) => void
  },
): ReactNode {
  switch (row.kind) {
    case "day":
      return (
        <div className="my-3 flex items-center justify-center">
          <span className="rounded-full bg-fill-control px-3 py-0.5 text-2xs font-medium text-muted">
            {row.label}
          </span>
        </div>
      )

    case "user":
      return (
        <MessageBubble
          role="user"
          text={row.text}
          messageRef={row.id}
          sessionId={ctx.sessionId}
          timestamp={row.timestamp}
          attachments={row.attachments}
          tail={row.tail}
          groupNext={row.groupNext}
          status={row.status}
          isRoutine={row.isRoutine}
          renderMarkdown={ctx.renderMarkdown}
          onOpenFile={ctx.onOpenFile}
          onOpenThread={ctx.onOpenThread}
          onOpenImage={ctx.onOpenImage}
        />
      )

    case "assistant":
      return (
        <MessageBubble
          role="assistant"
          text={row.text}
          messageRef={row.id}
          timestamp={row.timestamp}
          sessionId={ctx.sessionId}
          renderMarkdown={ctx.renderMarkdown}
          onOpenFile={ctx.onOpenFile}
          onOpenArtifact={ctx.onOpenArtifact}
          onOpenThread={ctx.onOpenThread}
          onOpenImage={ctx.onOpenImage}
        />
      )

    case "worklog":
      return <WorkLog steps={row.steps} />

    case "card":
      return (
        <CardFallback
          card={row.card}
          sessionId={ctx.sessionId}
          renderSurface={ctx.renderSurface}
        />
      )

    case "plan":
      return (
        <div className="tk-viz-in mb-3 max-w-[min(100%,44rem)] rounded-card border border-line bg-surface-panel p-4 shadow-panel-sm">
          <div className="mb-2 flex items-center gap-1.5 text-caption font-medium text-secondary">
            <FileText className="size-3.5 text-muted" />
            <span>Proposed plan</span>
          </div>
          {ctx.renderMarkdown ? (
            ctx.renderMarkdown({
              content: row.markdown,
              isStreaming: false,
              sessionId: ctx.sessionId,
              onOpenFile: ctx.onOpenFile,
              onOpenArtifact: ctx.onOpenArtifact,
              onOpenThread: ctx.onOpenThread,
            })
          ) : (
            <div className="chat-markdown whitespace-pre-wrap break-words text-body text-primary">
              {row.markdown}
            </div>
          )}
        </div>
      )

    case "error":
      return (
        <div
          role="alert"
          className="tk-viz-in mb-3 flex max-w-[min(100%,44rem)] items-start gap-2.5 rounded-card border border-danger bg-danger p-3 text-footnote text-danger"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0">
            {row.title && <div className="font-medium">{row.title}</div>}
            <div className="text-caption opacity-90 break-words">{row.message}</div>
          </div>
        </div>
      )

    case "interrupt":
      return (
        <div className="mb-3 flex items-center gap-1.5 pl-1 text-caption text-muted">
          <Square className="size-3" />
          <span>{row.message}</span>
        </div>
      )

    default: {
      const _exhaustive: never = row
      return _exhaustive
    }
  }
}
