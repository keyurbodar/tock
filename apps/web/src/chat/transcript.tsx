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
import type { ChatMessage } from "@tock/client/timeline/types"
import { computeStableMessagesTimelineRows, deriveMessagesTimelineRowsWithState, isTimelineMinimapTurnVisible, sameRowsInput, type MessagesTimelineRowsInput, liveAnswerPreviewForVisibility, resolveTimelineIsAtEnd, resolveTimelineMinimapCurrentIndex, resolveTimelineMinimapHasPersistentGutter, resolveTimelineMinimapHitStrip, TIMELINE_MINIMAP_TARGET_OFFSET, type MessagesTimelineRow, type StableMessagesTimelineRowsState } from "@tock/client/timeline/MessagesTimeline.logic"
import { attachTimelineViewport as attachTimelineViewportTo } from "@tock/client/timeline/timelineViewport"
import { CHAT_TIMELINE_ANCHOR_OFFSET, readTimelinePosition, rememberTimelinePosition, resolveDisclosureRevealScrollDelta } from "@tock/client/timeline/timelineScrollAnchoring"
import { resolveWorkGroupScrollAnchor } from "@tock/client/timeline/scrollAnchor"
import { startTimelinePositionRestore } from "./useTimelinePositionRestore"
import { createMaintainScrollAtEnd } from "./maintainScrollAtEnd"
import { createAnchoredEndSpace } from "./anchoredEndSpace"
import { releaseChatTimelineAnchor, useTimelineFollow, type TimelineAnchor, type TimelineListRef } from "./useTimelineFollow"
import { MessageId, type RunAttemptId, type RunId } from "@tock/client/contracts/index"
import { TimelineRowContent, TimelineRowCtx, type TimelineRowContextValue, type WorkGroupViewState } from "~/components/chat/timeline"
import { AskCard } from "./ask"
import { ToolCard } from "./cards"
import { AssistantMessageMeta, Message, messageRef } from "./message"
import { Stamp, UpdateRow, UserBubble } from "~/components/chat/message"
import { ScrollPill } from "~/components/chat/scroll-pill"
import { ScrollArea } from "~/components/ui/scroll-area"
import { splitFiles } from "./attachments"
import { Attachments } from "./files"
import { LinkMenu, openLinkMenu } from "./link"
import { parseQuote } from "./quote"
import { QuoteChip, ReplyActions } from "./reply"
import { answerAsk, app, isWorking, type ThreadState } from "../state/app"
import { preserveReadingPosition } from "@tock/client/lib/preserveReadingPosition"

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

function Bubble(props: {
  item: Extract<Item, { kind: "user" | "routine" }>
  has: (ref: string) => boolean
  groupedWithPrev?: boolean
  groupedWithNext?: boolean
  enter?: boolean
}) {
  const mine = () => props.item.kind === "user"
  const parts = createMemo(() => splitFiles(props.item.text))
  const quoted = createMemo(() => parseQuote(parts().text))
  const fold = createFold(() => (props.item.kind === "user" ? props.item.ref : undefined) ?? props.item.key)
  return (
    <>
      <Show when={parts().files.length > 0}>
        <div class="flex min-w-0 max-w-full flex-col data-[side=agent]:max-w-full data-[side=me]:items-end" data-ref={props.item.kind === "user" ? props.item.ref : undefined} data-kind="media" data-side={mine() ? "me" : "agent"}>
          <Attachments files={parts().files} side={mine() ? "me" : "agent"} />
        </div>
      </Show>
      <Show when={quoted()}>{(quote) => <QuoteChip source={quote().ref} excerpt={quote().excerpt} kind={quote().kind} partial={quote().partial} exists={props.has(quote().ref)} />}</Show>
      <Show when={parts().text}>
        <UserBubble
          groupedWithPrev={props.groupedWithPrev}
          groupedWithNext={props.groupedWithNext}
          enter={props.enter}
          ref={(el: HTMLDivElement) => fold.attach(el)}
          data-side={mine() ? "me" : "agent"}
          data-ref={props.item.kind === "user" ? props.item.ref : undefined}
        >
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
const remembered = new Map<string, { readonly cache: VirtualizerHandle["cache"]; readonly count: number }>()
const REMEMBERED_CHATS = 50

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
  /** The column's bottom reserve: the composer and the follow-up chips over the timeline's end. */
  const composerTimelineInset = () => (column ? parseFloat(getComputedStyle(column).paddingBottom) || 0 : 0)
  /** t3code's attached viewport (input listeners and navigation signal), and its disposer. */
  let viewportAttach: ReturnType<typeof attachTimelineViewportTo> | undefined
  let stopViewport = () => {}
  /**
   * t3code's useTimelineFollow (t3code:apps/web/src/components/chat/useTimelineFollow.ts): the visit,
   * the follow store, the pill, the new-turn anchor and the page keys. Its two LegendList props are
   * Tock's adapters: maintainScrollAtEnd (the list's own end maintenance) and anchoredEndSpace (the
   * end space an anchored turn stands on).
   */
  const anchoredEndSpace = createAnchoredEndSpace({
    getScrollNode: () => scroller,
    getColumn: () => column,
    getSpace: () => anchorSpace,
    getInset: () => untrack(listStart),
  })
  const maintainScrollAtEnd = createMaintainScrollAtEnd({ getNode: () => scroller, isFollowing: () => following(), isAtEnd: () => atEnd() })
  /** The list as the follow hook and the position restore read it (t3code's LegendListRef calls, over virtua). */
  const timelineListRef: TimelineListRef = {
    getState: () => {
      const data = keyRows()
      return {
        data,
        scroll: scroller.scrollTop,
        contentLength: scroller.scrollHeight,
        scrollLength: scroller.clientHeight,
        positionAtIndex: (index) => list?.getItemOffset(index),
        sizeAtIndex: (index) => list?.getItemSize(index),
      }
    },
    getScrollableNode: () => scroller,
    scrollToOffset: ({ offset, animated }) => {
      const smooth = animated === true && !matchMedia("(prefers-reduced-motion: reduce)").matches
      scroller.scrollTo({ top: offset, behavior: smooth ? "smooth" : "instant" })
      return Promise.resolve()
    },
    scrollToIndex: ({ index, viewOffset }) => {
      list?.scrollToIndex(index, viewOffset === 0 ? { align: "start" } : { align: "start", offset: viewOffset })
      return Promise.resolve()
    },
    scrollToEnd: (params) => {
      const smooth = params?.animated === true && !matchMedia("(prefers-reduced-motion: reduce)").matches
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? "smooth" : "instant" })
      return Promise.resolve()
    },
    cancelScroll: () => maintainScrollAtEnd.cancel(),
  }
  /** t3code's new-turn anchor, keyed by the message the run started from. */
  const [timelineAnchor, setTimelineAnchor] = createSignal<TimelineAnchor>(releaseChatTimelineAnchor)
  const timelineAnchorMessageId = () => timelineAnchor().messageId
  let anchorSpace!: HTMLDivElement
  /** t3code settles the chat before its first paint: set once the list has landed where the thread opens. */
  const [positioned, setPositioned] = createSignal(false)
  createEffect(
    timelineAnchorMessageId,
    (messageId) => {
      anchoredEndSpace.anchor(messageId)
      if (messageId === null) return
      // t3code's list sizes the space before the hook positions the anchored row in its layout frame.
      requestAnimationFrame(() => {
        if (anchoredEndSpace.place()) follow.onTimelineAnchorReady(messageId)
      })
    },
  )
  /** The anchored message's index in the list's data, for the hook's positioning scroll. */
  const anchorIndex = (messageId: MessageId) => untrack(keys).indexOf("row:" + messageId)
  /** t3code's useTimelineFollow, constructed once the rows it observes exist below. */
  let follow!: ReturnType<typeof useTimelineFollow>
  const following = () => follow.timelineLiveFollowEnabled()
  const away = () => follow.showScrollToBottom()
  /** t3code's resolveTimelineIsAtEnd: within the re-arm threshold of the end. */
  const atEnd = () =>
    resolveTimelineIsAtEnd({
      contentLength: Math.max(scroller.clientHeight, scroller.scrollHeight - anchoredEndSpace.height()),
      scroll: scroller.scrollTop,
      scrollLength: scroller.clientHeight,
    }) === true
  /** t3code's onIsAtEndChange, called once per change of the end band as its list does. */
  let wasAtEnd = true
  const syncAtEnd = () => {
    const now = atEnd()
    if (now === wasAtEnd && !(now && follow.showScrollToBottom())) return
    wasAtEnd = now
    follow.onIsAtEndChange(now)
  }
  /** t3code's composer page keys (ChatComposer onPageScrollKeyDown/Up/Release): the composer reports them, follow runs them. */
  const onComposerPageScroll = (event: Event) => {
    if (props.kept) return
    const detail = (event as CustomEvent<{ readonly phase: "down" | "up" | "release"; readonly key?: string }>).detail
    if (!detail) return
    if (detail.phase === "release") return follow.onComposerPageScrollRelease()
    if (detail.phase === "up") return follow.onComposerPageScrollKeyUp(detail.key ?? "")
    if (detail.key === "PageUp" || detail.key === "PageDown") follow.onComposerPageScrollKeyDown(detail.key)
  }
  addEventListener("tock:composer-page-scroll", onComposerPageScroll)
  onCleanup(() => removeEventListener("tock:composer-page-scroll", onComposerPageScroll))
  /** t3code's commands (a disclosure, the minimap, show more) move the viewport; follow hears them and lets go. */
  const navigate = (navigation: { readonly source: "command"; readonly releasesFollow: boolean }) => {
    viewportAttach?.navigate({ releasesFollow: navigation.releasesFollow })
    maintainScrollAtEnd.cancel()
  }
  const [scrolledUp, setScrolledUp] = createSignal(false)
  const distFromBottom = () => {
    if (!scroller) return 0
    const effectiveHeight = Math.max(scroller.clientHeight, scroller.scrollHeight - anchoredEndSpace.height())
    return Math.max(0, effectiveHeight - scroller.scrollTop - scroller.clientHeight)
  }
  const syncScrolledUp = () => setScrolledUp(distFromBottom() > 48)
  /** The scrollTop the follow glide last wrote: its own scroll events skip the reader-intent checks and their layout reads. */
  const onScroll = () => {
    rememberPosition(following())
    syncAtEnd()
    syncScrolledUp()
    scheduleMinimapRefresh()
  }
  /**
   * Growth while the reader follows always glides in t3code's list (its maintainScrollAtEnd is
   * animated while a reply streams). Until the chat's first paint the end rows are still measuring
   * in, and a chat opens at rest at its end, so it lands there at once.
   */
  const grow = new ResizeObserver(() => {
    scheduleMinimapRefresh()
    syncScrolledUp()
    if (anchoredEndSpace.place()) return syncAtEnd()
    // Until it is positioned the settle loop owns the scroll. After that the end is maintained only
    // while a reply streams in; content that lands at rest moves the end at once.
    if (!untrack(positioned)) return
    if (following()) maintainScrollAtEnd.retain({ animated: isWorking(untrack(() => props.state)) })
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
    // t3code's attachTimelineViewport: follow hears the viewport's navigation for as long as the node exists.
    stopViewport = follow.attachTimelineViewport((viewportAttach = attachTimelineViewportTo(scroller)))
    setViewportReady(true)
    inset = parseFloat(getComputedStyle(column).paddingTop) || 0
    setListStart(inset)
    // t3code turns native anchoring off and keeps the line being read in place itself, unless the view follows the end, a new turn is anchored, or find owns the scroll.
    stopPreserving = preserveReadingPosition(scroller, () => !following() && timelineAnchorMessageId() === null && !untrack(findActive))
    const onUserScrollIntent = (event: Event) => {
      if (event.type === "wheel" && (event as WheelEvent).deltaY >= 0) return
      cancelAnimationFrame(fastScrollFrame)
      fastScrollFrame = 0
      maintainScrollAtEnd.cancel()
      viewportAttach?.navigate({ releasesFollow: true })
    }
    scroller.addEventListener("wheel", onUserScrollIntent, { passive: true })
    scroller.addEventListener("touchstart", onUserScrollIntent, { passive: true })
    scroller.addEventListener("tock:hold", hold)
    onCleanup(() => {
      scroller.removeEventListener("wheel", onUserScrollIntent)
      scroller.removeEventListener("touchstart", onUserScrollIntent)
    })
    // border-box: the column's bottom padding is the composer and follow-up reserve; when it grows (chips arrive, the
    // composer gets taller) the chat must keep following the end, and a content-box observer never sees padding change.
    grow.observe(column, { box: "border-box" })
  })
  /** Virtua's list attaches on the settle tick; the restore runs once both the viewport and the rows exist. */
  const [viewportReady, setViewportReady] = createSignal(false)
  let stopRestoring = () => {}
  let restoring = false
  /** t3code's LegendListRef calls the position restore makes, over virtua. */
  /**
   * t3code's startTimelinePositionRestore (t3code:apps/web/src/components/chat/useTimelinePositionRestore.ts): scrolls a
   * newly shown thread back to the row the reader left, or to its end, and reports the thread positioned once the saved row
   * settles. Any navigation cancels it where it is.
   */
  createEffect(
    () =>
      viewportReady() && !positioned() && markdownModule() !== undefined && keyRows().length > 0
        ? restoring
          ? null
          : true
        : null,
    (ready) => {
      if (!ready) return
      restoring = true
      const remembered = readTimelinePosition(props.sessionId)
      scroller.scrollTop = remembered ? remembered.scrollOffset : scroller.scrollHeight
      setPositioned(true)
      const stop = startTimelinePositionRestore({
        list: timelineListRef,
        viewport: viewportAttach!,
        listIdentityKey: props.sessionId,
        // Tock's virtual list mounts per chat, so it never opens on another thread's identity.
        listOpenedOn: null,
        rememberedPosition: remembered,
        citationPending: false,
        releaseForFind: untrack(findActive),
        onPositioned: () => {
          restoreDisclosures()
          setPositioned(true)
          wasAtEnd = atEnd()
          follow.setShowScrollToBottom(!following())
          scheduleMinimapRefresh()
        },
      })
      stopRestoring = () => {
        restoring = false
        stop()
      }
    },
  )
  let stopPreserving = () => {}
  onCleanup(() => {
    stopRestoring()
    stopViewport()
    grow.disconnect()
    stopPreserving()
    if (!list || !untrack(positioned)) return
    rememberPosition(following())
    remembered.delete(props.sessionId)
    remembered.set(props.sessionId, { cache: list.cache, count: untrack(keys).length })
    for (const id of remembered.keys()) if (remembered.size > REMEMBERED_CHATS) remembered.delete(id)
  })
  /**
   * t3code's rememberPosition (MessagesTimeline.tsx): the row at the viewport's top and how far into it the reader was, with
   * the disclosures that were open, so coming back restores the same view.
   */
  const rememberPosition = (followingEnd: boolean) => {
    if (!list || !untrack(positioned)) return
    const position = resolveWorkGroupScrollAnchor({
      data: keyRows(),
      scroll: scroller.scrollTop - inset,
      positionAtIndex: (index) => list?.getItemOffset(index),
    })
    if (!position) return
    rememberTimelinePosition(
      props.sessionId,
      {
        ...position,
        atEnd: atEnd(),
        disclosures: {
          runs: untrack(expandedRunIds),
          workGroups: untrack(expandedWorkGroupIds),
          attempts: untrack(expandedAttemptIds),
          workGroupState: workGroupViewState,
        },
      },
      followingEnd,
    )
  }
  /** t3code restores the disclosures that were open when the thread was left. */
  const restoreDisclosures = () => {
    const disclosures = readTimelinePosition(props.sessionId)?.disclosures
    if (!disclosures) return
    setExpandedRunIds(new Set(disclosures.runs))
    setExpandedWorkGroupIds(new Set(disclosures.workGroups))
    workGroupViewState = {
      scrollPositions: new Map(disclosures.workGroupState.scrollPositions),
      expandedEntries: new Set(disclosures.workGroupState.expandedEntries),
    }
  }
  /** t3code's timeline (t3code:apps/web/src/components/chat/MessagesTimeline.tsx): the rows t3code derives from this chat's turn items, with the work groups, turn folds and live rows its logic decides. */
  const [expandedWorkGroupIds, setExpandedWorkGroupIds] = createSignal<ReadonlySet<string>>(new Set())
  const [expandedRunIds, setExpandedRunIds] = createSignal<ReadonlySet<RunId>>(new Set())
  const [expandedAttemptIds, setExpandedAttemptIds] = createSignal<ReadonlySet<RunAttemptId>>(new Set())
  /** t3code's WorkGroupViewState: an expanded group's scroll entry and the opened work entries, alongside the group ids. */
  let workGroupViewState: WorkGroupViewState = { scrollPositions: new Map(), expandedEntries: new Set() }
  createEffect(
    () => props.sessionId,
    () => {
      setExpandedWorkGroupIds(new Set<string>())
      setExpandedRunIds(new Set<RunId>())
      setExpandedAttemptIds(new Set<RunAttemptId>())
      workGroupViewState = { scrollPositions: new Map(), expandedEntries: new Set() }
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
  const optimisticTimes = new Map<string, string>()
  const optimisticMessages = createMemo<readonly ChatMessage[]>(() => {
    const sending = props.state?.pending ?? []
    if (sending.length === 0) return NO_OPTIMISTIC_MESSAGES
    return sending.map((item) => {
      let createdAt = optimisticTimes.get(item.id)
      if (!createdAt) {
        createdAt = new Date().toISOString()
        optimisticTimes.set(item.id, createdAt)
      }
      return {
        id: MessageId.make(item.id),
        role: "user" as const,
        text: item.text,
        runId: null,
        createdAt,
        updatedAt: createdAt,
        streaming: false,
      }
    })
  })
  let entriesProjection: TimelineEntriesProjection | null = null
  const timelineEntries = createMemo(() => {
    const input = timelineInput()
    if (!input) return []
    entriesProjection = deriveTimelineEntriesFromVisibleTurnItemsWithState({ visibleTurnItems: input.visibleTurnItems, attempts: input.attempts, optimisticMessages: optimisticMessages(), attachmentUrlById: input.attachmentUrlById }, entriesProjection)
    return entriesProjection.entries
  })
  /** t3code's useIncrementalTimelineRows and useStableRows: a streamed text update patches its message rows from the previous projection instead of deriving every row again, and unchanged rows keep their identity. */
  let projection: ReturnType<typeof deriveMessagesTimelineRowsWithState> | null = null
  let stable: StableMessagesTimelineRowsState = { byId: new Map(), result: [] }
  const rows = createMemo(() => {
    const input = timelineInput()
    if (!input) return []
    const sending = app.connection === "open" && (props.state?.pending.some((item) => item.status === "sending") ?? false)
    const rowsInput: MessagesTimelineRowsInput = {
      timelineEntries: timelineEntries(),
      latestRun: input.latestRun,
      runningRunId: input.runningRunId,
      isWorking: input.isWorking || sending,
      activeTurnStartedAt: input.activeTurnStartedAt,
      expandedWorkGroupIds: expandedWorkGroupIds(),
      expandedRunIds: expandedRunIds(),
      expandedAttemptIds: expandedAttemptIds(),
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
  const [minimapVisibleEnd, setMinimapVisibleEnd] = createSignal<number | null>(null)
  const [minimapAtEnd, setMinimapAtEnd] = createSignal(true)
  const [minimapSideGutter, setMinimapSideGutter] = createSignal(0)
  let minimapFrame = 0
  /** t3code's refreshMinimap reads the visible range from the list's cached positions, never from a rect per row. */
  const refreshMinimap = () => {
    const items = untrack(minimapItems)
    if (items.length === 0 || props.kept || !list) return
    setMinimapSideGutter(column.getBoundingClientRect().left - scroller.getBoundingClientRect().left)
    const shown = untrack(keys)
    const rowIndex = untrack(rowIndexByKey)
    const startOffset = untrack(listStart)
    const bottom = scroller.scrollTop + scroller.clientHeight
    const range = (top: number) => {
      let start: number | null = null
      let end: number | null = null
      if (!list || shown.length === 0 || top >= bottom) return { start, end }
      const firstIdx = list.findItemIndex(Math.max(0, top - startOffset))
      const lastIdx = list.findItemIndex(Math.max(0, bottom - 1 - startOffset))
      for (let at = firstIdx; at <= lastIdx; at++) {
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
    setMinimapVisibleEnd(visible.end)
    const effectiveHeight = Math.max(scroller.clientHeight, scroller.scrollHeight - anchoredEndSpace.height())
    const ended = effectiveHeight - scroller.scrollTop - scroller.clientHeight <= 24
    setMinimapAtEnd(ended)
    if (ended) syncAtEnd()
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
  /** t3code's minimap selection (MessagesTimeline.tsx:1558-1565): the list scrolls the turn's row to the target offset itself. */
  const selectMinimapItem = (item: { readonly rowIndex: number }) => {
    navigate({ source: "command", releasesFollow: true })
    void timelineListRef.scrollToIndex({ index: item.rowIndex, animated: !matchMedia("(prefers-reduced-motion: reduce)").matches, viewPosition: 0, viewOffset: TIMELINE_MINIMAP_TARGET_OFFSET })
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
    get hasLiveWork() {
      return rows().some((row) => row.kind === "work-live" || row.kind === "thinking")
    },
    get activeTurnStartedAt() {
      return timelineInput()?.activeTurnStartedAt ?? null
    },
    get latestRunId() {
      return timelineInput()?.latestRun?.runId ?? null
    },
    get liveAnswerPreview() {
      // t3code fills this only in zen, where the work log is hidden (MessagesTimeline.tsx:1219-1220).
      return liveAnswerPreviewForVisibility({ isWorking: timelineInput()?.isWorking ?? false, entries: timelineEntries() })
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
    get workGroupViewState() {
      return workGroupViewState
    },
    onToggleWorkGroup: (groupId, rowId) => {
      preserveDisclosure(rowId, expandedWorkGroupIds().has(groupId) ? undefined : { contentKey: `${groupId}:details` })
      setExpandedWorkGroupIds((set) => toggled(set, groupId))
    },
    onToggleTurnFold: (runId) => {
      preserveDisclosure(`turn-fold:${runId}`)
      setExpandedRunIds((set) => toggled(set, runId))
    },
    onToggleAttemptFold: (attemptId) => {
      preserveDisclosure(`attempt-fold:${attemptId}`)
      setExpandedAttemptIds((set) => toggled(set, attemptId as RunAttemptId))
    },
    onToggleWorkEntry: (entryId, collapsed) => {
      const rowId = column.querySelector(`[data-work-entry-id="${CSS.escape(entryId)}"]`)?.closest("[data-timeline-row-id]")?.getAttribute("data-timeline-row-id")
      if (rowId) preserveDisclosure(rowId, collapsed ? undefined : { entryId })
    },
    Markdown: (markdown) => <ChatMarkdown text={markdown.text} inline={markdown.inline} isStreaming={markdown.streaming} streamingId={markdown.streamingId} lineBreaks={markdown.lineBreaks} class={markdown.class} extensions={markdown.extensions} />,
    renderMessage: (row) => <Show when={messageItems().get(row().message.id)}>{(item) => view(item as () => Item, () => row())}</Show>,
    renderAssistantMeta: (row) => (
      <div class="px-1">
        <AssistantMessageMeta sessionId={props.sessionId} target={itemRef(messageItems().get(row().message.id))} text={row().message.text} at={row().message.updatedAt ? Date.parse(row().message.updatedAt) : null} status={statusOf(row())} streaming={row().assistantCopyStreaming} copy={row().showAssistantCopyButton} always class="mt-0.5" />
      </div>
    ),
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
  /** t3code's activeActivityRun: the run whose live row the timeline draws, with its status. */
  const activeActivityRun = () => {
    const input = timelineInput()
    const runId = input?.runningRunId ?? null
    if (input === null || runId === null) return null
    return { runId, status: input.isWorking ? "running" : "queued" }
  }
  /** A running turn that has thought: t3code counts reasoning as tool activity, so it releases the anchor. */
  const runningTurnHasReasoning = () => {
    const runId = timelineInput()?.runningRunId ?? null
    return runId !== null && timelineEntries().some((entry) => entry.kind === "work" && entry.entry.itemType === "reasoning" && entry.entry.runId === runId)
  }
  follow = useTimelineFollow({
    list: () => timelineListRef,
    maintainScrollAtEnd,
    composerTimelineInset: () => composerTimelineInset(),
    readComposerOverlayHeight: () => composerTimelineInset(),
    routeThreadKey: props.sessionId,
    activeThreadKey: () => props.sessionId,
    hydrated: () => props.state !== undefined && props.state.phase !== "loading",
    activeActivityRun: () => activeActivityRun(),
    activeRunningTurnId: () => timelineInput()?.runningRunId ?? null,
    timelineEntries: () => timelineEntries(),
    runningTurnHasReasoning: () => runningTurnHasReasoning(),
    timelineAnchorMessageId,
    setTimelineAnchor,
    anchorIndex,
  })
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
  /** The list's data as the position code reads it (t3code's MessagesTimelineRow[] by id). */
  const keyRows = createMemo(() => keys().map((id) => ({ id })))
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
  /** Count of message rows strictly below the visible viewport for the Muse-style scroll pill ("N messages ↓"). */
  const belowCount = createMemo(() => {
    if (!away() || minimapAtEnd()) return 0
    const all = rows()
    const visibleEnd = minimapVisibleEnd()
    if (visibleEnd === null) return 0
    let count = 0
    for (let i = visibleEnd + 1; i < all.length; i++) {
      if (all[i]?.kind === "message") count += 1
    }
    return count
  })
  createEffect(
    () => props.state?.pending.at(-1)?.id,
    (sent) => {
      if (!sent) return
      // The sent bubble joins the end of the list at once, as t3code's optimistic row does while it follows.
      requestAnimationFrame(() => follow.scrollToEnd())
    },
  )
  /**
   * t3code arms the new turn's anchor at send (useComposerSend.ts:1422-1425), with the message id the row keys on. Tock's
   * send is an optimistic bubble that is not a timeline row until the server hands it into the entries (pending.ts
   * "placed"), so the anchor is armed on that handover, still before the run's first tool activity can release it.
   */
  const anchoredSends = new Set<string>()
  let lastPendingSend: { readonly id: string; readonly text: string } | null = null
  createEffect(
    () => {
      const sent = props.state?.pending.at(-1)
      if (sent) lastPendingSend = { id: sent.id, text: sent.text }
      const target = lastPendingSend
      if (!target || anchoredSends.has(target.id)) return null
      const entry = [...timelineEntries()].reverse().find((entry) => entry.kind === "message" && entry.message.role === "user" && entry.message.text === target.text)
      return entry ? { id: target.id, messageId: MessageId.make(entry.id) } : null
    },
    (armed) => {
      if (!armed) return
      anchoredSends.add(armed.id)
      if (lastPendingSend?.id === armed.id) lastPendingSend = null
      follow.anchorNewTurn(props.sessionId, armed.messageId)
    },
  )
  /** t3code shows an assistant message's meta (actions and time) only on the turn's last answer; narration between bursts has none. */
  type MessageRow = Extract<MessagesTimelineRow, { kind: "message" }>
  const statusOf = (row?: { readonly projectedItem?: { readonly item: { readonly status: string } } }) => row?.projectedItem?.item.status
  const itemRef = (item: Item | undefined) => (item?.kind === "user" || item?.kind === "routine" || item?.kind === "text" ? item.ref : undefined)
  const groupedPrev = (row?: MessageRow) => {
    if (!row) return false
    const all = rows()
    const idx = all.indexOf(row)
    if (idx <= 0) return false
    const prev = all[idx - 1]
    return prev?.kind === "message" && prev.message.role === row.message.role
  }
  const view = (item: () => Item, row?: () => MessageRow | undefined) => (
    <Switch>
      <Match when={item().kind === "text"}>
        <Message
          sessionId={props.sessionId}
          side="agent"
          meta={row?.()?.showAssistantMeta ?? true}
          groupedWithPrev={groupedPrev(row?.())}
          groupedWithNext={row?.()?.groupedWithNext}
          status={statusOf(row?.())}
          streaming={(item() as Extract<Item, { kind: "text" }>).streaming || row?.()?.assistantCopyStreaming}
          copy={row?.()?.showAssistantCopyButton}
          target={(item() as Extract<Item, { kind: "text" }>).ref}
          at={(item() as Extract<Item, { kind: "text" }>).at}
          text={(item() as Extract<Item, { kind: "text" }>).text}
        >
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
          <Bubble
            item={item() as Extract<Item, { kind: "user" | "routine" }>}
            has={(ref) => refs().has(ref)}
            groupedWithPrev={groupedPrev(row?.())}
            groupedWithNext={row?.()?.groupedWithNext}
            enter={item().kind === "user" && (item() as Extract<Item, { kind: "user" }>).ref === undefined}
          />
        </Message>
      </Match>
      <Match when={item().kind === "ask" && (item() as Extract<Item, { kind: "ask" }>)}>
        {(ask) => <AskCard sessionId={props.sessionId} ask={ask().ask} answer={ask().answer} pending={ask().pending} />}
      </Match>
      <Match when={item().kind === "card" && (item() as Extract<Item, { kind: "card" }>)}>
        {(card) => (
          // Visuals and plan cards stay full-width outside bubbles, while keeping message actions.
          <Message sessionId={props.sessionId} side="agent" bubble={false} target={card().ref} at={card().at} text={"title" in card().card ? String((card().card as { title: string }).title) : ""}>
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
  /** Instant teleport + buttery 180ms final glide so jumping from 40+ messages up has zero blank frames. */
  let fastScrollFrame = 0
  onCleanup(() => cancelAnimationFrame(fastScrollFrame))
  const fastScrollToBottom = () => {
    cancelAnimationFrame(fastScrollFrame)
    if (!scroller) return follow.scrollToEnd(true)
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
    const targetOf = () => Math.max(0, scroller.scrollHeight - anchoredEndSpace.height() - scroller.clientHeight)
    const target = targetOf()
    if (reduced) {
      scroller.scrollTop = target
      follow.scrollToEnd(false)
      syncAtEnd()
      refreshMinimap()
      return
    }
    const dist = target - scroller.scrollTop
    const glideSpan = Math.min(260, Math.round(scroller.clientHeight * 0.35))
    if (dist > scroller.clientHeight * 1.6) {
      scroller.scrollTop = Math.max(0, target - glideSpan)
    }
    const startTop = scroller.scrollTop
    const startedAt = performance.now()
    const duration = 180
    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / duration)
      const eased = 1 - (1 - t) ** 3
      const endTop = targetOf()
      scroller.scrollTop = startTop + (endTop - startTop) * eased
      if (t < 1) {
        fastScrollFrame = requestAnimationFrame(step)
      } else {
        fastScrollFrame = 0
        scroller.scrollTop = targetOf()
        follow.scrollToEnd(false)
        syncAtEnd()
        syncScrolledUp()
        refreshMinimap()
      }
    }
    fastScrollFrame = requestAnimationFrame(step)
  }

  return (
    <>
    {/* t3code's timeline scrolls in its ScrollArea. The scroller keeps its place when content above it changes (overflow-anchor), and a kept chat stays laid out but unpainted. */}
    <div class="absolute inset-0 isolate data-kept:pointer-events-none data-kept:invisible" data-kept={props.kept ? "" : undefined}>
    <ScrollArea
      verticalScrollbarClass="mt-13"
      viewportRef={(el) => (scroller = el)}
      viewportClass="[overflow-anchor:none] data-kept:invisible data-kept:pointer-events-none"
      viewportProps={{
        "data-timeline-viewport": "",
        "data-kept": props.kept ? "" : undefined,
        "data-away": away() ? "" : undefined,
        "data-ready": positioned() ? "" : undefined,
        inert: props.kept,
        "aria-hidden": props.kept ? "true" : undefined,
        onContextMenu: openLinkMenu,
        onScroll,
      }}
    >
        <div ref={column} data-timeline-column="" data-positioned={positioned() ? "" : undefined} class="mx-auto flex min-h-full w-[calc(100%-40px)] max-w-(--chat-content-max-width) flex-col gap-3 pt-[84px] pb-[max(112px,calc(var(--composer-reserve,112px)+var(--followup-reserve,0px)+16px))] in-data-narrow:px-3">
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
                    bufferSize={600}
                    cache={remembered.get(props.sessionId)?.count === keys().length ? remembered.get(props.sessionId)?.cache : undefined}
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
          <div ref={anchorSpace} aria-hidden="true" class="shrink-0" />
        </div>
    </ScrollArea>
    </div>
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
    <ScrollPill ref={(el) => (jump = el)} shown={!props.kept && scrolledUp() && !findActive()} count={belowCount()} onClick={fastScrollToBottom} />
    <ReplyActions sessionId={props.sessionId} scroller={() => scroller} text={(ref) => refs().get(ref)} />
    <Show when={!props.kept}>
      <LinkMenu />
    </Show>
    </>
  )
}
