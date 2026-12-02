/**
 * Port of t3code:apps/web/src/components/chat/useTimelineFollow.ts @f0a25747.
 *
 * The structure, the names, the visit/pill bookkeeping, the follow store, the anchor positioning and
 * the page-key wiring are t3code's. What changed is only the list boundary: t3code drives LegendList
 * through `legendListRef`, and Tock drives virtua over its scroller through the `TimelineListRef`
 * shaped members the position restore already uses, plus the named `maintainScrollAtEnd` adapter for
 * the one piece of LegendList this hook leans on (the transcript owns `anchoredEndSpace`).
 *
 * React → Solid: `useState`/`useRef` → `createSignal`/plain bindings, `useSyncExternalStore` → a
 * signal read inside `createMemo`/JSX, `useStableCallback` → a closure read at call time (Solid has
 * no stale-render problem), `Debouncer` (@tanstack/react-pacer) → one `setTimeout`.
 */
import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { MessageId, type RunId } from "@tock/client/contracts/index"
import { resolveTimelineIsAtEnd } from "@tock/client/timeline/MessagesTimeline.logic"
import type { TimelineEntry } from "@tock/client/timeline/session-logic"
import { createPageScrollController, type PageScrollKey } from "@tock/client/timeline/pageScrollController"
import { shouldReleaseTimelineAnchorForToolActivity } from "@tock/client/timeline/ChatView.logic"
import {
  CHAT_TIMELINE_ANCHOR_OFFSET,
  observeTimelineRun,
  readTimelinePosition,
  timelineContentOverflowsViewport,
  type TimelineRunObservation,
} from "@tock/client/timeline/timelineScrollAnchoring"
import {
  FOLLOWING,
  initialTimelineFollow,
  navigationReleasesFollow,
  transitionTimelineFollow,
  type TimelineFollow,
  type TimelineFollowEvent,
  type TimelineNavigation,
  type TimelineViewport,
} from "@tock/client/timeline/timelineViewport"
import type { MaintainScrollAtEnd } from "./maintainScrollAtEnd"
import { measuredEndOffset, settleListScroll, type TimelineList } from "./useTimelinePositionRestore"

export interface TimelineAnchor {
  readonly threadKey: string | null
  readonly messageId: MessageId | null
}

export const releaseChatTimelineAnchor: TimelineAnchor = { threadKey: null, messageId: null }

/** t3code's LegendListRef, over virtua: the calls this hook and the position restore make. */
export interface TimelineListRef extends TimelineList {
  readonly getState: () => {
    readonly data: ReadonlyArray<{ readonly id: string }>
    readonly scroll: number
    readonly contentLength: number
    readonly scrollLength: number
    readonly isAtEnd?: boolean
    readonly positionAtIndex: (index: number) => number | undefined
    readonly sizeAtIndex: (index: number) => number | undefined
  }
  /** Stops a scroll the hook started (t3code's `list.cancelScroll()`). */
  readonly cancelScroll: () => void
}

/** One visit to a thread; a switch starts a new one from the remembered position. */
interface TimelineFollowVisit {
  readonly threadKey: string | null
  readonly followEnd: boolean
}

/** t3code's Debouncer: one timer, `maybeExecute` restarts it, `cancel` clears it. */
function createDebouncer(run: () => void, wait: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
  }
  return {
    maybeExecute: () => {
      cancel()
      timer = setTimeout(() => {
        timer = undefined
        run()
      }, wait)
    },
    cancel,
  }
}

const SCROLL_PILL_DEBOUNCE_MS = 150

/**
 * Scroll bookkeeping that belongs to one visit. Handlers fetch it for the current visit, so a
 * thread switch leaves the old one behind instead of resetting it.
 */
function createVisitScrollState(visit: TimelineFollowVisit, showScrollToBottom: (visit: TimelineFollowVisit) => void) {
  return {
    visit,
    // Debounce *showing* the scroll-to-bottom pill so it doesn't flash during thread switches.
    // The list fires scroll events with isAtEnd=false while its opening position settles; hiding is
    // always immediate.
    showScrollDebouncer: createDebouncer(() => showScrollToBottom(visit), SCROLL_PILL_DEBOUNCE_MS),
    positionedAnchor: null as MessageId | null,
    settledAnchor: null as MessageId | null,
    releaseAnchorScrollHold: null as (() => void) | null,
    pendingAnchorScrollRestore: null as { readonly messageId: MessageId; readonly offset: number } | null,
    anchorScrollRestoreFrame: null as number | null,
  }
}
type VisitScrollState = ReturnType<typeof createVisitScrollState>

function stopAnchorPositioning(scroll: VisitScrollState) {
  scroll.positionedAnchor = null
  scroll.settledAnchor = null
  scroll.releaseAnchorScrollHold?.()
  scroll.releaseAnchorScrollHold = null
}

/** Whether the list still shows the anchored message; a thread switch replaces its data. */
function listShowsMessage(list: TimelineListRef | null, messageId: MessageId): boolean {
  const rows = list?.getState().data
  return rows?.some((row) => row.id === messageId) === true
}

/**
 * The follow mode, read by scroll listeners at event time and by render through the signal. State
 * recorded for an earlier visit is discarded, so a thread switch needs no reset step.
 */
function createTimelineFollowStore() {
  const [snapshot, setSnapshot] = createSignal<{
    readonly visit: TimelineFollowVisit | null
    readonly follow: TimelineFollow
  }>({ visit: null, follow: FOLLOWING })
  const read = (visit: TimelineFollowVisit) => {
    const current = snapshot()
    return current.visit === visit ? current.follow : initialTimelineFollow(visit.followEnd)
  }
  return {
    read,
    snapshot,
    dispatch: (visit: TimelineFollowVisit, event: TimelineFollowEvent) => {
      const before = read(visit)
      const after = transitionTimelineFollow(before, event)
      const current = untrack(snapshot)
      if (current.visit !== visit || after !== current.follow) setSnapshot({ visit, follow: after })
      return { before, after }
    },
  }
}

function sameRunObservation(next: TimelineRunObservation, previous: TimelineRunObservation | null): boolean {
  return previous !== null && next.threadKey === previous.threadKey && next.hydrated === previous.hydrated && next.runId === previous.runId
}

export interface TimelineFollowInput {
  readonly list: () => TimelineListRef | null
  readonly maintainScrollAtEnd: MaintainScrollAtEnd
  /** t3code's composerTimelineInset: the bottom overlay the list's end must clear. */
  readonly composerTimelineInset: () => number
  /** t3code's attachComposerOverlay/readComposerOverlayHeight; Tock's composer is a sibling, so it measures the same reserve. */
  readonly readComposerOverlayHeight: () => number
  readonly routeThreadKey: string
  readonly activeThreadKey: () => string | null
  readonly hydrated: () => boolean
  readonly activeActivityRun: () => { readonly runId: RunId; readonly status: string } | null
  readonly activeRunningTurnId: () => RunId | null
  readonly timelineEntries: () => ReadonlyArray<TimelineEntry>
  readonly runningTurnHasReasoning: () => boolean
  readonly timelineAnchorMessageId: () => MessageId | null
  readonly setTimelineAnchor: (anchor: TimelineAnchor) => void
  /** The anchored message's index in the list's data, for t3code's `onTimelineAnchorReady`. */
  readonly anchorIndex: (messageId: MessageId) => number
  readonly prefersReducedMotion?: () => boolean
}

export function useTimelineFollow(input: TimelineFollowInput) {
  const prefersReducedMotion = input.prefersReducedMotion ?? (() => matchMedia("(prefers-reduced-motion: reduce)").matches)
  const [visitState, setVisit] = createSignal<TimelineFollowVisit>({ threadKey: input.activeThreadKey(), followEnd: true })
  createEffect(
    () => input.activeThreadKey(),
    (threadKey) => {
      if (untrack(visitState).threadKey === threadKey) return
      setVisit({ threadKey, followEnd: readTimelinePosition(input.routeThreadKey)?.atEnd !== false })
    },
    undefined,
  )
  const visit = () => visitState()
  // Keyed by visit, so a pill decision from the previous thread (a pending debounce) never shows here.
  const [pill, setPill] = createSignal<{ readonly visit: TimelineFollowVisit; readonly show: boolean }>({ visit: visit(), show: false })
  const showScrollToBottom = () => (pill().visit === visit() ? pill().show : !visit().followEnd)
  // Called on every streamed chunk while following; an unchanged pill must bail out instead of re-rendering.
  const setShowScrollToBottom = (show: boolean) => {
    const current = untrack(pill)
    const currentVisit = untrack(visit)
    if (current.visit === currentVisit && current.show === show) return
    setPill({ visit: currentVisit, show })
  }
  const followStore = createTimelineFollowStore()
  const follow = createMemo(() => {
    const snapshot = followStore.snapshot()
    const current = visit()
    return snapshot.visit === current ? snapshot.follow : initialTimelineFollow(current.followEnd)
  })
  const timelineLiveFollowEnabled = () => follow().mode === "following"
  const readFollow = () => followStore.read(visit())
  const listState = () => input.list()?.getState()
  const isTimelineAtLogicalEnd = () => {
    const current = readFollow()
    return resolveTimelineIsAtEnd(listState()) ?? (current.mode === "following" || current.atEnd)
  }
  let visitScrollRef: VisitScrollState | null = null
  /** Only from handlers: the bookkeeping of the visit they run in. */
  const visitScroll = () => {
    const current = visit()
    if (visitScrollRef?.visit !== current) {
      visitScrollRef = createVisitScrollState(current, (shownVisit) => {
        // A debounce that outlived its visit must not overwrite the current one's pill.
        if (visitScrollRef?.visit === shownVisit) setPill({ visit: shownVisit, show: true })
      })
    }
    return visitScrollRef
  }
  // The anchor whose list position the list reported ready; until then a newly started run must not
  // re-anchor.
  const [laidOutAnchor, setLaidOutAnchor] = createSignal<MessageId | null>(null)
  const anchorPending = () => input.timelineAnchorMessageId() !== null && laidOutAnchor() !== input.timelineAnchorMessageId()
  let viewportRef: TimelineViewport | null = null
  const releaseFollowForNavigation = () => {
    const { before } = followStore.dispatch(visit(), { type: "navigated" })
    if (before.mode === "following") viewportRef?.followReleased()
    const scroll = visitScroll()
    stopAnchorPositioning(scroll)
    scroll.pendingAnchorScrollRestore = null
    if (scroll.anchorScrollRestoreFrame !== null) {
      cancelAnimationFrame(scroll.anchorScrollRestoreFrame)
      scroll.anchorScrollRestoreFrame = null
    }
    if (before.mode === "following") input.list()?.cancelScroll()
  }

  // A run that starts while the live end is followed anchors its user message near the top, unless
  // the previous anchor has not been laid out yet.
  let observedRun: TimelineRunObservation | null = null
  createEffect(
    () => {
      const activityRun = input.activeActivityRun()
      const previous = observedRun
      const dispatchedMessageId =
        previous?.hydrated &&
        previous.threadKey === input.activeThreadKey() &&
        activityRun !== null &&
        previous.runId !== activityRun.runId
          ? // t3code reads the dispatched user item from the server projection; Tock's run id is
            // `run:<user item id>`, so that item is the message the run started from.
            userMessageIdOfRun(activityRun.runId)
          : null
      return observeTimelineRun(previous, {
        threadKey: input.activeThreadKey(),
        hydrated: input.hydrated(),
        runId: activityRun?.runId ?? null,
        queued: activityRun?.status === "queued",
        messageId: dispatchedMessageId,
      })
    },
    ({ observation: next, anchorMessageId }) => {
      if (sameRunObservation(next, observedRun)) return
      observedRun = next
      if (anchorMessageId === null || anchorPending() || !timelineLiveFollowEnabled()) return
      setShowScrollToBottom(false)
      input.setTimelineAnchor({ threadKey: input.activeThreadKey(), messageId: anchorMessageId })
    },
  )
  const timelineRealContentOverflowsViewport = () =>
    timelineContentOverflowsViewport(listState(), {
      composerInset: input.composerTimelineInset(),
      anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET,
    })
  let pageScrollControllerRef: ReturnType<typeof createPageScrollController> | null = null
  const handlePageScrollStart = (key: PageScrollKey) => {
    if ((key === "PageUp" && timelineRealContentOverflowsViewport()) || !isTimelineAtLogicalEnd()) {
      // Through the viewport, so a running position restore stops too.
      viewportRef?.navigate({ releasesFollow: true })
    }
  }
  const onComposerPageScrollKeyDown = (key: PageScrollKey) => pageScrollControllerRef?.handleKeyDown(key)
  const onComposerPageScrollKeyUp = (key: string) => pageScrollControllerRef?.handleKeyUp(key)
  const onComposerPageScrollRelease = () => pageScrollControllerRef?.releaseActiveKey()
  const scrollToEnd = (animated = false) => {
    // Stops a running position restore; follow itself is re-armed below.
    viewportRef?.navigate({ releasesFollow: false })
    followStore.dispatch(visit(), { type: "followEnd" })
    visitScroll().showScrollDebouncer.cancel()
    setShowScrollToBottom(false)
    input.setTimelineAnchor(releaseChatTimelineAnchor)
    // The anchored end space must be gone before the scroll measures, or the list lands short of
    // the real end.
    requestAnimationFrame(() => {
      const list = input.list()
      if (!list) return
      void Promise.resolve(input.maintainScrollAtEnd.toEnd({ animated: animated && !prefersReducedMotion() })).then(() =>
        settleListScroll(list, measuredEndOffset, () => readFollow().mode !== "following" || input.list() !== list),
      )
    })
  }
  // The list does not follow footer layout, so the resting composer cannot scroll it. Growth above
  // the composer (a new notice) would cover the last rows instead.
  let followedInset = input.composerTimelineInset()
  createEffect(
    () => input.composerTimelineInset(),
    (inset) => {
      const grew = inset > followedInset
      followedInset = inset
      if (grew && readFollow().mode === "following") scrollToEnd()
    },
  )

  const handleNavigation = (navigation: TimelineNavigation) => {
    console.log("NAV", JSON.stringify(navigation), readFollow().mode)
    const awayFromEnd = () => resolveTimelineIsAtEnd(listState()) === false
    const releases = navigationReleasesFollow(navigation, {
      contentScrollsUp: timelineRealContentOverflowsViewport,
      awayFromEnd,
    })
    if (releases) releaseFollowForNavigation()
  }
  /**
   * Attached by the timeline's scroll node, so follow hears the viewport's navigation exactly as long
   * as the node exists (t3code's TimelineViewport carries the same subscription; Tock's attach
   * returns the disposer).
   */
  const attachTimelineViewport = (viewport: TimelineViewport) => {
    viewportRef = viewport
    const unsubscribe = viewport.subscribe(handleNavigation)
    const controller = createPageScrollController({
      getContainer: () => viewport.scrollNode,
      getScrollPaddingBottomPx: input.readComposerOverlayHeight,
      onScrollStart: handlePageScrollStart,
    })
    pageScrollControllerRef = controller
    return () => {
      unsubscribe()
      controller.dispose()
      if (pageScrollControllerRef === controller) pageScrollControllerRef = null
      if (viewportRef === viewport) viewportRef = null
      const scroll = visitScrollRef
      scroll?.releaseAnchorScrollHold?.()
      if (scroll) scroll.releaseAnchorScrollHold = null
    }
  }

  const onTimelineAnchorReady = (messageId: MessageId) => {
    setLaidOutAnchor(messageId)
    const scroll = visitScroll()
    if (scroll.positionedAnchor === messageId) return
    stopAnchorPositioning(scroll)
    scroll.positionedAnchor = messageId
    // The positioning scroll moves up when the anchor sits above the view.
    const releaseHold = viewportRef?.holdProgrammaticScroll() ?? (() => {})
    scroll.releaseAnchorScrollHold = releaseHold
    const isPositioning = () => scroll.positionedAnchor === messageId && listShowsMessage(input.list(), messageId)
    // Releasing is idempotent, so an attempt that is no longer current (the thread switched, the
    // user navigated) always lets go of its own hold.
    const abandon = () => {
      releaseHold()
      if (scroll.positionedAnchor === messageId) stopAnchorPositioning(scroll)
    }
    const positionAnchor = (remainingAttempts: number) => {
      requestAnimationFrame(() => {
        if (!isPositioning()) {
          abandon()
          return
        }
        const list = input.list()
        if (!list) {
          if (remainingAttempts > 0) {
            positionAnchor(remainingAttempts - 1)
          } else {
            abandon()
          }
          return
        }
        const index = input.anchorIndex(messageId)
        if (index < 0) {
          abandon()
          return
        }
        // Tock's list starts at the column's inset, which already carries the anchor offset, so the
        // row lands at viewPosition 0 with no further offset.
        void list
          .scrollToIndex({ index, animated: !prefersReducedMotion(), viewPosition: 0, viewOffset: 0 })
          .then(() => {
            if (input.list() === list && isPositioning()) {
              scroll.settledAnchor = messageId
              releaseHold()
              scroll.releaseAnchorScrollHold = null
            } else {
              abandon()
            }
          })
      })
    }
    requestAnimationFrame(() => positionAnchor(12))
  }
  const onTimelineAnchorSizeChanged = (messageId: MessageId) => {
    const scroll = visitScroll()
    if (scroll.settledAnchor !== messageId || readFollow().mode === "following") return
    const scrollOffset = input.list()?.getState().scroll
    if (scrollOffset === undefined) return
    if (scroll.pendingAnchorScrollRestore === null) scroll.pendingAnchorScrollRestore = { messageId, offset: scrollOffset }
    if (scroll.anchorScrollRestoreFrame !== null) return
    scroll.anchorScrollRestoreFrame = requestAnimationFrame(() => {
      scroll.anchorScrollRestoreFrame = null
      const pending = scroll.pendingAnchorScrollRestore
      scroll.pendingAnchorScrollRestore = null
      if (!pending || scroll.settledAnchor !== pending.messageId) return
      const list = input.list()
      const currentScrollOffset = list?.getState().scroll
      if (typeof currentScrollOffset === "number" && Math.abs(currentScrollOffset - pending.offset) <= 2) {
        void list?.scrollToOffset({ offset: pending.offset, animated: false })
      }
    })
  }

  // The list ignores footer layout, so a new queued turn or status line there would land under the
  // composer. Follow it when the reader was following the end.
  const onTimelineFooterGrow = () => {
    if (readFollow().mode === "following") scrollToEnd()
  }

  const onIsAtEndChange = (isAtEnd: boolean) => {
    console.log("ENDCHANGE", isAtEnd, readFollow().mode)
    const scroll = visitScroll()
    if (!isAtEnd && readFollow().mode === "following") {
      scroll.showScrollDebouncer.cancel()
      setShowScrollToBottom(false)
      return
    }
    const { before, after } = followStore.dispatch(visit(), { type: isAtEnd ? "reachedEnd" : "leftEnd" })
    if (after === before) return
    if (after.mode === "following") {
      input.setTimelineAnchor(releaseChatTimelineAnchor)
      scroll.showScrollDebouncer.cancel()
      setShowScrollToBottom(false)
    } else {
      scroll.showScrollDebouncer.maybeExecute()
    }
  }

  // Z: the release scrolls, and that scroll must follow the commit that drops the anchored end
  // space; the trigger is streamed thread data.
  createEffect(
    () => {
      const anchorMessageId = input.timelineAnchorMessageId()
      return (
        anchorMessageId !== null &&
        timelineLiveFollowEnabled() &&
        (input.runningTurnHasReasoning() ||
          shouldReleaseTimelineAnchorForToolActivity({
            anchorMessageId,
            liveFollowEnabled: true,
            runningTurnId: input.activeRunningTurnId(),
            timelineEntries: input.timelineEntries(),
          }))
      )
    },
    (release) => {
      if (release) scrollToEnd()
    },
  )

  /** Arms the anchor for a message the user just sent, before its run exists. */
  const anchorNewTurn = (threadKey: string | null, messageId: MessageId) => {
    followStore.dispatch(visit(), { type: "followEnd" })
    visitScroll().showScrollDebouncer.cancel()
    setShowScrollToBottom(false)
    input.setTimelineAnchor({ threadKey, messageId })
  }

  onCleanup(() => {
    visitScrollRef?.showScrollDebouncer.cancel()
    const scroll = visitScrollRef
    if (scroll?.anchorScrollRestoreFrame) cancelAnimationFrame(scroll.anchorScrollRestoreFrame)
  })

  return {
    showScrollToBottom,
    setShowScrollToBottom,
    timelineLiveFollowEnabled,
    onComposerPageScrollKeyDown,
    onComposerPageScrollKeyUp,
    onComposerPageScrollRelease,
    scrollToEnd,
    onTimelineAnchorReady,
    onTimelineAnchorSizeChanged,
    onTimelineFooterGrow,
    onIsAtEndChange,
    anchorNewTurn,
    attachTimelineViewport,
  }
}

/** Tock's run id is `run:<user item id>` (packages/client/src/tock/turnItems.ts), so the run names its prompt. */
function userMessageIdOfRun(runId: RunId): MessageId | null {
  const key = String(runId)
  return key.startsWith("run:") ? MessageId.make(key.slice("run:".length)) : null
}
