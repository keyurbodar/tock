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
import { isConnected } from "~/backend/connection-model"
import {
  LegendList,
  type LegendListRef,
  type MaintainScrollAtEndOptions,
} from "@legendapp/list/react"
import type { LiveState, SubagentRecord } from "@kiko/protocol"
import type { RunAttemptId, RunId } from "@kiko/client/contracts/index"
import {
  isTimelineMinimapTurnVisible,
  resolveTimelineMinimapCurrentIndex,
  resolveTimelineMinimapHasPersistentGutter,
  resolveTimelineMinimapHitStrip,
  resolveTimelineMinimapVisibleRange,
  TIMELINE_MINIMAP_TARGET_OFFSET,
  type MessagesTimelineRow,
} from "@kiko/client/timeline/MessagesTimeline.logic"
import type { Pending } from "@kiko/client/tock/pending"
import {
  TimelineRowContent,
  TimelineRowCtx,
  type TimelineRowContextValue,
  type WorkGroupViewState,
} from "~/components/chat/Timeline"
import { ErrorBoundary } from "~/components/ui/error-boundary"
import { TimelineMinimap } from "~/components/chat/TimelineMinimap"
import { deriveTimelineMinimapItems, type TimelineMinimapItem } from "~/components/chat/timelineMinimapItems"
import { forwardWheelToTimeline } from "~/components/chat/timelineMinimapWheel"
import { SecretRequestCard } from "~/chat/cards/SecretRequestCard"
import { registerQuotedMessageScroller } from "~/chat/quote"
import { prefersReducedMotion } from "~/lib/motion"
import { cn } from "~/lib/utils"
import {
  setThreadPendingCards,
  useConnection,
  loadOlder,
  useThreadCommitted,
  useThreadLiveStructure,
  useThreadSubagents,
} from "~/state/app-store"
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
  readonly emptyState?: ReactNode
  readonly isNewEmptySession?: boolean
  readonly listHeaderContent?: ReactNode
  readonly listFooter?: ReactElement | null
  readonly onScrollViewport?: (node?: HTMLElement | null) => void
  readonly onViewportAttach?: (node: HTMLElement | null) => void
  readonly onMinimapNavigate?: () => void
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

/** True only when a `LiveState` snapshot carries an active run, streaming message, or tool slots. */
function hasActiveLiveContent(live: LiveState | null): boolean {
  if (!live) return false
  return Boolean(
    live.run !== undefined ||
      live.generation?.message !== undefined ||
      (live.tools && live.tools.length > 0),
  )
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
  if (item.kind === "html-render" || item.kind === "sent-message") {
    return `${item.kind}:${item.id}`
  }
  if (item.kind !== "message") return item.kind
  if (item.message.streaming) return `message:streaming:${item.message.id}`
  const textLength =
    typeof item.message?.text === "string" ? item.message.text.length : 0
  const lengthBucket = Math.max(0, Math.floor(Math.log2(textLength / 1000)))
  return lengthBucket < 2
    ? `message:${item.message.role}:${lengthBucket}`
    : `message:${item.message.id}`
}

function isLiveTimelineRow(item: MessagesTimelineRow): boolean {
  return (
    item.kind === "working" ||
    item.kind === "thinking" ||
    item.kind === "work-live" ||
    (item.kind === "message" && Boolean(item.message.streaming))
  )
}

/**
 * Port of t3code:MessagesTimeline.tsx useSelectedTimelineRowIds:
 * LegendList recycles a row's container once it leaves the draw buffer, which moves a native
 * selection's ends onto other rows. Pin the selected rows while a non-collapsed selection covers them.
 */
function useSelectedTimelineRowIds(viewport: HTMLElement | null): readonly string[] {
  const [rowIds, setRowIds] = useState<readonly string[]>([])
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- selectionchange listener tracks which rows the DOM selection covers
  useEffect(() => {
    if (!viewport || typeof document === "undefined") return
    const update = () => {
      const selection = document.getSelection()
      const range =
        selection && !selection.isCollapsed && selection.rangeCount > 0
          ? selection.getRangeAt(0)
          : null
      const next: string[] = []
      if (range?.intersectsNode(viewport)) {
        for (const row of viewport.querySelectorAll<HTMLElement>("[data-timeline-row-id]")) {
          const rowId = row.dataset.timelineRowId
          if (rowId && range.intersectsNode(row)) next.push(rowId)
        }
      }
      setRowIds((current) =>
        current.length === next.length && current.every((id, i) => id === next[i]) ? current : next,
      )
    }
    document.addEventListener("selectionchange", update)
    return () => {
      document.removeEventListener("selectionchange", update)
      setRowIds([])
    }
  }, [viewport])
  return rowIds
}

function timelineRowSpanIndices(
  rows: ReadonlyArray<MessagesTimelineRow>,
  rowIds: readonly string[],
): number[] {
  if (rowIds.length === 0) return []
  const selected = new Set(rowIds)
  const first = rows.findIndex((row) => selected.has(row.id))
  const last = rows.findLastIndex((row) => selected.has(row.id))
  if (first < 0) return []
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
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

const TIMELINE_MAINTAIN_VISIBLE_CONTENT_POSITION = {
  data: true,
  size: true,
} as const

/**
 * CRITICAL PERFORMANCE & PARITY INVARIANT (mirrors T3 Code's MessagesTimeline.tsx):
 * `<CommittedList>` subscribes ONLY to `useThreadCommitted(sessionId)` and
 * `useThreadLiveStructure(sessionId)` (NEVER `useThreadLive`).
 * - Committed entries and the active run are projected together in ONE unified `<LegendList>`,
 *   so mid-turn committed tool calls stay inside the active `Working for Xs` turn instead of
 *   prematurely folding into a stopped `Worked for ...` row.
 * - Because `liveStructure` holds the trailing streaming text/reasoning block structure constant
 *   while its text grows, 60Hz token streaming triggers 0 re-renders in `<CommittedList>` and
 *   0 DOM mutations in committed rows; only the single streaming row updates via `useLiveMessageText`
 *   / `useLiveReasoningText`.
 */
export const CommittedList = memo(function CommittedList({
  sessionId,
  listRef: externalListRef,
  scrollRef,
  topPadding = 56,
  disclosure,
  followEnd = true,
  emptyState = null,
  isNewEmptySession = false,
  listHeaderContent = null,
  listFooter = null,
  onScrollViewport,
  onViewportAttach,
  onMinimapNavigate,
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
  const liveStructure = useThreadLiveStructure(sessionId)
  const subagents = useThreadSubagents(sessionId)
  const connection = useConnection()
  const online = isConnected(connection)

  const subagentsByCallId = useMemo(() => {
    if (subagents.length === 0) return undefined
    const map = new Map<string, SubagentRecord>()
    for (const sub of subagents) {
      if (sub.callId) map.set(sub.callId, sub)
    }
    return map
  }, [subagents])

  const subagentsById = useMemo(() => {
    const map = new Map<string, SubagentRecord>()
    for (const sub of subagents) {
      map.set(sub.taskId, sub)
      if (sub.callId) map.set(sub.callId, sub)
      if (sub.childThreadId) map.set(sub.childThreadId, sub)
    }
    return map
  }, [subagents])

  const turnStartedAtRef = useRef<string | null>(null)
  const hasSending =
    online &&
    committed.pending.some((item) => item.status === "sending" || item.status === "queued")
  const isTurnActive = liveStructure.runActive || hasSending
  if (isTurnActive && turnStartedAtRef.current === null) {
    turnStartedAtRef.current = new Date().toISOString()
  } else if (!isTurnActive) {
    turnStartedAtRef.current = null
  }

  const internalListRef = useRef<LegendListRef | null>(null)
  const [viewportElement, setViewportElement] = useState<HTMLElement | null>(null)
  const attachList = useCallback(
    (instance: LegendListRef | null) => {
      internalListRef.current = instance
      if (externalListRef) externalListRef.current = instance
      const scrollable = instance?.getScrollableNode() ?? null
      setViewportElement((current) => (current === scrollable ? current : scrollable))
      onViewportAttach?.(scrollable)
    },
    [externalListRef, onViewportAttach],
  )

  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- reads the virtualizer scroll node after layout and hands it to the parent
  useLayoutEffect(() => {
    const scrollable = internalListRef.current?.getScrollableNode() ?? null
    if (scrollable) {
      setViewportElement((current) => (current === scrollable ? current : scrollable))
      onViewportAttach?.(scrollable)
    }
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

  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- the list instance stays mounted across thread switches, so local disclosure and the turn clock reset with the session
  useEffect(() => {
    turnStartedAtRef.current = null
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
    live: liveStructure.live,
    steps: committed.steps,
    placed: committed.placed,
    parting: liveStructure.parting,
    subagentsByCallId,
    pending: committed.pending,
    online,
    expandedWorkGroupIds,
    expandedRunIds,
    expandedAttemptIds,
    fallbackActiveTurnStartedAt: turnStartedAtRef.current,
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
      subagentsById,
      onOpenThread,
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
      renderSecretRequest: (item) => <SecretRequestCard sessionId={sessionId} item={item} />,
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
      subagentsById,
      workGroupViewState,
    ],
  )

  const rows = projected.rows
  const selectedRowIds = useSelectedTimelineRowIds(viewportElement)
  const alwaysRenderIndices = useMemo(
    () => timelineRowSpanIndices(rows, selectedRowIds),
    [rows, selectedRowIds],
  )
  const alwaysRender = useMemo(
    () => (alwaysRenderIndices.length === 0 ? undefined : { indices: alwaysRenderIndices }),
    [alwaysRenderIndices],
  )

  // Sync unified live+committed pending questions & approvals into the thread dock store
  // so Composer renders T3 Code's ComposerPendingUserInputPanel & ApprovalDock without a second projection.
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- the timeline projection exists only here; the composer dock reads its pending cards from the store
  useEffect(() => {
    setThreadPendingCards(
      sessionId,
      projected.input.pendingQuestions,
      projected.input.pendingApprovals,
    )
  }, [sessionId, projected.input.pendingQuestions, projected.input.pendingApprovals])

  // Register virtualized jump-to-quoted-message scroller so clicking a Duet reply mini-bubble
  // or ReplyBar works even when the target message is currently off-screen in LegendList.
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- registers the quoted-message scroller for this session until unmount
  useEffect(() => {
    return registerQuotedMessageScroller(sessionId, (ref) => {
      const index = rows.findIndex(
        (row) => row.kind === "message" && row.message.id === ref,
      )
      if (index < 0 || !internalListRef.current) return false
      onMinimapNavigate?.()
      void internalListRef.current.scrollToIndex({
        index,
        animated: !prefersReducedMotion(),
        viewPosition: 0.5,
      })
      return true
    })
  }, [onMinimapNavigate, rows, sessionId])

  // T3 Code TimelineMinimap state & rAF-coalesced visibility sync (MessagesTimeline.tsx:885-1030).
  const [minimapStripMap] = useState(() => new Map<string, HTMLSpanElement>())
  const [minimapHasPersistentGutter, setMinimapHasPersistentGutter] = useState(false)
  const [minimapHitStrip, setMinimapHitStrip] = useState<{ readonly left: number; readonly width: number }>({
    left: 0,
    width: 0,
  })
  const [minimapCurrentIndex, setMinimapCurrentIndex] = useState<number | null>(null)
  const [minimapAtEnd, setMinimapAtEnd] = useState(false)
  const minimapItems = useMemo(() => deriveTimelineMinimapItems(rows), [rows])
  const minimapRowIndices = useMemo(() => minimapItems.map((item) => item.rowIndex), [minimapItems])
  const minimapRefreshFrameRef = useRef<number | null>(null)

  const measureTimelineGutter = useCallback((viewportElement: HTMLElement) => {
    const viewportRect = viewportElement.getBoundingClientRect()
    const lane = viewportElement.querySelector<HTMLElement>("[data-timeline-root]")
    const sideGutter = lane
      ? Math.max(0, lane.getBoundingClientRect().left - viewportRect.left)
      : Math.max(0, (viewportRect.width - Math.min(viewportRect.width, 744)) / 2)
    const nextPersistent = resolveTimelineMinimapHasPersistentGutter(sideGutter)
    setMinimapHasPersistentGutter((current) => (current === nextPersistent ? current : nextPersistent))
    const nextHitStrip = resolveTimelineMinimapHitStrip(sideGutter)
    setMinimapHitStrip((current) =>
      current.left === nextHitStrip.left && current.width === nextHitStrip.width
        ? current
        : nextHitStrip,
    )
  }, [])

  const refreshMinimap = useCallback(() => {
    const state = internalListRef.current?.getState?.()
    if (!state || state.data !== rows || minimapItems.length === 0) return

    const firstBufferedIndex = state.startBuffered
    const firstBufferedRow: HTMLElement | undefined =
      firstBufferedIndex == null ? undefined : state.elementAtIndex(firstBufferedIndex)
    const firstBufferedTop =
      firstBufferedIndex == null ? undefined : state.positionAtIndex(firstBufferedIndex)
    const viewport = internalListRef.current?.getScrollableNode() ?? undefined
    const scroll =
      firstBufferedRow && viewport && firstBufferedTop !== undefined
        ? firstBufferedTop +
          viewport.getBoundingClientRect().top -
          firstBufferedRow.getBoundingClientRect().top
        : state.scroll

    const visibleRange = resolveTimelineMinimapVisibleRange({ ...state, scroll })
    const stripsInView = new Map<HTMLSpanElement, boolean>()
    for (const [index, item] of minimapItems.entries()) {
      const strip = minimapStripMap.get(item.id)
      if (!strip) continue
      const inView = isTimelineMinimapTurnVisible(
        item.rowIndex,
        minimapItems[index + 1]?.rowIndex,
        visibleRange.start,
        visibleRange.end,
      )
      stripsInView.set(strip, inView || stripsInView.get(strip) === true)
    }
    for (const [strip, inView] of stripsInView) {
      const next = inView ? "true" : "false"
      if (strip.dataset.inView !== next) {
        strip.dataset.inView = next
      }
    }

    const currentInset = topPadding + TIMELINE_MINIMAP_TARGET_OFFSET + 1
    const currentRange = resolveTimelineMinimapVisibleRange({
      ...state,
      scroll: scroll + currentInset,
      scrollLength: Math.max(0, state.scrollLength - currentInset),
    })
    const nextCurrentIndex = resolveTimelineMinimapCurrentIndex({
      visibleStart: currentRange.start,
      visibleEnd: currentRange.end,
      rowIndices: minimapRowIndices,
    })
    setMinimapCurrentIndex((current) =>
      current === nextCurrentIndex ? current : nextCurrentIndex,
    )
    setMinimapAtEnd(
      viewport !== undefined &&
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1,
    )
  }, [minimapItems, minimapRowIndices, minimapStripMap, rows, topPadding])

  const refreshMinimapRef = useRef(refreshMinimap)
  refreshMinimapRef.current = refreshMinimap

  const scheduleMinimapRefresh = useCallback(() => {
    if (minimapRefreshFrameRef.current !== null) return
    minimapRefreshFrameRef.current = requestAnimationFrame(() => {
      minimapRefreshFrameRef.current = null
      refreshMinimapRef.current()
    })
  }, [])

  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- cancels a pending minimap animation frame on unmount
  useEffect(
    () => () => {
      if (minimapRefreshFrameRef.current !== null) {
        cancelAnimationFrame(minimapRefreshFrameRef.current)
        minimapRefreshFrameRef.current = null
      }
    },
    [],
  )

  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- measures the gutter and observes virtualizer size and resizes to refresh the minimap
  useLayoutEffect(() => {
    const viewport = internalListRef.current?.getScrollableNode() ?? null
    if (!viewport) return
    measureTimelineGutter(viewport)
    scheduleMinimapRefresh()
    const stopTotalSize = internalListRef.current
      ?.getState?.()
      ?.listen?.("totalSize", () => scheduleMinimapRefresh())
    if (typeof ResizeObserver === "undefined") {
      return () => {
        stopTotalSize?.()
      }
    }
    const observer = new ResizeObserver(() => {
      measureTimelineGutter(viewport)
      scheduleMinimapRefresh()
    })
    observer.observe(viewport)
    const lane = viewport.querySelector<HTMLElement>("[data-timeline-root]")
    if (lane) observer.observe(lane)
    return () => {
      stopTotalSize?.()
      observer.disconnect()
    }
  }, [measureTimelineGutter, scheduleMinimapRefresh, sessionId, rows.length])

  // Handle PageUp / PageDown forwarded from the Composer editor.
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- window listener for the composer page-scroll event drives the list scroll
  useEffect(() => {
    const onPageScroll = (event: Event) => {
      const detail = (event as CustomEvent<{ direction?: "up" | "down"; key?: string }>).detail
      const viewport = internalListRef.current?.getScrollableNode()
      if (!viewport) return
      const direction =
        detail?.direction ??
        (detail?.key === "PageUp" ? "up" : detail?.key === "PageDown" ? "down" : undefined)
      if (!direction) return
      const step = Math.max(120, Math.round(viewport.clientHeight * 0.85))
      viewport.scrollBy({
        top: direction === "up" ? -step : step,
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      })
    }
    window.addEventListener("kiko:composer-page-scroll", onPageScroll)
    return () => window.removeEventListener("kiko:composer-page-scroll", onPageScroll)
  }, [])

  const handleMinimapWheel = useCallback((event: WheelEvent) => {
    const viewport = internalListRef.current?.getScrollableNode()
    if (viewport) forwardWheelToTimeline(event, viewport)
  }, [])

  const handleMinimapSelect = useCallback(
    (item: TimelineMinimapItem) => {
      onMinimapNavigate?.()
      void internalListRef.current?.scrollToIndex({
        index: item.rowIndex,
        animated: !prefersReducedMotion(),
        viewOffset: topPadding + TIMELINE_MINIMAP_TARGET_OFFSET,
      })
    },
    [onMinimapNavigate, topPadding],
  )

  const handleLegendScrollWithMinimap = useCallback(() => {
    handleLegendScroll()
    scheduleMinimapRefresh()
  }, [handleLegendScroll, scheduleMinimapRefresh])

  const handleRowsResizeWithMinimap = useCallback(() => {
    onRowsResize?.()
    scheduleMinimapRefresh()
  }, [onRowsResize, scheduleMinimapRefresh])

  const handleListLoadWithMinimap = useCallback(() => {
    onRowsResize?.()
    const viewport = internalListRef.current?.getScrollableNode()
    if (viewport) measureTimelineGutter(viewport)
    scheduleMinimapRefresh()
  }, [measureTimelineGutter, onRowsResize, scheduleMinimapRefresh])

  const renderItem = useCallback(
    ({ item }: { readonly item: MessagesTimelineRow }) => {
      const liveRow = isLiveTimelineRow(item)
      return (
        <ErrorBoundary variant="inline" resetKey={item.id} label="message">
          <div
            data-committed-row={liveRow ? undefined : ""}
            data-live-turn={liveRow ? "true" : undefined}
            data-timeline-root="true"
            className="mx-auto w-full max-w-[var(--chat-content-max-width)]"
          >
            <TimelineRowContent row={item} />
          </div>
        </ErrorBoundary>
      )
    },
    [],
  )

  const [loadingOlder, setLoadingOlder] = useState(false)
  const hasOlder = committed.hasOlder
  const listHeader = useMemo(
    () => (
      <>
        <div aria-hidden="true" style={{ height: topPadding }} />
        {hasOlder ? (
          <div className="mx-auto flex w-full max-w-[var(--chat-content-max-width)] justify-center py-2">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={() => {
                setLoadingOlder(true)
                void loadOlder(sessionId).finally(() => setLoadingOlder(false))
              }}
              className="inline-flex h-8 cursor-pointer items-center rounded-full border-0 bg-control px-3.5 text-footnote font-medium text-secondary transition-colors hover:bg-control-hover hover:text-primary disabled:cursor-default disabled:opacity-60"
            >
              {loadingOlder ? "Loading earlier messages…" : "Load earlier messages"}
            </button>
          </div>
        ) : null}
        {listHeaderContent ? (
          <div className="mx-auto w-full max-w-[var(--chat-content-max-width)]">
            {listHeaderContent}
          </div>
        ) : null}
      </>
    ),
    [listHeaderContent, topPadding, hasOlder, loadingOlder, sessionId],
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

  const combinedFooter = useMemo(() => listFooter, [listFooter])

  const isBenignDraftError =
    isNewEmptySession &&
    typeof committed.error === "string" &&
    /unknown_thread|unknown_channel/i.test(committed.error)

  const showEmptyState =
    Boolean(emptyState) &&
    (!committed.error || isBenignDraftError) &&
    (committed.loaded || isNewEmptySession) &&
    committed.entries.length === 0 &&
    committed.pending.length === 0 &&
    !liveStructure.runActive &&
    !hasActiveLiveContent(liveStructure.live) &&
    !liveStructure.parting &&
    rows.length === 0

  const viewportHeight = viewportElement?.clientHeight ?? 1

  if (showEmptyState) {
    return <>{emptyState}</>
  }

  return (
    <TimelineRowCtx value={rowCtx}>
      <div className="@container/timeline relative min-h-0 flex-1">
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
          maintainVisibleContentPosition={TIMELINE_MAINTAIN_VISIBLE_CONTENT_POSITION}
          maintainScrollAtEndThreshold={1 / Math.max(1, viewportHeight)}
          {...(alwaysRender ? { alwaysRender } : {})}
          onLoad={handleListLoadWithMinimap}
          onScroll={handleLegendScrollWithMinimap}
          onItemSizeChanged={handleRowsResizeWithMinimap}
          onMetricsChange={handleRowsResizeWithMinimap}
          showsHorizontalScrollIndicator={false}
          tabIndex={-1}
          role="log"
          aria-live="off"
          data-timeline-viewport=""
          data-timeline-column=""
          data-committed-list=""
          className={cn(
            "messages-timeline-scroll scrollbar-gutter-both relative h-full min-h-0 overflow-x-hidden overscroll-y-contain px-(--chat-gutter) [overflow-anchor:none]",
            className,
          )}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={listEmpty}
          ListFooterComponent={combinedFooter}
        />
        <TimelineMinimap
          items={minimapItems}
          hasPersistentGutter={minimapHasPersistentGutter}
          hitStrip={minimapHitStrip}
          currentIndex={minimapCurrentIndex}
          atEnd={minimapAtEnd}
          stripMap={minimapStripMap}
          onWheel={handleMinimapWheel}
          onSelect={handleMinimapSelect}
        />
      </div>
    </TimelineRowCtx>
  )
})
