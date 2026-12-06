import { Dynamic } from "@solidjs/web"
import { createFold } from "./fold"
import { createEffect, createMemo, createSignal, For, Match, onCleanup, onSettled, Show, Switch, snapshot, untrack, type Component } from "solid-js"
import type { VirtualizerHandle, VirtualizerProps } from "virtua/solid"
import { buildItems, type Item } from "./items"
import { ChatMarkdown, MESSAGE_HEADING_LEVEL, shouldPreserveAssistantLineBreaks } from "~/components/ChatMarkdown"
import { loadMarkdownWords, markdownModule } from "~/components/chat/markdownRenderer"
import type { MarkdownExtensions } from "@tock/client/timeline/markdown/wordsHast"
import { tockTimelineInput, type TockTimelineCard, type TockTimelineInput } from "@tock/client/tock/turnItems"
import { deriveTimelineEntriesFromVisibleTurnItemsWithState, type TimelineEntriesProjection } from "@tock/client/timeline/session-logic"
import type { ChatMessage } from "@tock/client/timeline/types"
import { computeStableMessagesTimelineRows, deriveMessagesTimelineRowsWithState, isTimelineMinimapTurnVisible, sameRowsInput, type MessagesTimelineRowsInput, liveAnswerPreviewForVisibility, resolveTimelineMinimapCurrentIndex, resolveTimelineMinimapHasPersistentGutter, resolveTimelineMinimapHitStrip, TIMELINE_MINIMAP_TARGET_OFFSET, type MessagesTimelineRow, type StableMessagesTimelineRowsState } from "@tock/client/timeline/MessagesTimeline.logic"
import { CHAT_TIMELINE_ANCHOR_OFFSET, resolveDisclosureRevealScrollDelta } from "@tock/client/timeline/timelineScrollAnchoring"
import { createChatScroller } from "./chatScroller"
import { MessageId, type RunAttemptId, type RunId } from "@tock/client/contracts/index"
import { TimelineRowContent, TimelineRowCtx, type TimelineRowContextValue, type WorkGroupViewState } from "~/components/chat/timeline"
import { setPendingApproval, setPendingQuestion } from "./cards/pending"
import { composerReserve, followupReserve } from "./reserve"
import { SurfaceBlock } from "../surface/SurfaceBlock"
import { clearTimelineScrolling, isTimelineScrolling, markTimelineScrolling } from "../surface/viz-cache"
import { DraftCard } from "./cards/draft-card"
import { HtmlRenderFrame } from "./cards/html-render-frame"
import { ProposedPlanCard } from "./cards/plan-card"
import { RoutineCard } from "./cards/routine-card"
import { SkillInstallCard } from "./cards/skill-install-card"
import { AssistantMessageMeta, Message } from "./message"
import { Stamp, UpdateRow, UserBubble } from "~/components/chat/message"
import { splitOpenUISegments } from "~/components/chat/splitOpenUISegments"
import { OpenUIBlock } from "~/openui/OpenUIBlock"
import { ScrollPill } from "~/components/chat/scroll-pill"
import { ScrollArea } from "~/components/ui/scroll-area"
import { isImage, isVideo, splitFiles } from "./attachments"
import { isSentMedia, MediaBlock, UserFileCard, UserFileRow, type SentFile } from "./files"
import { fileParts, parseMentions } from "@tock/protocol"
import { openLinkMenu } from "./link"
import { authorOf, parseQuote } from "./quote"
import { ReplyActions } from "./reply"
import { app, isWorking, send, type ThreadState } from "../state/app"
import { preserveReadingPosition } from "@tock/client/lib/preserveReadingPosition"
import { cn } from "~/lib/utils"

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

/**
 * A sent message's attachments, laid out as t3code's UserTimelineRow does
 * (t3code:apps/web/src/components/chat/TimelineUserMessageRow.tsx:521-660 @66526def). Tock's files ride in the text: the
 * tail tock-file links are the attachments, and an inline @file chip references one (t3code's context records).
 */
function attachmentLayout(text: string, tail: readonly SentFile[]) {
  const chips = parseMentions(text).flatMap((mention) => (mention.kind === "file" ? [{ ...fileParts(mention.value), start: mention.start, end: mention.end }] : []))
  const images = tail.filter((file) => isImage(file.name))
  const videos = tail.filter((file) => !isImage(file.name) && isVideo(file.name))
  const chippedOther = chips.filter((chip) => !isSentMedia(chip))
  const otherFiles = [...tail.filter((file) => !isSentMedia(file)), ...chippedOther.filter((chip) => !tail.some((file) => file.id === chip.id))].map((file) => ({ id: file.id, name: file.name }))
  const unchippedFiles = tail.filter((file) => !isSentMedia(file) && !chips.some((chip) => chip.id === file.id))
  const media = images.length + videos.length
  // Images or videos sent without words show as media, not as a bubble around them.
  const mediaOnly = text.trim() === "" && unchippedFiles.length === 0 && media > 0
  // Media sent with words sits above the bubble as its own shape, like a chat app.
  const mediaAboveText = !mediaOnly && media > 0
  // Files sent without words show as cards, not as a bubble around a name chip.
  const withoutFileChips = chippedOther.reduceRight((rest, chip) => rest.slice(0, chip.start) + rest.slice(chip.end), text)
  const fileCardsOnly = otherFiles.length > 0 && media === 0 && withoutFileChips.trim() === ""
  return { images, videos, otherFiles, unchippedFiles, mediaOnly, mediaAboveText, fileCardsOnly }
}

function Bubble(props: {
  item: Extract<Item, { kind: "user" | "routine" }>
  groupedWithPrev?: boolean
  groupedWithNext?: boolean
}) {
  const mine = () => props.item.kind === "user"
  const parts = createMemo(() => splitFiles(props.item.text))
  const layout = createMemo(() => attachmentLayout(parts().text, parts().files))
  const quoted = createMemo(() => parseQuote(parts().text))
  const fold = createFold(() => (props.item.kind === "user" ? props.item.ref : undefined) ?? props.item.key)
  const ref = () => (props.item.kind === "user" ? props.item.ref : undefined)
  return (
    <>
      <Show when={layout().mediaOnly || layout().mediaAboveText}>
        <div class="flex min-w-0 max-w-full flex-col data-[side=me]:mt-3.5 data-[side=me]:items-end data-[side=agent]:mt-1.5" data-ref={ref()} data-kind="media" data-side={mine() ? "me" : "agent"}>
          <MediaBlock images={layout().images} videos={layout().videos} groupedWithPrev={props.groupedWithPrev} tightBottom={layout().mediaAboveText || props.groupedWithNext} />
        </div>
      </Show>
      <Show when={layout().fileCardsOnly}>
        <div class="flex min-w-0 max-w-full flex-col gap-1 data-[side=me]:mt-3.5 data-[side=me]:items-end" data-ref={ref()} data-kind="files" data-side={mine() ? "me" : "agent"}>
          <For each={layout().otherFiles}>{(file) => <UserFileCard file={file} list={layout().otherFiles} />}</For>
        </div>
      </Show>
      <Show when={!layout().mediaOnly && !layout().fileCardsOnly}>
        <UserBubble
          groupedWithPrev={props.groupedWithPrev || layout().mediaAboveText}
          groupedWithNext={props.groupedWithNext}
          ref={(el: HTMLDivElement) => fold.attach(el)}
          data-side={mine() ? "me" : "agent"}
          data-ref={ref()}
        >
          <Show when={layout().unchippedFiles.length > 0}>
            <div class="mb-2 flex flex-col gap-1">
              <For each={layout().unchippedFiles}>{(file) => <UserFileRow file={file} list={layout().unchippedFiles} />}</For>
            </div>
          </Show>
          <Show when={quoted() ? "> " + authorOf(quoted()!.ref) + ": " + quoted()!.excerpt + "\n\n" + quoted()!.body.trim() : parts().text}>
            {(body) => <ChatMarkdown text={body()} class="text-primary user-message-markdown" lineBreaks parseRawHtml={false} extensions={USER_MESSAGE_MARKDOWN} headingLevelOffset={MESSAGE_HEADING_LEVEL} side={mine() ? "me" : "agent"} />}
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
  /** Single-writer scroll controller (replaces 4 competing adapters). */
  const chatScroll = createChatScroller(() => props.sessionId)
  const following = chatScroll.following
  const away = chatScroll.scrolledUp
  const [positioned, setPositioned] = createSignal(false)
  const [viewportReady, setViewportReady] = createSignal(false)

  const onComposerPageScroll = (event: Event) => {
    if (props.kept || !scroller) return
    const detail = (event as CustomEvent<{ readonly phase: "down" | "up" | "release"; readonly key?: string }>).detail
    if (!detail || detail.phase !== "down") return
    const delta = Math.round(scroller.clientHeight * 0.85)
    if (detail.key === "PageUp") {
      chatScroll.releaseFollow()
      scroller.scrollBy({ top: -delta, behavior: "instant" })
    } else if (detail.key === "PageDown") {
      scroller.scrollBy({ top: delta, behavior: "instant" })
    }
  }
  addEventListener("tock:composer-page-scroll", onComposerPageScroll)
  onCleanup(() => removeEventListener("tock:composer-page-scroll", onComposerPageScroll))

  const onScroll = () => {
    // A kept (hidden) chat's scroll events are layout reads for nothing; its place is restored as it was.
    if (props.kept) return
    chatScroll.onScroll()
    scheduleMinimapRefresh()
  }

  let cachedSideGutter = 0
  const grow = new ResizeObserver(() => {
    const top = parseFloat(getComputedStyle(column).paddingTop) || 0
    if (top !== inset) {
      inset = top
      setListStart(top)
    }
    if (column && scroller) {
      cachedSideGutter = column.getBoundingClientRect().left - scroller.getBoundingClientRect().left
      setMinimapSideGutter(cachedSideGutter)
    }
    scheduleMinimapRefresh()
    if (!untrack(positioned)) return
    chatScroll.onContentResize()
  })

  /**
   * virtua measures rows in its own ResizeObserver and grows the list in the microtask after it, too late for the column's
   * observer in the same frame (an observer only re-delivers deeper elements), so a streamed line would paint one frame
   * below the fold before the pin caught up. Pinning after that microtask keeps the end in place in the frame it grows.
   */
  const onRowsResize = () => {
    scheduleMinimapRefresh()
    // After virtua's own jump fix (_fixScrollJump keeps a re-measured row's start, not the reader's line), in the same frame.
    queueMicrotask(() => {
      stopPreserving.settle?.()
      if (untrack(positioned)) chatScroll.onContentResize()
    })
  }

  const hold = () => {
    if (!isWorking(untrack(() => props.state))) chatScroll.releaseFollow()
  }

  // t3code's preserveDisclosurePosition (MessagesTimeline.tsx:560-582): an anchor ends end-follow until the reader
  // scrolls, so a streaming turn keeps the live end; otherwise the toggled row stays still (anchorVisibleContent) and
  // content that opened under the composer is revealed after it measures (revealExpandedDisclosure, :521-549).
  const preserveDisclosure = (anchorKey: string, reveal?: { readonly entryId?: string; readonly contentKey?: string }) => {
    if (isWorking(untrack(() => props.state)) && following()) return
    const anchorRow = column.querySelector<HTMLElement>('[data-timeline-row-id="' + CSS.escape(anchorKey) + '"]')
    if (anchorRow) chatScroll.anchor(anchorRow)
    else chatScroll.releaseFollow()
    if (!reveal) return
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const row = column.querySelector<HTMLElement>(`[data-timeline-row-id="${CSS.escape(anchorKey)}"]`)
        if (!row) return
        const entry = reveal.entryId ? row.querySelector<HTMLElement>(`[data-work-entry-id="${CSS.escape(reveal.entryId)}"]`) : null
        const content = reveal.contentKey ? column.querySelector<HTMLElement>(`[data-timeline-row-id="${CSS.escape(reveal.contentKey)}"]`) : null
        const bounds = (entry ?? row).getBoundingClientRect()
        const viewportRect = scroller.getBoundingClientRect()
        const delta = resolveDisclosureRevealScrollDelta({
          rowTop: bounds.top,
          rowBottom: content?.getBoundingClientRect().bottom ?? bounds.bottom,
          viewportTop: viewportRect.top,
          viewportBottom: viewportRect.bottom,
          composerOverlayHeight: parseFloat(getComputedStyle(column).paddingBottom) || 0,
          anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET,
        })
        chatScroll.reveal(delta)
      }),
    )
  }

  let detachScroll = () => {}
  let stopPreserving: (() => void) & { settle?: () => void } = () => {}
  onSettled(() => {
    detachScroll = chatScroll.attach(scroller)
    setViewportReady(true)
    inset = parseFloat(getComputedStyle(column).paddingTop) || 0
    setListStart(inset)
    stopPreserving = preserveReadingPosition(scroller, () => !following() && !untrack(findActive))
    scroller.addEventListener("tock:hold", hold)
    grow.observe(column, { box: "border-box" })
  })

  createEffect(
    () => viewportReady() && !positioned() && markdownModule() !== undefined && keys().length > 0,
    (ready) => {
      if (!ready) return
      chatScroll.restore()
      setPositioned(true)
      requestAnimationFrame(() => {
        if (following()) chatScroll.pinToEnd()
        scheduleMinimapRefresh()
      })
    },
  )

  onCleanup(() => {
    detachScroll()
    grow.disconnect()
    stopPreserving()
    scroller?.removeEventListener("tock:hold", hold)
    if (!list || !untrack(positioned)) return
    chatScroll.save()
    remembered.delete(props.sessionId)
    remembered.set(props.sessionId, { cache: list.cache, count: untrack(keys).length })
    for (const id of remembered.keys()) if (remembered.size > REMEMBERED_CHATS) remembered.delete(id)
  })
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
    if (cachedSideGutter === 0 && column && scroller) {
      cachedSideGutter = column.getBoundingClientRect().left - scroller.getBoundingClientRect().left
      setMinimapSideGutter(cachedSideGutter)
    }
    const shown = untrack(keys)
    const rowIndex = untrack(rowIndexByKey)
    const bottom = scroller.scrollTop + scroller.clientHeight
    const range = (top: number) => {
      let start: number | null = null
      let end: number | null = null
      if (!list || shown.length === 0 || top >= bottom) return { start, end }
      const firstIdx = list.findItemIndex(Math.max(0, top))
      const lastIdx = list.findItemIndex(Math.max(0, bottom - 1))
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
    setMinimapAtEnd(chatScroll.distFromBottom() <= 24)
  }
  const scheduleMinimapRefresh = () => {
    if (minimapFrame) return
    minimapFrame = requestAnimationFrame(() => {
      minimapFrame = 0
      refreshMinimap()
    })
  }
  onCleanup(() => cancelAnimationFrame(minimapFrame))
  createEffect(() => [minimapItems(), positioned(), props.kept, markdownModule()] as const, () => scheduleMinimapRefresh())
  /** Minimap selection: resolve the row's actual index in virtua's merged keys list. */
  const selectMinimapItem = (item: { readonly rowIndex: number }) => {
    chatScroll.releaseFollow()
    const row = untrack(rows)[item.rowIndex]
    const keyIndex = row ? untrack(keys).indexOf("row:" + row.id) : -1
    const targetIndex = keyIndex >= 0 ? keyIndex : item.rowIndex
    list?.scrollToIndex(targetIndex, { align: "start", offset: -TIMELINE_MINIMAP_TARGET_OFFSET })
    scheduleMinimapRefresh()
  }
  const pendingApprovals = createMemo(() => new Map((timelineInput()?.pendingApprovals ?? []).map((approval) => [approval.requestId as string, approval])))
  // The docks read what waits once the transcript has laid out, so they land in the frame the chat does.
  createEffect(
    () => (props.kept || !positioned() ? undefined : ([timelineInput()?.pendingQuestions[0], timelineInput()?.pendingApprovals[0]] as const)),
    (waiting) => {
      if (!waiting) return
      setPendingQuestion(props.sessionId, waiting[0])
      setPendingApproval(props.sessionId, waiting[1])
    },
  )
  const rowCtx: TimelineRowContextValue = {
    sessionId: props.sessionId,
    workspaceRoot: undefined,
    get isWorking() {
      return timelineInput()?.isWorking ?? false
    },
    get hasLiveWork() {
      return rows().some((row) => row.kind === "work-live" || row.kind === "thinking")
    },
    get hasLiveStep() {
      return rows().some((row) => row.kind === "work-live" && row.active)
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
    Markdown: (markdown) => (
      <ChatMarkdown
        text={markdown.text}
        inline={markdown.inline}
        isStreaming={markdown.streaming}
        streamingId={markdown.streamingId}
        lineBreaks={markdown.lineBreaks}
        class={markdown.class}
        extensions={markdown.extensions}
        onSend={(text) => void send(props.sessionId, text)}
      />
    ),
    renderMessage: (row) => {
      const resolved = () => {
        const current = row()
        const existing = messageItems().get(current.message.id)
        if (existing) return existing
        if (current.message.role === "user") {
          return { kind: "user", key: "opt:" + current.message.id, text: current.message.text, images: [], at: null } as Item
        }
        return undefined
      }
      return <Show when={resolved()}>{(item) => view(item as () => Item, () => row())}</Show>
    },
    renderAssistantMeta: (row) => (
      <div class="min-w-0 max-w-full px-1">
        <AssistantMessageMeta sessionId={props.sessionId} target={itemRef(messageItems().get(row().message.id))} text={row().message.text} at={row().message.updatedAt ? Date.parse(row().message.updatedAt) : null} status={statusOf(row())} streaming={row().assistantCopyStreaming} copy={row().showAssistantCopyButton} always class="mt-0.5" />
      </div>
    ),
    renderProposedPlan: (row) => {
      const md = () => row().proposedPlan.planMarkdown
      const title = () => {
        const firstHeading = /^#\s+(.+)$/m.exec(md())?.[1]?.trim()
        return firstHeading || "Proposed plan"
      }
      return (
        <div class="min-w-0 px-1 py-0.5">
          <ProposedPlanCard
            title={title()}
            markdown={md()}
            onImplement={() => void send(props.sessionId, "Go ahead and implement the plan.")}
          />
        </div>
      )
    },
    renderHtmlRender: (row) => {
      const ref = () => row().htmlRender
      const parsed = () => {
        if (ref().attachmentId.startsWith("streaming:")) {
          return { id: ref().attachmentId, version: 0, streaming: true }
        }
        const match = /^(.+):v(\d+)$/.exec(ref().attachmentId)
        return match
          ? { id: match[1]!, version: Number(match[2]), streaming: false }
          : { id: ref().attachmentId, version: 1, streaming: false }
      }
      return (
        <div class="min-w-0 px-1">
          <HtmlRenderFrame
            id={parsed().id}
            title={ref().title}
            version={parsed().version}
            initialHeight={ref().height}
            streaming={parsed().streaming}
          />
        </div>
      )
    },
    renderSentMessage: (row) => {
      const card = (): TockTimelineCard | undefined => timelineInput()?.cardsById.get(row().id)
      const asCard = <T extends TockTimelineCard["type"]>(type: T) => {
        const c = card()
        return c?.type === type ? (c as Extract<TockTimelineCard, { type: T }>) : undefined
      }
      return (
        <Show when={card()}>
          <div class="min-w-0 px-1 py-0.5">
            <Switch>
              <Match when={asCard("surface")}>
                {(c) => (
                  <SurfaceBlock
                    sessionId={props.sessionId}
                    surface={c().surface}
                    onSend={(text) => void send(props.sessionId, text)}
                  />
                )}
              </Match>
              <Match when={asCard("routine")}>
                {(c) => (
                  <RoutineCard
                    name={c().name}
                    scheduleType={c().scheduleType}
                    schedule={c().schedule}
                    prompt={c().prompt}
                    enabled={c().enabled}
                  />
                )}
              </Match>
              <Match when={asCard("skill")}>
                {(c) => (
                  <SkillInstallCard
                    name={c().name}
                    description={c().description}
                    channels={c().channels}
                  />
                )}
              </Match>
              <Match when={asCard("draft")}>
                {(c) => (
                  <DraftCard
                    to={c().to}
                    subject={c().subject}
                    body={c().body}
                    channel={c().channel}
                    onSend={(instruction) => void send(props.sessionId, instruction)}
                  />
                )}
              </Match>
            </Switch>
          </div>
        </Show>
      )
    },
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
  /**
   * Rows the list keeps mounted off screen (t3code's alwaysRender): a native selection's rows, and every row while find
   * in chat walks the transcript's text.
   */
  const [selectedKeys, setSelectedKeys] = createSignal<readonly string[]>([])
  const [findActive, setFindActive] = createSignal(false)
  const keepMounted = createMemo(() => {
    const shown = keys()
    if (findActive()) return shown.map((_, index) => index)
    const pinned = selectedKeys().map((key) => shown.indexOf(key)).filter((index) => index >= 0)
    if (pinned.length === 0) return undefined
    const first = Math.min(...pinned)
    return Array.from({ length: Math.max(...pinned) - first + 1 }, (_, index) => first + index)
  })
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
  const onFind = (event: Event) => {
    if (!props.kept) setFindActive(event.type === "tock:transcript-all")
  }
  addEventListener("tock:transcript-all", onFind)
  addEventListener("tock:transcript-windowed", onFind)
  onCleanup(() => {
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
      requestAnimationFrame(() => chatScroll.pinToEnd())
    },
  )
  /**
   * Keep newly sent bubbles anchored cleanly at the bottom (iMessage/Muse bubble flow)
   * without injecting a full-viewport empty spacer or yanking the chat upward mid-send.
   */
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
        {(() => {
          const textItem = () => item() as Extract<Item, { kind: "text" }>
          const segments = createMemo(() => {
            const raw = textItem().text
            const split = splitOpenUISegments(raw, Boolean(textItem().streaming))
            return split.length > 0 ? split : ([{ kind: "prose", text: raw }] as const)
          })
          const hasOpenUI = createMemo(() => segments().some((seg) => seg.kind === "openui"))
          const isStreaming = () => Boolean(textItem().streaming || row?.()?.assistantCopyStreaming)
          return (
            <Message
              sessionId={props.sessionId}
              side="agent"
              bubble={!hasOpenUI()}
              meta={row?.()?.showAssistantMeta ?? true}
              groupedWithPrev={groupedPrev(row?.())}
              groupedWithNext={row?.()?.groupedWithNext}
              status={statusOf(row?.())}
              streaming={isStreaming()}
              copy={row?.()?.showAssistantCopyButton}
              target={textItem().ref}
              at={textItem().at}
              text={textItem().text}
            >
              <div
                data-ref={hasOpenUI() ? textItem().ref : undefined}
                class={cn("flex min-w-0 max-w-full flex-col", hasOpenUI() && "gap-2.5")}
              >
                <For each={segments()} keyed={false}>
                  {(seg, idx) => (
                    <Show
                      when={seg().kind === "openui"}
                      fallback={(() => {
                        const proseText = () =>
                          seg().kind === "prose" ? (seg() as { readonly kind: "prose"; readonly text: string }).text : ""
                        return (
                          <div
                            class={
                              hasOpenUI()
                                ? "flex w-fit min-w-0 max-w-[max(calc(100%-clamp(7.5rem,37.5%-2.25rem,15rem)),12rem)] flex-col items-start in-data-narrow:max-w-full"
                                : "contents"
                            }
                          >
                            <div
                              dir={hasOpenUI() ? "auto" : undefined}
                              data-agent-message-bubble={hasOpenUI() ? "" : undefined}
                              class={hasOpenUI() ? "tk-bubble-agent min-w-0 max-w-full" : "contents"}
                            >
                              <ChatMarkdown
                                text={proseText()}
                                isStreaming={Boolean(textItem().streaming) && idx === segments().length - 1}
                                streamingId={idx === 0 ? textItem().key : `${textItem().key}:seg:${idx}`}
                                lineBreaks={shouldPreserveAssistantLineBreaks(proseText())}
                                headingLevelOffset={MESSAGE_HEADING_LEVEL}
                                renderInsights
                                address={!hasOpenUI() ? textItem().ref : undefined}
                                onSend={(text) => void send(props.sessionId, text)}
                              />
                            </div>
                          </div>
                        )
                      })()}
                    >
                      <OpenUIBlock
                        code={seg().kind === "openui" ? (seg() as { readonly kind: "openui"; readonly code: string }).code : ""}
                        streaming={seg().kind === "openui" ? (seg() as { readonly kind: "openui"; readonly open: boolean }).open : false}
                        sessionId={props.sessionId}
                        onSend={(text) => void send(props.sessionId, text)}
                      />
                    </Show>
                  )}
                </For>
              </div>
            </Message>
          )
        })()}
      </Match>
      <Match when={item().kind === "user" || item().kind === "routine"}>
        <Message sessionId={props.sessionId} side={item().kind === "user" ? "me" : "agent"} target={(item() as { ref?: string }).ref} at={(item() as Extract<Item, { kind: "user" | "routine" }>).at} text={(item() as Extract<Item, { kind: "user" | "routine" }>).text}>
          <Bubble
            item={item() as Extract<Item, { kind: "user" | "routine" }>}
            groupedWithPrev={groupedPrev(row?.())}
            groupedWithNext={row?.()?.groupedWithNext}
          />
        </Message>
      </Match>
      <Match when={item().kind === "caption"}>
        <UpdateRow side={(item() as Extract<Item, { kind: "caption" }>).side}>{(item() as Extract<Item, { kind: "caption" }>).text}</UpdateRow>
      </Match>
      <Match when={item().kind === "divider"}>
        <Stamp tone={(item() as Extract<Item, { kind: "divider" }>).tone}>{(item() as Extract<Item, { kind: "divider" }>).text}</Stamp>
      </Match>
    </Switch>
  )
  const fastScrollToBottom = () => chatScroll.fastScrollToBottom(() => scheduleMinimapRefresh())

  return (
    <>
    {/* t3code's timeline scrolls in its ScrollArea. The scroller keeps its place when content above it changes (overflow-anchor). A kept chat is skipped by layout altogether (content-visibility), so switching chats never lays out the ones behind it. */}
    <div class="absolute inset-0 isolate data-kept:pointer-events-none data-kept:invisible data-kept:[content-visibility:hidden]" data-kept={props.kept ? "" : undefined} inert={props.kept}>
    <ScrollArea
      verticalScrollbarClass="mt-13"
      viewportRef={(el) => (scroller = el)}
      viewportClass="[overflow-anchor:none] overflow-x-hidden overflow-y-auto data-kept:invisible data-kept:pointer-events-none"
      viewportProps={{
        "data-timeline-viewport": "",
        "data-kept": props.kept ? "" : undefined,
        "data-away": away() ? "" : undefined,
        "data-following": following() && !props.kept ? "" : undefined,
        "data-scrolling": isTimelineScrolling() && !props.kept ? "true" : undefined,
        "data-ready": positioned() ? "" : undefined,
        inert: props.kept,
        "aria-hidden": props.kept ? "true" : undefined,
        onContextMenu: openLinkMenu,
        onWheel: () => {
          if (!props.kept) markTimelineScrolling()
        },
        onTouchMove: () => {
          if (!props.kept) markTimelineScrolling()
        },
        onScrollEnd: clearTimelineScrolling,
        onScroll,
      }}
    >
        <div ref={column} data-timeline-column="" data-positioned={positioned() ? "" : undefined} style={{ "--composer-reserve": composerReserve(), "--followup-reserve": followupReserve() }} class={cn("mx-auto flex min-h-full w-[calc(100%-40px)] min-w-0 max-w-(--chat-content-max-width) flex-col overflow-x-clip pt-[84px] pb-[max(112px,calc(var(--composer-reserve)+var(--followup-reserve)+16px))] in-data-narrow:px-3", keys().length > 0 && !positioned() && "opacity-0")}>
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
                    bufferSize={1200}
                    cache={remembered.get(props.sessionId)?.count === keys().length ? remembered.get(props.sessionId)?.cache : undefined}
                    onResize={onRowsResize}
                  >
                    {(key: string) => {
                      const entry = createMemo(() => byKey().get(key), { equals: (a: Shown | undefined, b: Shown | undefined) => a === b || (a !== undefined && b !== undefined && ("row" in a ? "row" in b && a.row === b.row : "item" in b && a.item === b.item)) })
                      return (
                        <div class={cn("flex min-w-0 max-w-full flex-col", entry() !== undefined && "item" in entry()! && "pb-2")} data-transcript-key={key}>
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
        </div>
    </ScrollArea>
    </div>
    {/* The edge fades are a painted overlay, not a mask on the scroller: a mask made every scrolled frame repaint and re-layerize the whole chat. The tail above the composer shows only while there is more chat below. */}
    <div class={cn("pointer-events-none absolute inset-0 [contain:strict]", props.kept && "hidden")} aria-hidden="true">
      <div class="absolute inset-x-0 top-0 h-[120px] bg-[linear-gradient(to_bottom,var(--cds-page-bg)_52px,transparent)]" />
      <div style={{ "--composer-reserve": composerReserve() }} class="absolute inset-x-0 bottom-0 h-(--composer-reserve) bg-page" />
      <div style={{ "--composer-reserve": composerReserve() }} class={cn("absolute inset-x-0 bottom-(--composer-reserve) h-7 bg-[linear-gradient(to_top,var(--cds-page-bg),transparent)] transition-opacity duration-snap ease-out", away() ? "opacity-100" : "opacity-0")} />
    </div>
    <Show when={positioned() && markdownModule()}>
      {(words) => (
        // Mounted once per kept chat and hidden with it, so a switch builds no minimap or tooltips.
        <div class="contents" hidden={props.kept}>
        <Dynamic
          component={words().TimelineMinimap}
          items={minimapItems()}
          hasPersistentGutter={resolveTimelineMinimapHasPersistentGutter(minimapSideGutter())}
          hitStrip={resolveTimelineMinimapHitStrip(minimapSideGutter())}
          currentIndex={minimapCurrentIndex()}
          atEnd={minimapAtEnd()}
          stripMap={minimapStrips}
          onStripsReady={scheduleMinimapRefresh}
          preview={(item) => words().resolveTimelineMinimapPreview(item)}
          onWheel={(event) => words().forwardWheelToTimeline(event, scroller)}
          onSelect={selectMinimapItem}
        />
        </div>
      )}
    </Show>
    <ScrollPill ref={(el) => (jump = el)} shown={!props.kept && away() && !findActive() && !chatScroll.gliding()} count={belowCount()} onClick={fastScrollToBottom} />
    <ReplyActions sessionId={props.sessionId} scroller={() => scroller} text={(ref) => refs().get(ref)} />
    </>
  )
}
