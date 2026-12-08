import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react"
import {
  LegendList,
  type LegendListRef,
  type MaintainScrollAtEndOptions,
} from "@legendapp/list/react"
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
  readonly listRef?: RefObject<LegendListRef | null>
  readonly scrollRef?: RefObject<HTMLElement | null>
  readonly topPadding?: number
  readonly disclosure?: SharedDisclosureProps
  readonly followEnd?: boolean
  readonly listFooter?: ReactElement | null
  readonly onScrollViewport?: (node?: HTMLElement | null) => void
  readonly onViewportAttach?: (node: HTMLElement | null) => void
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

/** T3 Code's exact keyExtractor (MessagesTimeline.tsx:1590). */
function keyExtractor(item: MessagesTimelineRow): string {
  return item.id
}

/**
 * T3 Code's exact getItemType (MessagesTimeline.tsx:1596):
 * LegendList estimates unmeasured rows from their type's average. Long messages of equal length
 * can differ in height by orders of magnitude, so each gets its own type to avoid nested-update loops.
 */
function getItemType(item: MessagesTimelineRow): string {
  if (item.kind !== "message") return item.kind
  const lengthBucket = Math.max(0, Math.floor(Math.log2(item.message.text.length / 1000)))
  return lengthBucket < 2
    ? `message:${item.message.role}:${lengthBucket}`
    : `message:${item.message.id}`
}

/** T3 Code's exact TIMELINE_MAINTAIN_SCROLL_AT_END (MessagesTimeline.tsx:196). */
const TIMELINE_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: {
    dataChange: true,
    footerLayout: false,
    itemLayout: true,
    layout: true,
  },
} as const satisfies MaintainScrollAtEndOptions

/**
 * CRITICAL PERFORMANCE INVARIANT:
 * `<CommittedList>` subscribes ONLY to `useThreadCommitted(sessionId)` (and connection state).
 * It MUST NEVER subscribe to `useThreadLive(sessionId)`.
 * Every committed row is projected via T3 Code's `@tock/client` pipeline and virtualized with
 * T3 Code's exact `@legendapp/list/react` `<LegendList>` (`maintainVisibleContentPosition`,
 * `maintainScrollAtEnd`, `getItemType`), while `listFooter` mounts `<LiveTurn>` in the same
 * scroll container so 60Hz streaming causes 0 re-renders and 0 DOM mutations in committed rows.
 */
export const CommittedList = memo(function CommittedList({
  sessionId,
  listRef: externalListRef,
  scrollRef,
  topPadding = 56,
  disclosure,
  followEnd = true,
  listFooter = null,
  onScrollViewport,
  onViewportAttach,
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

  const internalListRef = useRef<LegendListRef | null>(null)
  const attachList = useCallback(
    (instance: LegendListRef | null) => {
      internalListRef.current = instance
      if (externalListRef) externalListRef.current = instance
      const scrollable = instance?.getScrollableNode() ?? null
      onViewportAttach?.(scrollable)
    },
    [externalListRef, onViewportAttach],
  )

  useLayoutEffect(() => {
    const scrollable = internalListRef.current?.getScrollableNode() ?? null
    if (scrollable) onViewportAttach?.(scrollable)
  }, [onViewportAttach, sessionId])

  const handleLegendScroll = useCallback(() => {
    const scrollable = internalListRef.current?.getScrollableNode() ?? null
    if (scrollable) onViewportAttach?.(scrollable)
    onScrollViewport?.(scrollable)
  }, [onScrollViewport, onViewportAttach])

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
      const root = scrollRef?.current ?? internalListRef.current?.getScrollableNode()
      const rowId = root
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

  const renderItem = useCallback(
    ({ item }: { readonly item: MessagesTimelineRow }) => (
      <div
        data-committed-row=""
        className="mx-auto w-full max-w-[var(--chat-content-max-width)] px-3 sm:px-5"
      >
        <TimelineRowContent row={item} />
      </div>
    ),
    [],
  )

  const listHeader = useMemo(
    () => <div aria-hidden="true" style={{ height: topPadding }} />,
    [topPadding],
  )

  const listEmpty = useMemo(() => {
    if (committed.error) return null
    if (!committed.loaded) {
      return (
        <div
          className="mx-auto flex w-full max-w-[var(--chat-content-max-width)] flex-col gap-3 px-3 pt-4 pb-4 sm:px-5"
          aria-busy="true"
        >
          <div className="ml-auto h-9 w-48 animate-skeleton rounded-bubble bg-fill-control" />
          <div className="h-14 w-72 animate-skeleton rounded-bubble bg-fill-control" />
        </div>
      )
    }
    return null
  }, [committed.error, committed.loaded])

  const combinedFooter = useMemo(
    () => (
      <>
        {committed.error ? (
          <div className="mx-auto w-full max-w-[var(--chat-content-max-width)] px-3 sm:px-5">
            <div
              role="alert"
              className="mt-3 flex items-center gap-2 rounded-card border border-line bg-surface-1 px-3 py-2 text-footnote text-danger"
            >
              <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">{committed.error}</span>
            </div>
          </div>
        ) : null}
        {listFooter}
      </>
    ),
    [committed.error, listFooter],
  )

  return (
    <TimelineRowCtx value={rowCtx}>
      <LegendList<MessagesTimelineRow>
        key={sessionId}
        ref={attachList}
        data={rows}
        extraData={rowCtx}
        keyExtractor={keyExtractor}
        getItemType={getItemType}
        renderItem={renderItem}
        estimatedItemSize={90}
        initialScrollAtEnd
        maintainScrollAtEnd={followEnd ? TIMELINE_MAINTAIN_SCROLL_AT_END : false}
        maintainVisibleContentPosition
        maintainScrollAtEndThreshold={0.05}
        onScroll={handleLegendScroll}
        onItemSizeChanged={onRowsResize}
        tabIndex={-1}
        role="log"
        aria-live="off"
        data-timeline-viewport=""
        data-timeline-column=""
        data-committed-list=""
        className={cn(
          "messages-timeline-scroll relative h-full min-h-0 flex-1 overflow-x-hidden overscroll-y-contain [overflow-anchor:none]",
          className,
        )}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={combinedFooter}
      />
    </TimelineRowCtx>
  )
})
