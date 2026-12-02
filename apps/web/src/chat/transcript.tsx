import { Dynamic } from "@solidjs/web"
import { createFold } from "./fold"
import { createEffect, createMemo, createSignal, Match, onCleanup, onSettled, Show, Switch, snapshot, untrack, type Component } from "solid-js"
import type { VirtualizerHandle, VirtualizerProps } from "virtua/solid"
import { buildItems, type Item } from "./items"
import { ChatMarkdown, MESSAGE_HEADING_LEVEL, shouldPreserveAssistantLineBreaks } from "~/components/ChatMarkdown"
import { loadMarkdownWords, markdownModule } from "~/components/chat/markdownRenderer"
import type { MarkdownExtensions } from "@tock/client/timeline/markdown/wordsHast"
import { tockTimelineInput, type TockTimelineInput } from "@tock/client/tock/turnItems"
import { deriveTimelineEntriesFromVisibleTurnItemsWithState, type TimelineEntriesProjection } from "@tock/client/timeline/session-logic"
import { computeStableMessagesTimelineRows, deriveMessagesTimelineRowsWithState, isTimelineMinimapTurnVisible, sameRowsInput, type MessagesTimelineRowsInput, liveAnswerPreview, resolveTimelineIsAtEnd, resolveTimelineMinimapCurrentIndex, resolveTimelineMinimapHasPersistentGutter, resolveTimelineMinimapHitStrip, TIMELINE_MINIMAP_TARGET_OFFSET, type MessagesTimelineRow, type StableMessagesTimelineRowsState } from "@tock/client/timeline/MessagesTimeline.logic"
import { FOLLOWING, navigationReleasesFollow, transitionTimelineFollow, type TimelineFollow, type TimelineFollowEvent, type TimelineNavigation } from "@tock/client/timeline/timelineViewport"
import { isTimelineScrollTarget } from "@tock/client/timeline/timelineScrollTarget"
import { CHAT_TIMELINE_ANCHOR_OFFSET, observeTimelineRun, resolveDisclosureRevealScrollDelta, type TimelineRunObservation } from "@tock/client/timeline/timelineScrollAnchoring"
import { shouldReleaseTimelineAnchorForToolActivity } from "@tock/client/timeline/ChatView.logic"
import { MessageId, type RunId } from "@tock/client/contracts/index"
import { TimelineRowContent, TimelineRowCtx, type TimelineRowContextValue } from "~/components/chat/timeline"
import { AskCard } from "./ask"
import { ToolCard } from "./cards"
import { Message, messageRef } from "./message"
import { Stamp, UpdateRow, UserBubble } from "~/components/chat/message"
import { ScrollPill } from "~/components/chat/scroll-pill"
import { QueuedRuns } from "~/components/chat/queued-runs"
import { ScrollArea } from "~/components/ui/scroll-area"
import { splitFiles } from "./attachments"
import { Attachments } from "./files"
import { LinkMenu, openLinkMenu } from "./link"
import { parseQuote } from "./quote"
import { QuoteChip, ReplyActions } from "./reply"
import { answerAsk, app, cancelQueued, isWorking, type ThreadState } from "../state/app"
import { preserveReadingPosition } from "@tock/client/lib/preserveReadingPosition"
import { TooltipScrollDismissArea } from "~/components/ui/tooltip"

/** While a reply grows and you follow, each frame closes this share of the gap to the end; a jump bigger than FOLLOW_SNAP_PX lands at once. */
const FOLLOW_SHARE = 0.24
const FOLLOW_SNAP_PX = 1200
/** t3code (useTimelineFollow.ts showScrollDebouncer, timelineViewport.ts SCROLLBAR_HIT_PX and its scroll keys). */
const SCROLL_PILL_DEBOUNCE_MS = 150
const SCROLLBAR_HIT_PX = 16
const UP_KEYS = new Set(["PageUp", "Home", "ArrowUp"])
const DOWN_KEYS = new Set(["PageDown", "End", "ArrowDown", " "])

const NO_OPTIMISTIC_MESSAGES: [] = []

/**
 * Reads every field of a store value so a memo tracks it deeply, once per object: Solid's deep() walks the tree without
 * remembering what it saw, and the live run can hold the same object twice or point back into itself, which overflowed
 * the stack when a new run started under an opened work log.
 */
function track(value: object, seen = new Set<object>()) {
  if (seen.has(value)) return
  seen.add(value)
  for (const key of Object.keys(value)) {
    const child = (value as Record<string, unknown>)[key]
    if (child !== null && typeof child === "object") track(child, seen)
  }
}

/** Structural equality for derived data: plain records and arrays by content, Effect DateTimes by instant, anything else by identity. */
const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  if ("epochMilliseconds" in a && "epochMilliseconds" in b) return a.epochMilliseconds === b.epochMilliseconds
  const proto = Object.getPrototypeOf(a)
  if (proto !== Object.getPrototypeOf(b) || (proto !== Object.prototype && proto !== Array.prototype && proto !== null)) return false
  const left = Object.keys(a)
  if (left.length !== Object.keys(b).length) return false
  return left.every((key) => sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

/**
 * Keeps each element of a derived list from the previous pass while it is unchanged, as t3code's projection keeps an
 * unchanged turn item's identity: the incremental row path and the rows themselves then see only what a delta changed.
 */
const keepUnchanged = <T,>(key: (value: T) => string) => {
  let previous = new Map<string, T>()
  return (next: readonly T[]): T[] => {
    const before = previous
    previous = new Map()
    return next.map((value) => {
      const old = before.get(key(value))
      const kept = old !== undefined && sameValue(old, value) ? old : value
      previous.set(key(value), kept)
      return kept
    })
  }
}

/** t3code:apps/web/src/components/chat/TimelineUserMessageRow.tsx USER_MESSAGE_MARKDOWN. */
const USER_MESSAGE_MARKDOWN: MarkdownExtensions = { userMessage: true, leadingWhitespace: true }

function Bubble(props: { item: Extract<Item, { kind: "user" | "routine" }>; has: (ref: string) => boolean }) {
  const mine = () => props.item.kind === "user"
  const parts = createMemo(() => splitFiles(props.item.text))
  const quoted = createMemo(() => parseQuote(parts().text))
  const fold = createFold(() => (props.item.kind === "user" ? props.item.ref : undefined) ?? props.item.key)
  return (
    <>
      <Show when={parts().files.length > 0}>
        <div class="flex min-w-0 max-w-[80%] flex-col data-[side=agent]:max-w-full data-[side=me]:items-end" data-ref={props.item.kind === "user" ? props.item.ref : undefined} data-kind="media" data-side={mine() ? "me" : "agent"}>
          <Attachments files={parts().files} side={mine() ? "me" : "agent"} />
        </div>
      </Show>
      <Show when={quoted()}>{(quote) => <QuoteChip source={quote().ref} excerpt={quote().excerpt} kind={quote().kind} partial={quote().partial} exists={props.has(quote().ref)} />}</Show>
      <Show when={parts().text}>
        <UserBubble ref={(el: HTMLDivElement) => fold.attach(el)} data-side={mine() ? "me" : "agent"} data-ref={props.item.kind === "user" ? props.item.ref : undefined}>
          <Show when={quoted() ? quoted()!.body.trim() : parts().text}>
            {(body) => <ChatMarkdown text={body()} class="text-message-foreground user-message-markdown" lineBreaks parseRawHtml={false} extensions={USER_MESSAGE_MARKDOWN} headingLevelOffset={MESSAGE_HEADING_LEVEL} side={mine() ? "me" : "agent"} />}
          </Show>
          {fold.more()}
        </UserBubble>
      </Show>
    </>
  )
}

/**
 * Where each chat's list was when it unmounted (t3code's rememberTimelinePosition): its measured row sizes, so a chat that
 * mounts again lays out at its real heights instead of estimates, and whether it sat at the end or where it was scrolled.
 */
const remembered = new Map<string, { readonly cache: VirtualizerHandle["cache"]; readonly count: number; readonly atEnd: boolean; readonly top: number }>()
const REMEMBERED_CHATS = 50
/** A chat that does not settle within this many frames shows anyway. */
const SETTLE_MAX_FRAMES = 60

export function Transcript(props: { state: ThreadState | undefined; sessionId: string; kept?: boolean }) {
  // The rows wait for Words (its WASM and sanitizer build the tree), so opening a chat is what fetches it; a boot without a chat does not.
  void loadMarkdownWords()
  let scroller!: HTMLDivElement
  let column!: HTMLDivElement
  /** The virtual list (virtua, the Solid counterpart of t3code's LegendList): row positions, ranges and scroll-to-row. */
  let list: VirtualizerHandle | undefined
  /** The column's top inset, header plus t3code's anchor offset: where the list starts in the scroller and where a row lands when it is scrolled to. */
  const [listStart, setListStart] = createSignal(0)
  let inset = 0
  const viewport = () => scroller
  /** t3code's follow state (timelineViewport.ts): following the end, or released by the reader until they come back to it. */
  let follow: TimelineFollow = FOLLOWING
  const following = () => follow.mode === "following"
  const dispatch = (event: TimelineFollowEvent) => {
    const before = follow
    follow = transitionTimelineFollow(follow, event)
    return before !== follow
  }
  let baseline = { top: 0, height: 0 }
  const [away, setAway] = createSignal(false)
  /**
   * t3code's thread restore lands before paint (LegendList stays invisible until its first layout, the remembered position
   * is restored in a layout effect). A chat that mounts here stays unpainted until its list has settled where it opens: the
   * end, or the place it was left. Rows measure in and the list corrects its scroll in frames nobody sees.
   */
  const [positioned, setPositioned] = createSignal(false)
  const distance = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
  /** t3code's resolveTimelineIsAtEnd: within the re-arm threshold of the end. */
  const atEnd = () => resolveTimelineIsAtEnd({ contentLength: scroller.scrollHeight, scroll: scroller.scrollTop, scrollLength: scroller.clientHeight }) === true
  /** t3code shows the pill a debounce after the reader leaves the end, and hides it at once. */
  let pillTimer: ReturnType<typeof setTimeout> | undefined
  const showPill = (show: boolean) => {
    clearTimeout(pillTimer)
    if (!show) return void setAway(false)
    pillTimer = setTimeout(() => setAway(true), SCROLL_PILL_DEBOUNCE_MS)
  }
  onCleanup(() => clearTimeout(pillTimer))
  const toEnd = (smooth = false) => {
    releaseAnchor()
    draining = false
    anchorSpace.style.height = "0px"
    follow = FOLLOWING
    showPill(false)
    const height = scroller.scrollHeight
    const useSmooth = smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches
    const top = useSmooth ? scroller.scrollTop : Math.max(0, height - scroller.clientHeight)
    scroller.scrollTo({ top: height, behavior: useSmooth ? "smooth" : "instant" })
    baseline = { top, height }
  }
  /** t3code's onIsAtEndChange: while following, leaving the end is the follow catching up; once released, the end band re-arms. */
  let wasAtEnd = true
  const onIsAtEndChange = (isAtEnd: boolean) => {
    if (!isAtEnd && following()) return showPill(false)
    if (!dispatch({ type: isAtEnd ? "reachedEnd" : "leftEnd" })) return
    showPill(!following())
  }
  const syncAtEnd = () => {
    const now = atEnd()
    if (now === wasAtEnd) return
    wasAtEnd = now
    onIsAtEndChange(now)
  }
  /** t3code's attachTimelineViewport: what the reader did, and whether it carries the view away from the live end. */
  const navigate = (navigation: TimelineNavigation) => {
    if (!navigationReleasesFollow(navigation, { contentScrollsUp: () => scroller.scrollTop > 0, awayFromEnd: () => !atEnd() })) return
    releaseAnchor(true)
    if (!dispatch({ type: "navigated" })) return
    cancelAnimationFrame(glide)
    glide = 0
  }
  /** The scrollTop the follow glide last wrote: its own scroll events skip the reader-intent checks and their layout reads. */
  let ours = -1
  const onScroll = () => {
    if (ours >= 0 && Math.abs(scroller.scrollTop - ours) < 1) {
      ours = -1
      return
    }
    ours = -1
    // Only a frame's input reaches the timeline unseen; any other unexplained upward move is the browser clamping.
    const next = { top: scroller.scrollTop, height: scroller.scrollHeight }
    const upward = next.height >= baseline.height && next.top < baseline.top - 1
    baseline = next
    if (upward && frameHasInput()) navigate({ source: "scroll" })
    syncAtEnd()
    scheduleMinimapRefresh()
  }
  const frameHasInput = () => scroller.querySelector("iframe:hover") !== null || (document.activeElement instanceof HTMLIFrameElement && scroller.contains(document.activeElement))
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || !isTimelineScrollTarget(event.target, scroller, event.deltaY, event)) return
    navigate({ source: "wheel", direction: event.deltaY < 0 ? "up" : "down" })
  }
  /** Scrollbar drags produce no wheel or touch events; only a press at the scroller's trailing edge counts. */
  const onPointerDown = (event: PointerEvent) =>
    navigate({ source: "pointer", onScrollbar: event.target === scroller && scroller.getBoundingClientRect().right - event.clientX <= Math.max(SCROLLBAR_HIT_PX, scroller.offsetWidth - scroller.clientWidth) })
  const onKeyDown = (event: KeyboardEvent) => {
    const direction = UP_KEYS.has(event.key) ? "up" : DOWN_KEYS.has(event.key) ? "down" : null
    if (direction === null || event.defaultPrevented || !(event.target instanceof Node) || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (!scroller.contains(event.target) && event.target !== document.body && event.target !== document.documentElement) return
    if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]")) return
    if (scroller.contains(event.target) && !isTimelineScrollTarget(event.target, scroller, direction === "up" ? -1 : 1)) return
    navigate({ source: "key", key: event.key, direction })
  }
  addEventListener("keydown", onKeyDown)
  onCleanup(() => removeEventListener("keydown", onKeyDown))
  /**
   * The one scroll owner while a reply grows and you follow (t3code's maintainScrollAtEnd, animated while working): each
   * frame glides scrollTop a share of the way to the end, so the newest line rises steadily instead of jumping a line per
   * chunk. A jump bigger than follow-snap (a sent message, a whole block at once) lands at once.
   */
  /**
   * t3code's new-turn anchor (useTimelineFollow, observeTimelineRun, ChatList anchoredEndSpace): a run that starts while you
   * follow pins its user message to the top and the reply grows below it, over end space that shrinks as the reply fills
   * it. The run's first tool or thought releases it to the live end (shouldReleaseTimelineAnchorForToolActivity), and so
   * does any navigation.
   */
  const [anchorId, setAnchorId] = createSignal<string | null>(null)
  let anchorSpace!: HTMLDivElement
  let observedRun: TimelineRunObservation | null = null
  /**
   * A release by the run (its first tool or thought) or by the reader keeps the end space the view stands on and lets it
   * drain as the reply fills it, so the anchored message never drops back down when the space collapses under it. A
   * release that goes to the end (send, the pill) drops it at once.
   */
  let draining = false
  const releaseAnchor = (drain = false) => {
    if (untrack(anchorId) === null) return
    setAnchorId(null)
    draining = drain
    if (drain) drainSpace()
    else anchorSpace.style.height = "0px"
  }
  /** Shrinks draining end space to what keeps the current scroll in range; false once none is left. */
  const drainSpace = () => {
    if (!draining) return false
    const offset = scroller.scrollTop - scroller.getBoundingClientRect().top
    const contentEnd = anchorSpace.getBoundingClientRect().top + offset + (parseFloat(getComputedStyle(column).paddingBottom) || 0)
    const need = Math.max(0, Math.ceil(scroller.scrollTop + scroller.clientHeight - contentEnd))
    anchorSpace.style.height = need + "px"
    draining = need > 0
    return draining
  }
  /** Sizes the end space and holds the anchored message at the top; false when nothing is anchored. */
  const placeAnchor = () => {
    const id = untrack(anchorId)
    if (id === null) return false
    const row = column.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`)
    if (!row) return true
    // The anchored message sits where a chat's first row does (t3code anchors at the list top plus its anchor offset; Tock's column inset is header plus that offset).
    const offset = scroller.scrollTop - scroller.getBoundingClientRect().top
    const rowTop = row.getBoundingClientRect().top + offset
    // The column fills the viewport (min-h-full), so the content ends where the end space starts, not at scrollHeight.
    const below = anchorSpace.getBoundingClientRect().top + offset + (parseFloat(getComputedStyle(column).paddingBottom) || 0) - rowTop
    anchorSpace.style.height = Math.max(0, Math.ceil(scroller.clientHeight - inset - below)) + "px"
    ours = Math.max(0, rowTop - inset)
    scroller.scrollTop = ours
    baseline = { top: scroller.scrollTop, height: scroller.scrollHeight }
    return true
  }
  let glide = 0
  const step = () => {
    glide = 0
    if (!following() || anchorId() !== null) return
    const gap = distance()
    if (gap <= 1) return
    if (gap > FOLLOW_SNAP_PX) return toEnd()
    ours = scroller.scrollTop + Math.max(1, Math.round(gap * FOLLOW_SHARE))
    scroller.scrollTop = ours
    baseline = { top: ours, height: scroller.scrollHeight }
    glide = requestAnimationFrame(step)
  }
  const followEnd = () => {
    if (!glide) glide = requestAnimationFrame(step)
  }
  onCleanup(() => cancelAnimationFrame(glide))
  /**
   * Growth while you follow always glides (follow snaps only jumps past follow-snap). Snapping at rest closed the gap the
   * glide still trailed when a reply ended in one frame: the jump Keyur saw at the very end of a stream. Until the chat's
   * first paint the end rows are still measuring in, and a chat opens at rest at its end, so it lands there at once.
   */
  const grow = new ResizeObserver(() => {
    scheduleMinimapRefresh()
    if (placeAnchor()) return syncAtEnd()
    drainSpace()
    // Until it is positioned the settle loop owns the scroll. After that the end glides only while a reply streams in (or a
    // glide is still closing in on it); content that lands at rest moves the end at once, as t3code's maintainScrollAtEnd.
    if (!untrack(positioned)) return
    if (following()) {
      if (glide || isWorking(untrack(() => props.state))) followEnd()
      else toEnd()
    }
    syncAtEnd()
  })
  /** Show more and Show less are commands (t3code's viewport.navigate): at rest they release the end, so the bubble you opened stays put. */
  const hold = () => navigate({ source: "command", releasesFollow: !isWorking(untrack(() => props.state)) })
  /**
   * t3code's preserveDisclosurePosition: opening or closing a work group, a turn or an entry keeps that row still instead
   * of the chat chasing its end, except while a turn streams and you follow it. An opened row then scrolls just enough to
   * show what it revealed above the composer (resolveDisclosureRevealScrollDelta), never past its own top.
   */
  const preserveDisclosure = (anchorKey: string, reveal?: { readonly entryId?: string; readonly contentKey?: string }) => {
    if (isWorking(untrack(() => props.state)) && following()) return
    navigate({ source: "command", releasesFollow: true })
    if (!reveal) return
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const row = column.querySelector<HTMLElement>(`[data-timeline-row-id="${CSS.escape(anchorKey)}"]`)
        if (!row) return
        const entry = reveal.entryId ? row.querySelector<HTMLElement>(`[data-work-entry-id="${CSS.escape(reveal.entryId)}"]`) : null
        const content = reveal.contentKey ? column.querySelector<HTMLElement>(`[data-timeline-row-id="${CSS.escape(reveal.contentKey)}"]`) : null
        const bounds = (entry ?? row).getBoundingClientRect()
        const viewport = scroller.getBoundingClientRect()
        const delta = resolveDisclosureRevealScrollDelta({
          rowTop: bounds.top,
          rowBottom: content?.getBoundingClientRect().bottom ?? bounds.bottom,
          viewportTop: viewport.top,
          viewportBottom: viewport.bottom,
          composerOverlayHeight: parseFloat(getComputedStyle(column).paddingBottom) || 0,
          anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET,
        })
        if (delta > 0) scroller.scrollBy({ top: delta, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
      }),
    )
  }
  onSettled(() => {
    inset = parseFloat(getComputedStyle(column).paddingTop) || 0
    setListStart(inset)
    // t3code turns native anchoring off and keeps the line being read in place itself, unless the view follows the end, a new turn is anchored, or find owns the scroll.
    stopPreserving = preserveReadingPosition(scroller, () => !following() && untrack(anchorId) === null && !untrack(findActive))
    scroller.addEventListener("tock:hold", hold)
    // border-box: the column's bottom padding is the composer and follow-up reserve; when it grows (chips arrive, the
    // composer gets taller) the chat must keep following the end, and a content-box observer never sees padding change.
    grow.observe(column, { box: "border-box" })
    settleFrame = requestAnimationFrame(settle)
  })
  /**
   * Each frame until the chat shows: land at the end (or the remembered place), then wait for a frame in which neither the
   * content height nor the scroll moved. Starts once the rows can render and the chat has its history.
   */
  const saved = remembered.get(props.sessionId)
  let settleFrame = 0
  let settleFrames = 0
  let settledAs = ""
  let stableFrames = 0
  const visualsDrawn = () =>
    [...column.querySelectorAll<HTMLElement>("[data-react=visual]")].every((card) => card.querySelector("iframe")?.hasAttribute("data-drawn") ?? true)
  /**
   * The chat shows only once its end is really laid out: the last row is mounted, the list's measured size has reached the
   * viewport's end, and every mounted visual card has drawn. A list that has only estimated its first screen has none of
   * that, and revealing it there is what slid the chat after its first paint.
   */
  let mountHeight = 0
  const endLaidOut = () => {
    const all = untrack(keys)
    if (all.length === 0) return true
    if (list === undefined) return false
    const last = all[all.length - 1]!
    // virtua measures a row when it mounts it; a first frame that has measured none of the last row is still an estimate.
    // Until the first row measures in, the DOM's height is only the column's padding: the list has not laid out at all.
    const laidOut = scroller.scrollHeight > mountHeight
    const measuredLastRow = (list.cache[0]?.[all.length - 1] ?? 0) > 0
    return (
      laidOut &&
      measuredLastRow &&
      column.querySelector(`[data-transcript-key="${CSS.escape(last)}"]`) !== null &&
      scroller.scrollHeight - scroller.clientHeight <= scroller.scrollTop + 2 &&
      visualsDrawn()
    )
  }
  const settle = () => {
    settleFrame = 0
    // A thread with no rows has not loaded: revealing it now would pin the end of an empty column and then ride the rows
    // down as they measure in, which is the switch jump. The parent shows its empty state for a thread that has none.
    const loaded = list !== undefined && keys().length > 0
    if (loaded) {
      if (mountHeight === 0) mountHeight = scroller.scrollHeight
      if (saved && !saved.atEnd) {
        ours = saved.top
        scroller.scrollTop = saved.top
        baseline = { top: scroller.scrollTop, height: scroller.scrollHeight }
        dispatch({ type: "navigated" })
      } else toEnd()
      const now = `${scroller.scrollHeight}:${scroller.scrollTop}:${untrack(keys).length}`
      stableFrames = now === settledAs ? stableFrames + 1 : 0
      // A visual card reserves its measured height (visual-heights.ts, t3code's measuredContentHeights) or reports it once
      // its page loads. The chat is revealed only after every mounted card has drawn, or the view lands in the wrong place
      // and slides after the first paint as the frames grow.
      if ((stableFrames >= 2 && endLaidOut()) || ++settleFrames > SETTLE_MAX_FRAMES) {
        setPositioned(true)
        wasAtEnd = atEnd()
        showPill(!following())
        scheduleMinimapRefresh()
        return
      }
      settledAs = now
    }
    settleFrame = requestAnimationFrame(settle)
  }
  let stopPreserving = () => {}
  onCleanup(() => {
    cancelAnimationFrame(settleFrame)
    grow.disconnect()
    stopPreserving()
    if (!list || !untrack(positioned)) return
    remembered.delete(props.sessionId)
    remembered.set(props.sessionId, { cache: list.cache, count: untrack(keys).length, atEnd: following(), top: scroller.scrollTop })
    for (const id of remembered.keys()) if (remembered.size > REMEMBERED_CHATS) remembered.delete(id)
  })
  /** t3code's timeline (t3code:apps/web/src/components/chat/MessagesTimeline.tsx): the rows t3code derives from this chat's turn items, with the work groups, turn folds and live rows its logic decides. */
  const [expandedWorkGroupIds, setExpandedWorkGroupIds] = createSignal<ReadonlySet<string>>(new Set())
  const [expandedRunIds, setExpandedRunIds] = createSignal<ReadonlySet<RunId>>(new Set())
  let expandedEntries = new Set<string>()
  createEffect(
    () => props.sessionId,
    () => {
      setExpandedWorkGroupIds(new Set<string>())
      setExpandedRunIds(new Set<RunId>())
      expandedEntries = new Set()
    },
  )
  const toggled = <T,>(set: ReadonlySet<T>, value: T) => {
    const next = new Set(set)
    if (!next.delete(value)) next.add(value)
    return next
  }
  /**
   * The thread as plain values, read once per change: every derivation below walks the whole history, and reading it
   * through the store's proxies made each streamed delta pay a tracked read per field of every entry. Stored entries are
   * append-only records, so their list is tracked by element; the live run, steps and parting reply are tracked deeply.
   */
  const entries = createMemo(
    () => {
      const list = props.state?.entries
      if (!list) return []
      for (let index = 0; index < list.length; index++) void list[index]
      return snapshot(list)
    },
    { equals: false },
  )
  const plain = <T,>(value: T): T => (value === null || typeof value !== "object" ? value : (track(value), snapshot(value)))
  const live = createMemo(() => plain(props.state?.live ?? null), { equals: false })
  const steps = createMemo(() => plain(props.state?.steps ?? {}), { equals: false })
  const parting = createMemo(() => plain(props.state?.parting ?? null), { equals: false })
  const stableTurnItems = keepUnchanged((item: TockTimelineInput["visibleTurnItems"][number]) => item.sourceItemId)
  const timelineInput = createMemo(() => {
    if (!props.state) return null
    const input = tockTimelineInput({ threadId: props.sessionId, entries: entries(), live: live(), steps: steps(), parting: parting(), now: Date.now() })
    return { ...input, visibleTurnItems: stableTurnItems(input.visibleTurnItems) }
  })
  /** t3code's useIncrementalTimelineEntries: a streamed update re-derives only the turn items it changed. */
  let entriesProjection: TimelineEntriesProjection | null = null
  const timelineEntries = createMemo(() => {
    const input = timelineInput()
    if (!input) return []
    entriesProjection = deriveTimelineEntriesFromVisibleTurnItemsWithState({ visibleTurnItems: input.visibleTurnItems, optimisticMessages: NO_OPTIMISTIC_MESSAGES, attachmentUrlById: input.attachmentUrlById }, entriesProjection)
    return entriesProjection.entries
  })
  createEffect(
    () => [props.sessionId, props.state !== undefined && props.state.phase !== "loading", timelineInput()?.runningRunId ?? null] as const,
    ([threadKey, hydrated, runId]) => {
      const started = observeTimelineRun(observedRun, { threadKey, hydrated, runId, queued: false, messageId: runId === null ? null : MessageId.make(runId.slice("run:".length)) })
      if (threadKey !== observedRun?.threadKey) releaseAnchor()
      observedRun = started.observation
      if (started.anchorMessageId === null || !following()) return
      showPill(false)
      setAnchorId(started.anchorMessageId)
      requestAnimationFrame(() => placeAnchor())
    },
  )
  createEffect(
    () => shouldReleaseTimelineAnchorForToolActivity({ anchorMessageId: anchorId() === null ? null : MessageId.make(anchorId()!), liveFollowEnabled: following(), runningTurnId: timelineInput()?.runningRunId ?? null, timelineEntries: timelineEntries() }),
    (release) => {
      if (!release) return
      releaseAnchor(true)
      followEnd()
    },
  )
  /** t3code's useIncrementalTimelineRows and useStableRows: a streamed text update patches its message rows from the previous projection instead of deriving every row again, and unchanged rows keep their identity. */
  let projection: ReturnType<typeof deriveMessagesTimelineRowsWithState> | null = null
  let stable: StableMessagesTimelineRowsState = { byId: new Map(), result: [] }
  const rows = createMemo(() => {
    const input = timelineInput()
    if (!input) return []
    const rowsInput: MessagesTimelineRowsInput = {
      timelineEntries: timelineEntries(),
      latestRun: input.latestRun,
      runningRunId: input.runningRunId,
      isWorking: input.isWorking,
      activeTurnStartedAt: input.activeTurnStartedAt,
      expandedWorkGroupIds: expandedWorkGroupIds(),
      expandedRunIds: expandedRunIds(),
      pendingApprovalRequestIds: new Set(input.pendingApprovals.map((approval) => approval.requestId)),
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    }
    if (projection === null || !sameRowsInput(projection.input, rowsInput)) projection = deriveMessagesTimelineRowsWithState(rowsInput, projection)
    stable = computeStableMessagesTimelineRows(projection.rows, stable)
    return stable.result
  })
  /**
   * t3code's timeline minimap (MessagesTimeline refreshMinimap, measureTimelineGutter): one strip per turn, lit while any of
   * the turn is in view; the current turn is the first user message below the target offset, else the one being read.
   */
  const minimapItems = createMemo(() => markdownModule()?.deriveTimelineMinimapItems(rows()) ?? [])
  const minimapStrips = new Map<string, HTMLSpanElement>()
  const [minimapCurrentIndex, setMinimapCurrentIndex] = createSignal<number | null>(null)
  const [minimapAtEnd, setMinimapAtEnd] = createSignal(false)
  const [minimapSideGutter, setMinimapSideGutter] = createSignal(0)
  let minimapFrame = 0
  /** t3code's refreshMinimap reads the visible range from the list's cached positions, never from a rect per row. */
  const refreshMinimap = () => {
    const items = untrack(minimapItems)
    if (items.length === 0 || props.kept || !list) return
    setMinimapSideGutter(column.getBoundingClientRect().left - scroller.getBoundingClientRect().left)
    const shown = untrack(keys)
    const rowIndex = untrack(rowIndexByKey)
    const bottom = scroller.scrollTop + scroller.clientHeight
    const range = (top: number) => {
      let start: number | null = null
      let end: number | null = null
      if (!list || shown.length === 0 || top >= bottom) return { start, end }
      for (let at = list.findItemIndex(top), last = list.findItemIndex(bottom - 1); at <= last; at++) {
        const index = rowIndex.get(shown[at]!)
        if (index === undefined) continue
        start ??= index
        end = index
      }
      return { start, end }
    }
    // The column's top inset is the header plus t3code's target offset: rows above it read as scrolled past.
    const visible = range(scroller.scrollTop + inset - TIMELINE_MINIMAP_TARGET_OFFSET)
    const stripsInView = new Map<HTMLSpanElement, boolean>()
    for (const [index, item] of items.entries()) {
      const strip = minimapStrips.get(item.id)
      if (!strip) continue
      const inView = isTimelineMinimapTurnVisible(item.rowIndex, items[index + 1]?.rowIndex, visible.start, visible.end)
      stripsInView.set(strip, inView || stripsInView.get(strip) === true)
    }
    for (const [strip, inView] of stripsInView) if (strip.dataset.inView !== String(inView)) strip.dataset.inView = String(inView)
    const current = range(scroller.scrollTop + inset + 1)
    setMinimapCurrentIndex(resolveTimelineMinimapCurrentIndex({ visibleStart: current.start, visibleEnd: current.end, rowIndices: items.map((item) => item.rowIndex) }))
    setMinimapAtEnd(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 1)
  }
  const scheduleMinimapRefresh = () => {
    if (minimapFrame) return
    minimapFrame = requestAnimationFrame(() => {
      minimapFrame = 0
      refreshMinimap()
    })
  }
  onCleanup(() => cancelAnimationFrame(minimapFrame))
  createEffect(minimapItems, () => scheduleMinimapRefresh())
  /** t3code scrolls the turn's user message to its target offset; Tock's offset sits under the header, where a chat's first row does. */
  const selectMinimapItem = (item: { readonly id: string }) => {
    navigate({ source: "command", releasesFollow: true })
    const land = () => {
      const row = column.querySelector<HTMLElement>(`[data-timeline-row-id="${CSS.escape(item.id)}"]`)
      if (!row) return false
      const top = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - inset
      scroller.scrollTo({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
      return true
    }
    if (land()) return
    reveal("row:" + item.id, "start")
    requestAnimationFrame(() => requestAnimationFrame(land))
  }
  const pendingApprovals = createMemo(() => new Map((timelineInput()?.pendingApprovals ?? []).map((approval) => [approval.requestId as string, approval])))
  const [responding, setResponding] = createSignal<ReadonlySet<string>>(new Set())
  /** Asks t3code draws in its own rows (approvals, secret requests) by their call; the rest stay Tock's ask cards. */
  const askItems = createMemo(() => new Map(built().flatMap((item): [string, Item][] => (item.kind === "ask" ? [[item.callId, item]] : []))))
  const askInRow = (item: Item) => item.kind === "ask" && (item.ask.kind === "approval" || item.ask.kind === "secret")
  const rowCtx: TimelineRowContextValue = {
    workspaceRoot: undefined,
    get isWorking() {
      return timelineInput()?.isWorking ?? false
    },
    get latestRunId() {
      return timelineInput()?.latestRun?.runId ?? null
    },
    get liveAnswerPreview() {
      return liveAnswerPreview(timelineEntries())
    },
    get pendingApprovals() {
      return pendingApprovals()
    },
    get respondingRequestIds() {
      return responding()
    },
    onRespondToApproval: (requestId, decision) => {
      setResponding((set) => new Set(set).add(requestId))
      void answerAsk(props.sessionId, decision === "accept" ? "Approve" : "Deny").finally(() =>
        setResponding((set) => {
          const next = new Set(set)
          next.delete(requestId)
          return next
        }),
      )
    },
    renderAsk: (callId) => <Show when={askItems().get(callId)}>{(ask) => view(ask as () => Item)}</Show>,
    get expandedEntries() {
      return expandedEntries
    },
    onToggleWorkGroup: (groupId, rowId) => {
      preserveDisclosure(rowId, expandedWorkGroupIds().has(groupId) ? undefined : { contentKey: `${groupId}:details` })
      setExpandedWorkGroupIds((set) => toggled(set, groupId))
    },
    onToggleTurnFold: (runId) => {
      preserveDisclosure(`turn-fold:${runId}`)
      setExpandedRunIds((set) => toggled(set, runId))
    },
    onToggleWorkEntry: (entryId, collapsed) => {
      const rowId = column.querySelector(`[data-work-entry-id="${CSS.escape(entryId)}"]`)?.closest("[data-timeline-row-id]")?.getAttribute("data-timeline-row-id")
      if (rowId) preserveDisclosure(rowId, collapsed ? undefined : { entryId })
    },
    Markdown: (markdown) => <ChatMarkdown text={markdown.text} inline={markdown.inline} isStreaming={markdown.streaming} streamingId={markdown.streamingId} lineBreaks={markdown.lineBreaks} class={markdown.class} extensions={markdown.extensions} />,
    renderMessage: (row) => <Show when={messageItems().get(row().message.id)}>{(item) => view(item as () => Item, () => row().showAssistantMeta)}</Show>,
  }
  /** Items keep their identity while their content is unchanged, so a streamed delta reaches only the live item's row. */
  const stableItems = keepUnchanged((item: Item) => item.key)
  const built = createMemo(() => stableItems(props.state ? buildItems(entries(), live(), props.state.pending, app.connection === "open" || app.connection === "connecting", Date.now(), parting()) : []))
  /** The chat's own message items by the id t3code's rows give them: a user message by its ref, agent text by its key. */
  const messageItems = createMemo(() => new Map<string, Item>(built().flatMap((item): [string, Item][] => (item.kind === "user" || item.kind === "routine" ? (item.ref ? [[item.ref, item]] : []) : item.kind === "text" ? [[item.key, item]] : []))))
  /** Every message's text by its ref, for replies: what a quote of the whole message says, and whether a quote's source is still here. */
  const refs = createMemo(() => new Map(built().flatMap((item) => (item.kind === "user" || item.kind === "text") && item.ref ? [[item.ref, item.kind === "user" ? (parseQuote(splitFiles(item.text).text)?.body ?? splitFiles(item.text).text) : item.text] as const] : [])))
  const groupOf = (item: Item) => (item.kind === "text" ? item.key.replace(/:\d+$/, "") : item.kind === "user" ? item.key : undefined)
  /** TDS CxDividersTime "New": a rose "N new" divider where the messages that arrived while you were scrolled up start; it stays until you send. */
  const [seen, setSeen] = createSignal<ReadonlySet<string>>()
  let jump: HTMLButtonElement | undefined
  void jump
  createEffect(away, (on) => {
    if (on && !untrack(seen)) setSeen(new Set(untrack(built).flatMap((item) => groupOf(item) ?? [])))
    if (!on && !untrack(items).some((item) => item.key === "divider:new")) setSeen(undefined)
  })
  createEffect(
    () => props.sessionId,
    () => void setSeen(undefined),
  )
  createEffect(
    () => props.state?.pending.at(-1)?.id,
    (sent) => void (sent && setSeen(undefined)),
  )
  /** Opening an unread chat starts the divider at the server's read cursor: the replies after it are the "N new". */
  createEffect(
    () => (props.state?.fresh ? props.state.readFrom : null),
    (from) => {
      if (from === null || from === undefined || untrack(seen)) return
      setSeen(new Set(untrack(built).flatMap((item) => ((item.kind === "user" || item.kind === "text") && (item.at === null || item.at <= from) ? (groupOf(item) ?? []) : []))))
    },
  )
  const items = createMemo(() => {
    const all = built()
    const known = seen()
    if (!known) return all
    const at = all.findIndex((item) => groupOf(item) !== undefined && !known.has(groupOf(item)!))
    if (at < 0) return all
    const count = new Set(all.slice(at).flatMap((item) => groupOf(item) ?? [])).size
    return [...all.slice(0, at), { kind: "divider", key: "divider:new", text: `${count} new`, tone: "new" } as const, ...all.slice(at)]
  })
  /**
   * The transcript: t3code's rows in order, with Tock's own items (asks, cards, time dividers, captions, sends not yet
   * stored) placed before the next message they came before, or at the end.
   */
  type Shown = { readonly key: string; readonly row: MessagesTimelineRow } | { readonly key: string; readonly item: Item }
  const merged = createMemo((): Shown[] => {
    const all = items()
    const rowIndex = new Map<string, number>(rows().flatMap((row, index): [string, number][] => (row.kind === "message" ? [[row.message.id, index]] : [])))
    const idOf = (item: Item) => (item.kind === "user" || item.kind === "routine" ? item.ref : item.kind === "text" ? item.key : undefined)
    const before = new Map<number, Item[]>()
    const tail: Item[] = []
    let waiting: Item[] = []
    for (const item of all) {
      if (askInRow(item)) continue
      const id = idOf(item)
      const at = id === undefined ? undefined : rowIndex.get(id)
      if (at !== undefined) {
        if (waiting.length) before.set(at, [...(before.get(at) ?? []), ...waiting])
        waiting = []
      } else if (id === undefined || !messageItems().has(id)) waiting.push(item)
    }
    tail.push(...waiting)
    return [
      ...rows().flatMap((row, index): Shown[] => [...(before.get(index) ?? []).map((item) => ({ key: item.key, item })), { key: "row:" + row.id, row }]),
      ...tail.map((item) => ({ key: item.key, item })),
    ]
  })
  /**
   * The virtual list's data is the entries' keys: a key stays the same string while its row or item changes, so a row
   * keeps its mount through every delta and only what it shows updates. The array keeps its identity while no key moved.
   */
  const byKey = createMemo(() => new Map<string, Shown>(merged().map((entry) => [entry.key, entry])))
  let lastKeys: readonly string[] = []
  const keys = createMemo(() => {
    const next = merged().map((entry) => entry.key)
    if (next.length === lastKeys.length && next.every((key, index) => key === lastKeys[index])) return lastKeys
    return (lastKeys = next)
  })
  /** Each key's index among t3code's rows, for the minimap's visible range. */
  const rowIndexByKey = createMemo(() => new Map(rows().map((row, index) => ["row:" + row.id, index])))
  /** A key's message ref: what reply jumps and citations name. */
  const refOf = (entry: Shown | undefined) => {
    if (!entry) return undefined
    const item = "row" in entry ? (entry.row.kind === "message" ? messageItems().get(entry.row.message.id) : undefined) : entry.item
    return item && (item.kind === "user" || item.kind === "text" || item.kind === "card" || item.kind === "routine") ? item.ref : undefined
  }
  /**
   * Rows the list keeps mounted off screen (t3code's alwaysRender): a native selection's rows, the row a reveal scrolls to,
   * and every row while find in chat walks the transcript's text.
   */
  const [selectedKeys, setSelectedKeys] = createSignal<readonly string[]>([])
  const [revealed, setRevealed] = createSignal<string>()
  const [findActive, setFindActive] = createSignal(false)
  const keepMounted = createMemo(() => {
    const shown = keys()
    if (findActive()) return shown.map((_, index) => index)
    const pinned = [...selectedKeys(), revealed()].flatMap((key) => (key === undefined ? [] : [shown.indexOf(key)])).filter((index) => index >= 0)
    if (pinned.length === 0) return undefined
    const first = Math.min(...pinned)
    return Array.from({ length: Math.max(...pinned) - first + 1 }, (_, index) => first + index)
  })
  /** Scrolls the list to a key that may not be mounted, and keeps it mounted until the next reveal. */
  const reveal = (key: string, align: "start" | "center" = "center") => {
    const index = untrack(keys).indexOf(key)
    if (index < 0 || !list) return false
    setRevealed(key)
    list.scrollToIndex(index, { align })
    return true
  }
  /** t3code's useSelectedTimelineRowIds: a selection's rows (and those between them) stay mounted while it lasts, so its ends never move onto other rows. */
  const onSelectionChange = () => {
    if (props.kept) return
    const selection = document.getSelection()
    const range = selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
    const next: string[] = []
    if (range?.intersectsNode(column)) for (const element of column.querySelectorAll<HTMLElement>("[data-transcript-key]")) if (range.intersectsNode(element)) next.push(element.dataset.transcriptKey!)
    setSelectedKeys((now) => (now.length === next.length && now.every((key, index) => key === next[index]) ? now : next))
  }
  document.addEventListener("selectionchange", onSelectionChange)
  onCleanup(() => document.removeEventListener("selectionchange", onSelectionChange))
  /** Reply jumps and citations name a message by its ref; the list scrolls it into view so the caller finds it mounted. */
  const onReveal = (event: Event) => {
    const ref = (event as CustomEvent<{ ref: string }>).detail?.ref
    if (props.kept || !ref) return
    const map = untrack(byKey)
    const key = untrack(keys).find((key) => {
      const own = refOf(map.get(key))
      return own !== undefined && (own === ref || messageRef(own) === ref)
    })
    if (key) reveal(key)
  }
  const onFind = (event: Event) => {
    if (!props.kept) setFindActive(event.type === "tock:transcript-all")
  }
  addEventListener("tock:transcript-reveal", onReveal)
  addEventListener("tock:transcript-all", onFind)
  addEventListener("tock:transcript-windowed", onFind)
  onCleanup(() => {
    removeEventListener("tock:transcript-reveal", onReveal)
    removeEventListener("tock:transcript-all", onFind)
    removeEventListener("tock:transcript-windowed", onFind)
  })
  /** t3code's scrollToEndSummary: what waits at the end while the pill shows, the queued messages. */
  const pillSummary = () => {
    const queued = props.state?.pending.filter((item) => item.status === "queued").length ?? 0
    return queued === 0 ? null : `${queued} queued`
  }
  createEffect(
    () => props.state?.pending.at(-1)?.id,
    (sent) => {
      if (!sent) return
      const before = untrack(anchorId)
      // t3code scrolls to the end on send and anchors when the run starts; a run that started before this frame keeps its anchor.
      requestAnimationFrame(() => {
        const started = untrack(anchorId)
        toEnd()
        if (started === null || started === before) return
        setAnchorId(started)
        placeAnchor()
      })
    },
  )
  /** t3code shows an assistant message's meta (actions and time) only on the turn's last answer; narration between bursts has none. */
  const view = (item: () => Item, meta: () => boolean = () => true) => (
    <Switch>
      <Match when={item().kind === "text"}>
        <Message sessionId={props.sessionId} side="agent" meta={meta()} target={(item() as Extract<Item, { kind: "text" }>).ref} at={(item() as Extract<Item, { kind: "text" }>).at} text={(item() as Extract<Item, { kind: "text" }>).text}>
          <ChatMarkdown
            text={(item() as Extract<Item, { kind: "text" }>).text}
            isStreaming={(item() as Extract<Item, { kind: "text" }>).streaming}
            streamingId={(item() as Extract<Item, { kind: "text" }>).key}
            lineBreaks={shouldPreserveAssistantLineBreaks((item() as Extract<Item, { kind: "text" }>).text)}
            headingLevelOffset={MESSAGE_HEADING_LEVEL}
            renderInsights
            address={(item() as Extract<Item, { kind: "text" }>).ref}
          />
        </Message>
      </Match>
      <Match when={item().kind === "user" || item().kind === "routine"}>
        <Message sessionId={props.sessionId} side={item().kind === "user" ? "me" : "agent"} target={(item() as { ref?: string }).ref} at={(item() as Extract<Item, { kind: "user" | "routine" }>).at} text={(item() as Extract<Item, { kind: "user" | "routine" }>).text}>
          <Bubble item={item() as Extract<Item, { kind: "user" | "routine" }>} has={(ref) => refs().has(ref)} />
        </Message>
      </Match>
      <Match when={item().kind === "ask" && (item() as Extract<Item, { kind: "ask" }>)}>
        {(ask) => <AskCard sessionId={props.sessionId} ask={ask().ask} answer={ask().answer} pending={ask().pending} />}
      </Match>
      <Match when={item().kind === "card" && (item() as Extract<Item, { kind: "card" }>)}>
        {(card) => (
          // Cards and visuals are messages too: the same hover rail (react, reply, copy, more) wakes anywhere on their row.
          <Message sessionId={props.sessionId} side="agent" target={card().ref} at={card().at} text={"title" in card().card ? String((card().card as { title: string }).title) : ""}>
            <ToolCard sessionId={props.sessionId} card={card().card} />
          </Message>
        )}
      </Match>
      <Match when={item().kind === "caption"}>
        <UpdateRow side={(item() as Extract<Item, { kind: "caption" }>).side}>{(item() as Extract<Item, { kind: "caption" }>).text}</UpdateRow>
      </Match>
      <Match when={item().kind === "divider"}>
        <Stamp tone={(item() as Extract<Item, { kind: "divider" }>).tone}>{(item() as Extract<Item, { kind: "divider" }>).text}</Stamp>
      </Match>
    </Switch>
  )
  return (
    <>
    {/* t3code's timeline scrolls in its ScrollArea. The scroller keeps its place when content above it changes (overflow-anchor), and a kept chat stays laid out but unpainted. */}
    <TooltipScrollDismissArea class="absolute inset-0 isolate data-kept:pointer-events-none data-kept:invisible" data-kept={props.kept ? "" : undefined}>
    <ScrollArea
      viewportRef={(el) => (scroller = el)}
      viewportClass="[overflow-anchor:none] data-kept:invisible data-kept:pointer-events-none data-kept:[content-visibility:hidden]"
      viewportProps={{
        "data-timeline-viewport": "",
        "data-kept": props.kept ? "" : undefined,
        "data-away": away() ? "" : undefined,
        "data-ready": positioned() ? "" : undefined,
        inert: props.kept,
        "aria-hidden": props.kept ? "true" : undefined,
        onContextMenu: openLinkMenu,
        onScroll,
        onWheel,
        onPointerDown,
        onTouchMove: () => navigate({ source: "touch" }),
      }}
    >
        <div ref={column} data-timeline-column="" data-motion="" data-positioned={positioned() ? "" : undefined} class="mx-auto flex min-h-full w-[calc(100%-40px)] max-w-(--chat-content-max-width) flex-col gap-3 pt-[84px] pb-[max(112px,calc(var(--composer-reserve,112px)+var(--followup-reserve,0px)+16px))] invisible opacity-0 transition-opacity duration-150 ease-out data-positioned:visible data-positioned:opacity-100 in-data-narrow:px-3">
          {/* t3code renders markdown with the app; Tock's Words chunk loads right after start, so the rows wait for it rather than paint raw markdown first. */}
          <TimelineRowCtx value={rowCtx}>
            {/* t3code's LegendList (MessagesTimeline): only the rows near the viewport are mounted, positioned from measured sizes. virtua ships with the Words chunk the rows already wait for. Rows stay clickable while the list scrolls (the follow glide scrolls every frame). */}
            <Show when={markdownModule()}>
              {(words) => (
                <div class="contents *:pointer-events-auto!">
                  <Dynamic
                    component={words().Virtualizer as Component<VirtualizerProps<string>>}
                    ref={list}
                    data={keys()}
                    scrollRef={viewport()}
                    startMargin={listStart()}
                    keepMounted={keepMounted()}
                    cache={saved && saved.count === keys().length ? saved.cache : undefined}
                    onResize={scheduleMinimapRefresh}
                  >
                    {(key: string, index: () => number) => {
                      const entry = createMemo(() => byKey().get(key), { equals: (a: Shown | undefined, b: Shown | undefined) => a === b || (a !== undefined && b !== undefined && ("row" in a ? "row" in b && a.row === b.row : "item" in b && a.item === b.item)) })
                      return (
                        <div class={"flex flex-col" + (index() > 0 && entry() !== undefined && "item" in entry()! ? " py-1.5" : "")} data-transcript-key={key}>
                          <Show when={entry()}>
                            {(shown) => (
                              <Show when={"row" in shown() ? (shown() as { row: MessagesTimelineRow }).row : undefined} fallback={view(() => (shown() as { item: Item }).item)}>
                                {(row) => <TimelineRowContent row={row()} />}
                              </Show>
                            )}
                          </Show>
                        </div>
                      )
                    }}
                  </Dynamic>
                </div>
              )}
            </Show>
          </TimelineRowCtx>
          {/* t3code renders queued sends as the timeline's list footer (MessagesTimeline footer, QueuedRunsControl). */}
          <Show when={!props.kept}>
            <QueuedRuns items={(props.state?.pending ?? []).filter((item) => item.status === "queued")} onRemove={(id) => void cancelQueued(props.sessionId, id)} />
          </Show>
          <div ref={anchorSpace} aria-hidden="true" class="shrink-0" />
        </div>
    </ScrollArea>
    </TooltipScrollDismissArea>
    {/* The edge fades are a painted overlay, not a mask on the scroller: a mask made every scrolled frame repaint and re-layerize the whole chat. The tail above the composer shows only while there is more chat below. */}
    <div class={"pointer-events-none absolute inset-0 [contain:strict]" + (props.kept ? " hidden" : "")} aria-hidden="true">
      <div class="absolute inset-x-0 top-0 h-[120px] bg-[linear-gradient(to_bottom,var(--background)_52px,transparent)]" />
      <div class="absolute inset-x-0 bottom-0 h-[var(--composer-reserve,48px)] bg-background" />
      <div class={"absolute inset-x-0 bottom-[var(--composer-reserve,48px)] h-[28px] bg-[linear-gradient(to_top,var(--background),transparent)] transition-opacity duration-200 ease-out " + (away() ? "opacity-100" : "opacity-0")} />
    </div>
    <Show when={!props.kept && positioned() && markdownModule()}>
      {(words) => (
        <Dynamic
          component={words().TimelineMinimap}
          items={minimapItems()}
          hasPersistentGutter={resolveTimelineMinimapHasPersistentGutter(minimapSideGutter())}
          hitStrip={resolveTimelineMinimapHitStrip(minimapSideGutter())}
          currentIndex={minimapCurrentIndex()}
          atEnd={minimapAtEnd()}
          stripMap={minimapStrips}
          preview={(item) => words().resolveTimelineMinimapPreview(item)}
          onWheel={(event) => words().forwardWheelToTimeline(event, scroller)}
          onSelect={selectMinimapItem}
        />
      )}
    </Show>
    <ScrollPill ref={(el) => (jump = el)} shown={away()} summary={pillSummary()} onClick={() => toEnd(true)} />
    <ReplyActions sessionId={props.sessionId} scroller={() => scroller} text={(ref) => refs().get(ref)} />
    <LinkMenu />
    </>
  )
}
