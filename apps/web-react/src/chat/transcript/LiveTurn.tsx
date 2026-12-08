import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import type { EntryRecord, StepsById } from "@tock/protocol"
import type { RunAttemptId, RunId } from "@tock/client/contracts/index"
import type { Pending } from "@tock/client/tock/pending"
import {
  TimelineRowContent,
  TimelineRowCtx,
  type TimelineRowContextValue,
  type WorkGroupViewState,
} from "~/components/chat/Timeline"
import { cn } from "~/lib/utils"
import { useThreadLive } from "~/state/app-store"
import type { SharedDisclosureProps } from "./CommittedList"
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

const EMPTY_ENTRIES: readonly EntryRecord[] = []
const EMPTY_STEPS: StepsById = {}
const EMPTY_PLACED: Readonly<Record<string, string>> = {}
const EMPTY_PENDING: readonly Pending[] = []

export interface LiveTurnProps {
  readonly sessionId: string
  readonly disclosure?: SharedDisclosureProps
  readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
  readonly renderSurface?: (props: SurfaceRenderProps) => ReactNode
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
  readonly onPreserveDisclosure?: PreserveDisclosureFn
  readonly onContentChange?: () => void
  readonly className?: string
}

/**
 * CRITICAL PERFORMANCE INVARIANT:
 * `<LiveTurn>` subscribes ONLY to `useThreadLive(sessionId)`.
 * It renders below the virtualized `<CommittedList>` inside the same scroll container,
 * projecting the active run through T3 Code's exact `@tock/client` pipeline so
 * `<CommittedList>` suffers 0 re-renders and 0 DOM mutations during 60Hz streaming.
 */
export function LiveTurn({
  sessionId,
  disclosure,
  renderMarkdown,
  renderSurface,
  onOpenFile,
  onOpenArtifact,
  onOpenThread,
  onOpenImage,
  onPreserveDisclosure,
  onContentChange,
  className,
}: LiveTurnProps) {
  const liveSlice = useThreadLive(sessionId)
  const { live, streamingRev, parting, runActive } = liveSlice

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

  const turnStartedAtRef = useRef<string | null>(null)
  if (runActive && turnStartedAtRef.current === null) {
    turnStartedAtRef.current = new Date().toISOString()
  } else if (!runActive) {
    turnStartedAtRef.current = null
  }

  useEffect(() => {
    if (!disclosure) {
      setLocalExpandedWorkGroupIds(new Set())
      setLocalExpandedRunIds(new Set())
      setLocalExpandedAttemptIds(new Set())
      localWorkGroupViewStateRef.current = {
        scrollPositions: new Map(),
        expandedEntries: new Set(),
      }
    }
    turnStartedAtRef.current = null
  }, [disclosure, sessionId])

  const expandedWorkGroupIds = disclosure?.expandedWorkGroupIds ?? localExpandedWorkGroupIds
  const expandedRunIds = disclosure?.expandedRunIds ?? localExpandedRunIds
  const expandedAttemptIds = disclosure?.expandedAttemptIds ?? localExpandedAttemptIds
  const workGroupViewState = disclosure?.workGroupViewState ?? localWorkGroupViewStateRef.current

  const projected = useTimelineProjection({
    sessionId: `${sessionId}:live`,
    entries: EMPTY_ENTRIES,
    live,
    steps: EMPTY_STEPS,
    placed: EMPTY_PLACED,
    parting,
    pending: EMPTY_PENDING,
    online: true,
    expandedWorkGroupIds,
    expandedRunIds,
    expandedAttemptIds,
    fallbackActiveTurnStartedAt: turnStartedAtRef.current,
  })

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
      const rowId = document
        .querySelector(`[data-live-turn="true"] [data-work-entry-id="${escaped}"]`)
        ?.closest("[data-timeline-row-id]")
        ?.getAttribute("data-timeline-row-id")
      if (rowId) onPreserveDisclosure?.(rowId, collapsed ? undefined : { entryId })
    },
    [onPreserveDisclosure],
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

  const hasContent = (live !== null || parting !== null || runActive) && projected.rows.length > 0

  useEffect(() => {
    if (hasContent) {
      onContentChange?.()
    }
  }, [hasContent, onContentChange, streamingRev, projected.rows.length])

  if (!hasContent) return null

  return (
    <TimelineRowCtx value={rowCtx}>
      <div className={cn("flex w-full flex-col", className)} data-live-turn="true">
        {projected.rows.map((row) => (
          <TimelineRowContent key={row.id} row={row} />
        ))}
      </div>
    </TimelineRowCtx>
  )
}
