import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react"
import { Virtualizer, type VirtualizerHandle } from "virtua"
import { AlertCircle } from "lucide-react"
import type { RunAttemptId, RunId } from "@tock/client/contracts/index"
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

export interface SharedDisclosureProps {
  readonly expandedWorkGroupIds: ReadonlySet<string>
  readonly expandedRunIds: ReadonlySet<RunId>
  readonly expandedAttemptIds: ReadonlySet<RunAttemptId>
  readonly workGroupViewState: WorkGroupViewState
  readonly onToggleWorkGroup: (groupId: string, rowId: string) => void
  readonly onToggleTurnFold: (runId: RunId) => void
  readonly onToggleAttemptFold: (attemptId: string) => void
  readonly onToggleWorkEntry: (entryId: string, collapsed: boolean) => void
}

export interface CommittedListProps {
  readonly sessionId: string
  readonly scrollRef: RefObject<HTMLElement | null>
  readonly topPadding?: number
  readonly disclosure?: SharedDisclosureProps
  readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
  readonly renderSurface?: (props: SurfaceRenderProps) => ReactNode
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
  readonly onPreserveDisclosure?: PreserveDisclosureFn
  readonly onRowsResize?: () => void
  readonly className?: string
}

/**
 * CRITICAL PERFORMANCE INVARIANT:
 * `<CommittedList>` subscribes ONLY to `useThreadCommitted(sessionId)` (and connection state).
 * It MUST NEVER subscribe to `useThreadLive(sessionId)`.
 * Every row is projected directly via T3 Code's `@tock/client` pipeline and rendered via
 * `<TimelineRowContent>` with `virtua`'s `<Virtualizer>`.
 */
export const CommittedList = memo(function CommittedList({
  sessionId,
  scrollRef,
  topPadding = 16,
  disclosure,
  renderMarkdown,
  renderSurface,
  onOpenFile,
  onOpenArtifact,
  onOpenThread,
  onOpenImage,
  onPreserveDisclosure,
  onRowsResize,
  className,
}: CommittedListProps) {
  const committed = useThreadCommitted(sessionId)
  const connection = useConnection()
  const online = connection === "open"

  const listRef = useRef<VirtualizerHandle | null>(null)
  const [localExpandedWorkGroupIds, setLocalExpandedWorkGroupIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [localExpandedRunIds, setLocalExpandedRunIds] = useState<ReadonlySet<RunId>>(
    () => new Set(),
  )
  const [localExpandedAttemptIds, setLocalExpandedAttemptIds] = useState<
    ReadonlySet<RunAttemptId>
  >(() => new Set())

  const localWorkGroupViewStateRef = useRef<WorkGroupViewState>({
    scrollPositions: new Map(),
    expandedEntries: new Set(),
  })

  useEffect(() => {
    if (disclosure) return
    setLocalExpandedWorkGroupIds(new Set())
    setLocalExpandedRunIds(new Set())
    setLocalExpandedAttemptIds(new Set())
    localWorkGroupViewStateRef.current = {
      scrollPositions: new Map(),
      expandedEntries: new Set(),
    }
  }, [disclosure, sessionId])

  const expandedWorkGroupIds = disclosure?.expandedWorkGroupIds ?? localExpandedWorkGroupIds
  const expandedRunIds = disclosure?.expandedRunIds ?? localExpandedRunIds
  const expandedAttemptIds = disclosure?.expandedAttemptIds ?? localExpandedAttemptIds
  const workGroupViewState = disclosure?.workGroupViewState ?? localWorkGroupViewStateRef.current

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

  const localOnToggleWorkGroup = useCallback(
    (groupId: string, rowId: string) => {
      onPreserveDisclosure?.(
        rowId,
        expandedWorkGroupIds.has(groupId) ? undefined : { contentKey: `${groupId}:details` },
      )
      setLocalExpandedWorkGroupIds((prev) => toggleSetItem(prev, groupId))
    },
    [expandedWorkGroupIds, onPreserveDisclosure],
  )

  const localOnToggleTurnFold = useCallback(
    (runId: RunId) => {
      onPreserveDisclosure?.(`turn-fold:${runId}`)
      setLocalExpandedRunIds((prev) => toggleSetItem(prev, runId))
    },
    [onPreserveDisclosure],
  )

  const localOnToggleAttemptFold = useCallback(
    (attemptId: string) => {
      onPreserveDisclosure?.(`attempt-fold:${attemptId}`)
      setLocalExpandedAttemptIds((prev) => toggleSetItem(prev, attemptId as RunAttemptId))
    },
    [onPreserveDisclosure],
  )

  const localOnToggleWorkEntry = useCallback(
    (entryId: string, collapsed: boolean) => {
      if (typeof document === "undefined") return
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(entryId)
          : entryId
      const rowId = scrollRef.current
        ?.querySelector(`[data-work-entry-id="${escaped}"]`)
        ?.closest("[data-timeline-row-id]")
        ?.getAttribute("data-timeline-row-id")
      if (rowId) onPreserveDisclosure?.(rowId, collapsed ? undefined : { entryId })
    },
    [onPreserveDisclosure, scrollRef],
  )

  const onToggleWorkGroup = disclosure?.onToggleWorkGroup ?? localOnToggleWorkGroup
  const onToggleTurnFold = disclosure?.onToggleTurnFold ?? localOnToggleTurnFold
  const onToggleAttemptFold = disclosure?.onToggleAttemptFold ?? localOnToggleAttemptFold
  const onToggleWorkEntry = disclosure?.onToggleWorkEntry ?? localOnToggleWorkEntry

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
      workGroupViewState,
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
      workGroupViewState,
    ],
  )

  const rows = projected.rows

  const keepMounted = useMemo(() => {
    if (rows.length === 0) return undefined
    // Keep the active tail (up to 40 rows) mounted so virtua's directional scroll buffer
    // never unmounts/remounts recent committed rows while LiveTurn auto-scrolls at 60Hz.
    const start = Math.max(0, rows.length - 40)
    const indices: number[] = []
    for (let i = start; i < rows.length; i += 1) indices.push(i)
    return indices
  }, [rows.length])

  if (rows.length === 0 && !committed.error) {
    if (!committed.loaded) {
      return (
        <div className={cn("flex flex-col gap-3 pt-4 pb-4", className)} aria-busy="true">
          <div className="ml-auto h-9 w-48 animate-skeleton rounded-bubble bg-fill-control" />
          <div className="h-14 w-72 animate-skeleton rounded-bubble bg-fill-control" />
        </div>
      )
    }
    return null
  }

  return (
    <TimelineRowCtx value={rowCtx}>
      <div
        data-committed-list=""
        className={cn("w-full *:pointer-events-auto!", className)}
        role="log"
        aria-live="off"
      >
        <Virtualizer
          ref={listRef}
          data={rows}
          scrollRef={scrollRef}
          startMargin={topPadding}
          bufferSize={2400}
          itemSize={96}
          keepMounted={keepMounted}
          onResize={onRowsResize}
        >
          {(row) => (
            <div
              key={row.id}
              className="flex min-w-0 max-w-full flex-col"
              data-transcript-key={row.id}
            >
              <TimelineRowContent row={row} />
            </div>
          )}
        </Virtualizer>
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
})
