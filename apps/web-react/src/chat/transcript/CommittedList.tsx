import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { AlertCircle } from "lucide-react"
import type { RunAttemptId, RunId } from "@tock/client/contracts/index"
import type { MessagesTimelineRow } from "@tock/client/timeline/MessagesTimeline.logic"
import type { Pending } from "@tock/client/tock/pending"
import {
  TimelineRowContent,
  TimelineRowCtx,
  type TimelineRowContextValue,
  type WorkGroupViewState,
} from "~/components/chat/Timeline"
import { cn } from "~/lib/utils"
import { useConnection, useThreadCommitted } from "~/state/app-store"
import { toggleSetItem, useTimelineProjection } from "./projection"
import {
  renderTimelineAssistantMeta,
  renderTimelineHtmlRender,
  renderTimelineMarkdown,
  renderTimelineMessage,
  renderTimelineProposedPlan,
  renderTimelineSentMessage,
} from "./renderers"
import type {
  MarkdownRenderProps,
  OpenFileTarget,
  PreserveDisclosureFn,
  SurfaceRenderProps,
} from "./types"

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
  readonly onPreserveDisclosure?: PreserveDisclosureFn
  readonly onRowCountChange?: () => void
  readonly className?: string
}

function estimateRowHeight(row: MessagesTimelineRow | undefined): number {
  if (!row) return 64
  switch (row.kind) {
    case "message":
      if (row.message.role === "user") {
        return Math.min(280, 48 + Math.ceil(row.message.text.length / 48) * 20)
      }
      return Math.min(480, 56 + Math.ceil(row.message.text.length / 64) * 22)
    case "turn-fold":
    case "attempt-fold":
    case "work-toggle":
    case "work-live":
    case "thinking":
    case "working":
    case "assistant-meta":
      return 36
    case "work":
      return row.isExpandedToolGroup ? Math.min(320, row.groupedEntries.length * 28 + 16) : 32
    case "sent-message":
    case "proposed-plan":
    case "html-render":
      return 160
    default:
      return 48
  }
}

/**
 * CRITICAL PERFORMANCE INVARIANT:
 * `<CommittedList>` subscribes ONLY to `useThreadCommitted(sessionId)` (and connection state).
 * It MUST NEVER subscribe to `useThreadLive(sessionId)`.
 * Every row is projected directly via T3 Code's `@tock/client` pipeline and rendered via
 * `<TimelineRowContent>` with `@tanstack/react-virtual`.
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
  onPreserveDisclosure,
  onRowCountChange,
  className,
}: CommittedListProps) {
  const committed = useThreadCommitted(sessionId)
  const connection = useConnection()
  const online = connection === "open"

  const [expandedWorkGroupIds, setExpandedWorkGroupIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [expandedRunIds, setExpandedRunIds] = useState<ReadonlySet<RunId>>(() => new Set())
  const [expandedAttemptIds, setExpandedAttemptIds] = useState<ReadonlySet<RunAttemptId>>(
    () => new Set(),
  )

  const workGroupViewStateRef = useRef<WorkGroupViewState>({
    scrollPositions: new Map(),
    expandedEntries: new Set(),
  })

  useEffect(() => {
    setExpandedWorkGroupIds(new Set())
    setExpandedRunIds(new Set())
    setExpandedAttemptIds(new Set())
    workGroupViewStateRef.current = {
      scrollPositions: new Map(),
      expandedEntries: new Set(),
    }
  }, [sessionId])

  const projected = useTimelineProjection({
    sessionId,
    entries: committed.entries,
    live: null,
    steps: committed.steps,
    placed: committed.placed,
    parting: null,
    pending: committed.pending,
    online,
    expandedWorkGroupIds,
    expandedRunIds,
    expandedAttemptIds,
  })

  const pendingById = useMemo(() => {
    const map = new Map<string, Pending>()
    for (const item of committed.pending) map.set(item.id, item)
    return map
  }, [committed.pending])

  const onToggleWorkGroup = useCallback(
    (groupId: string, rowId: string) => {
      onPreserveDisclosure?.(
        rowId,
        expandedWorkGroupIds.has(groupId) ? undefined : { contentKey: `${groupId}:details` },
      )
      setExpandedWorkGroupIds((prev) => toggleSetItem(prev, groupId))
    },
    [expandedWorkGroupIds, onPreserveDisclosure],
  )

  const onToggleTurnFold = useCallback(
    (runId: RunId) => {
      onPreserveDisclosure?.(`turn-fold:${runId}`)
      setExpandedRunIds((prev) => toggleSetItem(prev, runId))
    },
    [onPreserveDisclosure],
  )

  const onToggleAttemptFold = useCallback(
    (attemptId: string) => {
      onPreserveDisclosure?.(`attempt-fold:${attemptId}`)
      setExpandedAttemptIds((prev) => toggleSetItem(prev, attemptId as RunAttemptId))
    },
    [onPreserveDisclosure],
  )

  const onToggleWorkEntry = useCallback(
    (entryId: string, collapsed: boolean) => {
      if (typeof document === "undefined") return
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(entryId)
          : entryId
      const rowId = scrollElement
        ?.querySelector(`[data-work-entry-id="${escaped}"]`)
        ?.closest("[data-timeline-row-id]")
        ?.getAttribute("data-timeline-row-id")
      if (rowId) onPreserveDisclosure?.(rowId, collapsed ? undefined : { entryId })
    },
    [onPreserveDisclosure, scrollElement],
  )

  const rowCtx = useMemo<TimelineRowContextValue>(
    () => ({
      sessionId,
      workspaceRoot: undefined,
      isWorking: projected.input.isWorking,
      hasLiveWork: projected.hasLiveWork,
      hasLiveStep: projected.hasLiveStep,
      activeTurnStartedAt: projected.input.activeTurnStartedAt,
      latestRunId: projected.input.latestRun?.runId ?? null,
      liveAnswerPreview: projected.liveAnswerPreview,
      pendingApprovals: projected.pendingApprovals,
      workGroupViewState: workGroupViewStateRef.current,
      onToggleWorkGroup,
      onToggleTurnFold,
      onToggleAttemptFold,
      onToggleWorkEntry,
      Markdown: (markdownProps) =>
        renderTimelineMarkdown(markdownProps, {
          sessionId,
          renderMarkdown,
          onOpenFile,
          onOpenArtifact,
          onOpenThread,
          onOpenImage,
        }),
      renderMessage: (row) =>
        renderTimelineMessage(row, {
          sessionId,
          timelineInput: projected.input,
          pendingById,
          renderMarkdown,
          renderSurface,
          onOpenFile,
          onOpenArtifact,
          onOpenThread,
          onOpenImage,
        }),
      renderAssistantMeta: (row) => renderTimelineAssistantMeta(row, sessionId),
      renderProposedPlan: (row) =>
        renderTimelineProposedPlan(row, {
          sessionId,
          renderMarkdown,
          onOpenFile,
          onOpenArtifact,
          onOpenThread,
        }),
      renderHtmlRender: (row) => renderTimelineHtmlRender(row),
      renderSentMessage: (row) =>
        renderTimelineSentMessage(row, {
          sessionId,
          timelineInput: projected.input,
          renderSurface,
        }),
    }),
    [
      onOpenArtifact,
      onOpenFile,
      onOpenImage,
      onOpenThread,
      onToggleAttemptFold,
      onToggleTurnFold,
      onToggleWorkEntry,
      onToggleWorkGroup,
      pendingById,
      projected.hasLiveStep,
      projected.hasLiveWork,
      projected.input,
      projected.liveAnswerPreview,
      projected.pendingApprovals,
      renderMarkdown,
      renderSurface,
      sessionId,
    ],
  )

  const rows = projected.rows

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollElement,
    estimateSize: (index) => estimateRowHeight(rows[index]),
    getItemKey: (index) => rows[index]?.id ?? index,
    overscan: 8,
    paddingStart: topPadding,
    initialRect: { width: 720, height: 800 },
  })

  const totalSize = virtualizer.getTotalSize()

  useEffect(() => {
    if (rows.length > 0 && totalSize > 0) {
      onRowCountChange?.()
    }
  }, [onRowCountChange, rows.length, totalSize])

  const virtualItems = virtualizer.getVirtualItems()

  if (rows.length === 0 && !committed.error) {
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
    <TimelineRowCtx value={rowCtx}>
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
              <TimelineRowContent row={row} />
            </div>
          )
        })}
      </div>

      {committed.error && (
        <div
          role="alert"
          className="tk-viz-in mb-3 flex max-w-[min(100%,44rem)] items-start gap-2.5 rounded-card border border-danger bg-danger p-3 text-footnote text-danger"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0">
            <div className="font-medium">Error</div>
            <div className="break-words text-caption opacity-90">{committed.error}</div>
          </div>
        </div>
      )}
    </TimelineRowCtx>
  )
}
