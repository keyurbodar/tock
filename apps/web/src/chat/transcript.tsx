import { createFold } from "./fold"
import { splitPageData } from "~/state/page-data"
import { PageDataBubbleChip } from "./page-data-chip"
import { createEffect, createMemo, createSignal, For, Match, onCleanup, onSettled, Show, Switch, snapshot, untrack, type MemoOptions } from "solid-js"
import { Virtualizer, type VirtualizerHandle } from "virtua/solid"
import { buildItems, type Item } from "./items"
import { ChatMarkdown, MESSAGE_HEADING_LEVEL, shouldPreserveAssistantLineBreaks } from "~/components/ChatMarkdown"
import { loadMarkdownWords } from "~/components/chat/markdownRenderer"
import type { MarkdownExtensions } from "@tock/client/timeline/markdown/wordsHast"
import { tockTimelineInput, type TockTimelineCard, type TockTimelineInput } from "@tock/client/tock/turnItems"
import { deriveTimelineEntriesFromVisibleTurnItemsWithState, type TimelineEntriesProjection } from "@tock/client/timeline/session-logic"
import type { ChatMessage } from "@tock/client/timeline/types"
import { computeStableMessagesTimelineRows, deriveMessagesTimelineRowsWithState, sameRowsInput, type MessagesTimelineRowsInput, liveAnswerPreviewForVisibility, type MessagesTimelineRow, type StableMessagesTimelineRowsState } from "@tock/client/timeline/MessagesTimeline.logic"
import { CHAT_TIMELINE_ANCHOR_OFFSET, resolveDisclosureRevealScrollDelta } from "@tock/client/timeline/timelineScrollAnchoring"
import { createChatScroller } from "./chatScroller"
import { MessageId, type RunAttemptId, type RunId } from "@tock/client/contracts/index"
import { TimelineRowContent, TimelineRowCtx, type TimelineRowContextValue, type WorkGroupViewState } from "~/components/chat/timeline"
import { setPendingApproval, setPendingQuestion } from "./cards/pending"
import { composerReserve, followupReserve } from "./reserve"
import { SurfaceBlock } from "../surface/SurfaceBlock"
import { clearTimelineScrolling, markTimelineScrolling } from "../surface/viz-cache"
import { DraftCard } from "./cards/draft-card"
import { HtmlRenderFrame } from "./cards/html-render-frame"
import { ProposedPlanCard } from "./cards/plan-card"
import { RoutineCard } from "./cards/routine-card"
import { SkillInstallCard } from "./cards/skill-install-card"
import { AssistantMessageMeta, Message } from "./message"
import { AgentBubble, BUBBLE_POP, Stamp, UpdateRow, UserBubble, type BubblePop } from "~/components/chat/message"
import { bubbleArrivals, splitOpenUISegments, splitPendingMarker } from "~/components/chat/splitOpenUISegments"
import { OpenUIBlock } from "~/openui/OpenUIBlock"
import { ScrollPill } from "~/components/chat/scroll-pill"
import { ScrollArea } from "~/components/ui/scroll-area"
import { isImage, isVideo, splitFiles } from "./attachments"
import { isSentMedia, MediaBlock, UserFileCard, UserFileRow, type SentFile } from "./files"
import { fileParts, parseMentions, type EntryRecord, type StepsById } from "@tock/protocol"
import { openLinkMenu } from "./link"
import { authorOf, parseQuote } from "./quote"
import { ReplyActions } from "./reply"
import { app, isWorking, send, type ThreadState } from "../state/app"
import { preserveReadingPosition } from "@tock/client/lib/preserveReadingPosition"
import { cn } from "~/lib/utils"
import { speed } from "~/lib/motion"

const NO_OPTIMISTIC_MESSAGES: [] = []
const NO_ENTRIES: readonly EntryRecord[] = []
const NO_STEPS: StepsById = {}
const NO_PLACED: Readonly<Record<string, string>> = {}
const NO_PENDING: ThreadState["pending"] = []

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

const sameEntries = (a: readonly EntryRecord[], b: readonly EntryRecord[]): boolean => {
  if (a === b) return true
  if (a.length !== b.length) return false
  if (a.length === 0) return true
  const last = a.length - 1
  if (a[last]!.id !== b[last]!.id || a[0]!.id !== b[0]!.id) return false
  for (let i = last; i >= 0; i--) {
    if (a[i] !== b[i] && (a[i]!.id !== b[i]!.id || !sameValue(a[i], b[i]))) return false
  }
  return true
}

const sameSteps = (a: StepsById, b: StepsById): boolean => {
  if (a === b) return true
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) {
    const left = a[key]
    const right = b[key]
    if (left === right) continue
    if (!left || !right || left.status !== right.status || left.startedAt !== right.startedAt || left.endedAt !== right.endedAt || left.kind !== right.kind) return false
  }
  return true
}

const samePlaced = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean => {
  if (a === b) return true
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) {
    if (a[key] !== b[key]) return false
  }
  return true
}

const samePending = (a: ThreadState["pending"], b: ThreadState["pending"]): boolean => {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!
    const right = b[i]!
    if (left !== right && (left.id !== right.id || left.status !== right.status || left.text !== right.text)) return false
  }
  return true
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

/** The pop a bubble plays once, for a key a live arrival armed; a shell holding still (a chat switch, a resize) spends it unplayed. */
const claimPop = (key: string, pop: BubblePop): BubblePop | undefined => (bubbleArrivals.claim(key, document.documentElement.hasAttribute("data-still")) ? pop : undefined)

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
  const pageSplit = createMemo(() => splitPageData(props.item.text))
  const parts = createMemo(() => splitFiles(pageSplit().text))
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
          <Show when={pageSplit().pageData}>
            {(pd) => <PageDataBubbleChip data={pd()} />}
          </Show>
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
const remembered = new Map<string, { readonly cache: VirtualizerHandle["cache"]; readonly keys: readonly string[] }>()
const REMEMBERED_CHATS = 50

export function Transcript(props: { state: ThreadState | undefined; sessionId: string; kept?: boolean }) {
  // Opening a chat is what fetches Words (its WASM and sanitizer build the markdown tree); a boot without a chat does not.
  // The rows do not wait for it: they paint at once as plain text or from the static prose cache, and upgrade when it lands.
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
  /** The sizes this chat's rows measured at when it was last open. They fit while the rows it had then still lead the list: a chat that grew since keeps them and measures only its new tail. */
  const rememberedCache = () => {
    const saved = remembered.get(props.sessionId)
    const now = untrack(keys)
    return saved && saved.keys.length <= now.length && saved.keys.every((key, index) => key === now[index]) ? saved.cache : undefined
  }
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

  /** Bumped once a frame while the reader is away from the end, so what depends on where they are is read then and never while following. */
  const [awayScroll, setAwayScroll] = createSignal(0)
  let awayFrame = 0
  const onScroll = () => {
    // A kept (hidden) chat's scroll events are layout reads for nothing; its place is restored as it was.
    if (props.kept) return
    chatScroll.onScroll()
    if (away()) awayFrame ||= requestAnimationFrame(() => ((awayFrame = 0), setAwayScroll((tick) => tick + 1)))
  }
  onCleanup(() => cancelAnimationFrame(awayFrame))

  const grow = new ResizeObserver(() => {
    const top = parseFloat(getComputedStyle(column).paddingTop) || 0
    if (top !== inset) {
      inset = top
      setListStart(top)
    }
    if (!untrack(positioned)) return
    chatScroll.onContentResize()
  })

  /**
   * virtua measures rows in its own ResizeObserver and grows the list in the microtask after it, too late for the column's
   * observer in the same frame (an observer only re-delivers deeper elements), so a streamed line would paint one frame
   * below the fold before the pin caught up. Pinning after that microtask keeps the end in place in the frame it grows.
   */
  const onRowsResize = () => {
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
    () => viewportReady() && !props.kept && !positioned() && keys().length > 0,
    (ready) => {
      if (!ready) return
      chatScroll.restore()
      setPositioned(true)
      requestAnimationFrame(() => {
        if (!props.kept && following()) chatScroll.pinToEnd()
      })
    },
  )

  onCleanup(() => {
    setPendingQuestion(props.sessionId, undefined)
    setPendingApproval(props.sessionId, undefined)
    detachScroll()
    grow.disconnect()
    stopPreserving()
    scroller?.removeEventListener("tock:hold", hold)
    if (!list || !untrack(positioned)) return
    chatScroll.save()
    remembered.delete(props.sessionId)
    remembered.set(props.sessionId, { cache: list.cache, keys: untrack(keys) })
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
  /**
   * A projection of the thread that holds still while the chat is kept (hidden): it returns what it last read and reads
   * nothing, so a reply streaming into a chat nobody is looking at costs its transcript no work at all. Everything below
   * derives from these, and catches up in one pass when the chat is shown again.
   */
  const whileShown = <T,>(read: () => T, options?: MemoOptions<T>) => {
    let last: { readonly value: T } | undefined
    return createMemo(() => (props.kept && last ? last : (last = { value: read() })).value, options)
  }
  const entries = whileShown(
    () => {
      const list = props.state?.entries
      if (!list) return NO_ENTRIES
      for (let index = 0; index < list.length; index++) void list[index]
      return snapshot(list)
    },
    { equals: sameEntries },
  )
  const plain = <T,>(value: T): T => (value === null || typeof value !== "object" ? value : (track(value), snapshot(value)))
  const live = whileShown(() => plain(props.state?.live ?? null), { equals: false })
  const steps = whileShown(() => plain(props.state?.steps ?? NO_STEPS), { equals: sameSteps })
  const placed = whileShown(() => plain(props.state?.placed ?? NO_PLACED), { equals: samePlaced })
  const parting = whileShown(() => plain(props.state?.parting ?? null), { equals: sameValue })
  const pending = whileShown(() => plain(props.state?.pending ?? NO_PENDING), { equals: samePending })
  const online = whileShown(() => app.connection === "open")
  const reachable = whileShown(() => app.connection === "open" || app.connection === "connecting")
  const stableTurnItems = keepUnchanged((item: TockTimelineInput["visibleTurnItems"][number]) => item.sourceItemId)
  const timelineInput = createMemo(() => {
    if (!props.state) return null
    const input = tockTimelineInput({ threadId: props.sessionId, entries: entries(), live: live(), steps: steps(), placed: placed(), parting: parting(), now: Date.now() })
    return { ...input, visibleTurnItems: stableTurnItems(input.visibleTurnItems) }
  })
  /** t3code's useIncrementalTimelineEntries: a streamed update re-derives only the turn items it changed. */
  /** When each send was first seen here, which is when it was made: its optimistic row and its time divider are stamped with it. */
  const optimisticTimes = new Map<string, number>()
  const sentAt = (id: string) => {
    let at = optimisticTimes.get(id)
    if (at === undefined) optimisticTimes.set(id, (at = Date.now()))
    return at
  }
  const optimisticMessages = createMemo<readonly ChatMessage[]>(() => {
    const sending = pending()
    if (sending.length === 0) return NO_OPTIMISTIC_MESSAGES
    return sending.map((item) => {
      const createdAt = new Date(sentAt(item.id)).toISOString()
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
    const sending = online() && pending().some((item) => item.status === "sending" || item.status === "queued")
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
  // Read by every working, thinking and live row: scanned once per change of the rows, not once per reader.
  const hasLiveWork = createMemo(() => rows().some((row) => row.kind === "work-live" || row.kind === "thinking"))
  const hasLiveStep = createMemo(() => rows().some((row) => row.kind === "work-live" && row.active))
  const rowCtx: TimelineRowContextValue = {
    sessionId: props.sessionId,
    workspaceRoot: undefined,
    get isWorking() {
      return timelineInput()?.isWorking ?? false
    },
    get hasLiveWork() {
      return hasLiveWork()
    },
    get hasLiveStep() {
      return hasLiveStep()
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
  const built = createMemo(() =>
    stableItems(
      props.state
        ? buildItems(
            entries(),
            live(),
            pending().map((send) => ({ ...send, at: sentAt(send.id) })),
            reachable(),
            Date.now(),
            parting(),
          )
        : [],
    ),
  )
  const placedOpByRef = createMemo(() => {
    const map = new Map<string, string>()
    for (const [opId, entryId] of Object.entries(placed())) map.set(`${entryId}:0`, opId)
    return map
  })
  /** The chat's own message items by the id t3code's rows give them: a user message by its ref (and placed operationId), agent text by its key. */
  const messageItems = createMemo(() => {
    const aliases = placedOpByRef()
    const pairs: [string, Item][] = []
    for (const item of built()) {
      if (item.kind === "user" || item.kind === "routine") {
        if (!item.ref) continue
        pairs.push([item.ref, item])
        const opId = aliases.get(item.ref)
        if (opId !== undefined) pairs.push([opId, item])
      } else if (item.kind === "text") {
        pairs.push([item.key, item])
      }
    }
    return new Map<string, Item>(pairs)
  })
  /** Every message's text by its ref, for replies: what a quote of the whole message says, and whether a quote's source is still here. */
  const refs = createMemo(() => new Map(built().flatMap((item) => (item.kind === "user" || item.kind === "text") && item.ref ? [[item.ref, item.kind === "user" ? (() => { const clean = splitFiles(splitPageData(item.text).text).text; return parseQuote(clean)?.body ?? clean })() : item.text] as const] : [])))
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
    () => pending().at(-1)?.id,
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
  /**
   * A sent message keeps one row from the composer to the transcript: its operationId. The optimistic row is keyed by
   * it already; when the send is placed, the stored message that takes its place is matched back to it here (the send
   * that just left `pending`, the user row that just appeared), so the commit swaps the row's content and never its
   * mount. The view state carries no placed map, so the match is made from what one update changed.
   */
  const operationOf = new Map<string, string>()
  let knownUserRows = new Set<string>()
  let lastPending: ThreadState["pending"] = []
  const canonicalSends = createMemo(
    () => {
      const now = pending()
      const userRows = rows().flatMap((row) => (row.kind === "message" && row.message.role === "user" ? [row.message] : []))
      const sending = new Set(now.map((send) => send.id))
      const placed = lastPending.filter((send) => !sending.has(send.id))
      if (placed.length > 0) {
        const arrived = userRows.filter((message) => !knownUserRows.has(message.id) && !sending.has(message.id) && !operationOf.has(message.id))
        for (const send of placed) {
          // The same text first, since two sends can be placed in one update; else in the order they were sent.
          const at = Math.max(0, arrived.findIndex((message) => message.text === send.text))
          const [message] = arrived.splice(at, 1)
          if (!message) break
          operationOf.set(message.id, send.id)
          if (operationOf.size > 400) operationOf.delete(operationOf.keys().next().value!)
        }
      }
      knownUserRows = new Set(userRows.map((message) => message.id))
      lastPending = now
      return operationOf
    },
    { equals: false },
  )
  /**
   * Arms the pop of each send and live reply seen arriving while this chat is shown (BubbleArrivalRegistry). What the
   * chat held when it loaded, and what reached it while it was hidden, is marked as shown instead, so it never pops.
   * It runs ahead of the rows (merged reads it), so a bubble's first mount already knows whether it pops.
   */
  let watchingArrivals = false
  const arrivals = createMemo(
    () => {
      const shown = positioned() && !props.kept && !document.hidden
      const arrive = shown && watchingArrivals ? bubbleArrivals.arm : bubbleArrivals.consume
      for (const send of pending()) if (send.status === "sending") arrive(`send:${send.id}`)
      for (const item of built()) if (item.kind === "text" && item.streaming) arrive(`receive:${item.key}`)
      watchingArrivals = shown
    },
    { equals: false },
  )
  /**
   * A turn's work keeps one row from the send to the settled reply: the thinking row before its run exists, the live
   * work while the run goes, and the fold once it ends all share a key, so each step swaps what the row shows and
   * never the row. A run takes over the key its turn's row had while it waited.
   */
  const turnKeyOfRun = new Map<string, string>()
  let waitingTurnKey: string | undefined
  let waitingTurns = 0
  const turnWorkKey = (row: MessagesTimelineRow, runningRunId: string | null) => {
    if (row.kind === "turn-fold") return turnKeyOfRun.get(row.runId) ?? `turn-work:${row.runId}`
    if (row.kind !== "work-live" && row.kind !== "thinking") return undefined
    if (runningRunId === null) return (waitingTurnKey ??= `turn-work:waiting:${waitingTurns++}`)
    let key = turnKeyOfRun.get(runningRunId)
    if (key === undefined) {
      turnKeyOfRun.set(runningRunId, (key = waitingTurnKey ?? `turn-work:${runningRunId}`))
      if (turnKeyOfRun.size > 200) turnKeyOfRun.delete(turnKeyOfRun.keys().next().value!)
    }
    waitingTurnKey = undefined
    return key
  }
  const merged = createMemo((): Shown[] => {
    arrivals()
    const all = items()
    const sends = canonicalSends()
    const runningRunId = timelineInput()?.runningRunId ?? null
    // A turn that ended without ever getting a run (a failed send) gives its waiting key up.
    if (!rows().some((row) => row.kind === "work-live" || row.kind === "thinking")) waitingTurnKey = undefined
    const aliases = placedOpByRef()
    const rowIndex = new Map<string, number>(rows().flatMap((row, index): [string, number][] => (row.kind === "message" ? [[row.message.id, index]] : [])))
    const idOf = (item: Item) => (item.kind === "user" || item.kind === "routine" ? (item.ref ? (aliases.get(item.ref) ?? item.ref) : undefined) : item.kind === "text" ? item.key : item.kind === "divider" ? item.before : undefined)
    // A stored send's divider keeps the key its optimistic divider had.
    const itemKey = (item: Item) => {
      if (item.kind === "divider" && item.key.startsWith("divider:")) {
        const rawRef = item.key.slice(8)
        const opId = aliases.get(rawRef) ?? sends.get(rawRef)
        if (opId !== undefined) return `divider:send:${opId}`
      }
      return item.key
    }
    const before = new Map<number, Item[]>()
    const tail: Item[] = []
    let waiting: Item[] = []
    for (const item of all) {
      const id = idOf(item)
      const at = id === undefined ? undefined : rowIndex.get(id)
      if (item.kind === "divider" && item.before !== undefined) {
        if (at !== undefined) before.set(at, [...(before.get(at) ?? []), item])
      } else if (at !== undefined) {
        if (waiting.length) before.set(at, [...(before.get(at) ?? []), ...waiting])
        waiting = []
      } else if (id === undefined || !messageItems().has(id)) waiting.push(item)
    }
    tail.push(...waiting)
    const used = new Set<string>()
    const unique = (key: string, fallback: string) => {
      const free = used.has(key) ? fallback : key
      used.add(free)
      return free
    }
    return [
      ...rows().flatMap((row, index): Shown[] => [
        ...(before.get(index) ?? []).map((item) => ({ key: unique(itemKey(item), item.key), item })),
        { key: unique(row.kind === "message" && sends.has(row.message.id) ? "row:" + sends.get(row.message.id) : (turnWorkKey(row, runningRunId) ?? "row:" + row.id), "row:" + row.id), row },
      ]),
      ...tail.map((item) => ({ key: unique(itemKey(item), item.key), item })),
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
  /**
   * Rows the list keeps mounted off screen (t3code's alwaysRender): a native selection's rows, and every row while find
   * in chat walks the transcript's text.
   */
  const [selectedKeys, setSelectedKeys] = createSignal<readonly string[]>([])
  const [findActive, setFindActive] = createSignal(false)
  const keepMounted = createMemo(() => {
    const shown = keys()
    if (findActive()) return shown.map((_, index) => index)
    // While following, the last two rows stay mounted whatever the list's range says: the live reply and the row before
    // it are never unmounted and mounted again under the pin as the end grows.
    const end = following() ? [shown.length - 2, shown.length - 1].filter((index) => index >= 0) : []
    const pinned = selectedKeys().map((key) => shown.indexOf(key)).filter((index) => index >= 0)
    if (pinned.length === 0) return end.length > 0 ? end : undefined
    const first = Math.min(...pinned)
    return [...Array.from({ length: Math.max(...pinned) - first + 1 }, (_, index) => first + index), ...end]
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
  /** How many messages sit after each key, counted only while the reader is away from the end (nothing reads it otherwise). */
  const messagesAfter = createMemo(() => {
    const shown = keys()
    const entries = byKey()
    const after = Array.from({ length: shown.length }, () => 0)
    for (let index = shown.length - 2; index >= 0; index--) {
      const next = entries.get(shown[index + 1]!)
      after[index] = after[index + 1]! + (next && "row" in next && next.row.kind === "message" ? 1 : 0)
    }
    return after
  })
  /** Count of message rows below the viewport for the Muse-style scroll pill ("N messages ↓"), read from the list's own positions. */
  const belowCount = createMemo(() => {
    if (!away() || !list) return 0
    awayScroll()
    return messagesAfter()[list.findItemIndex(Math.max(0, scroller.scrollTop + scroller.clientHeight - 1))] ?? 0
  })
  // A send pins the end in the update that shows its bubble, not a frame or two later: the row then measures under the
  // pin, so the bubble pops where it will rest.
  createEffect(
    () => pending().at(-1)?.id,
    (sent) => void (sent && !props.kept && chatScroll.pinToEnd()),
  )
  /** t3code shows an assistant message's meta (actions and time) only on the turn's last answer; narration between bursts has none. */
  type MessageRow = Extract<MessagesTimelineRow, { kind: "message" }>
  const statusOf = (row?: { readonly projectedItem?: { readonly item: { readonly status: string } } }) => row?.projectedItem?.item.status
  const itemRef = (item: Item | undefined) => (item?.kind === "user" || item?.kind === "routine" || item?.kind === "text" ? item.ref : undefined)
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
          // A live reply pops once, when it first has something to read: the bubble is not drawn before that.
          const readable = createMemo(() => (textItem().streaming ? splitPendingMarker(textItem().text).visible : textItem().text).trim() !== "")
          const arrival = () => (untrack(readable) && untrack(() => textItem().streaming) ? claimPop(`receive:${untrack(() => textItem().key)}`, "receive") : undefined)
          const [pop, setPop] = createSignal(arrival())
          createEffect(readable, (now, before) => void (now && before === false && setPop(arrival())))
          createEffect(pop, (popping) => {
            if (!popping) return
            // The transition's end clears the pop; this covers a pop that never ran (a held shell, a hidden tab).
            const done = setTimeout(() => setPop(undefined), speed("base") + speed("snap"))
            return () => clearTimeout(done)
          })
          return (
            <Message
              sessionId={props.sessionId}
              side="agent"
              bubble={false}
              stacked={hasOpenUI()}
              meta={row?.()?.showAssistantMeta ?? true}
              status={statusOf(row?.())}
              streaming={isStreaming()}
              copy={row?.()?.showAssistantCopyButton}
              target={textItem().ref}
              at={textItem().at}
              text={textItem().text}
            >
              {/* Every prose segment is in its bubble from the first token, so a visual opening after it appends a
                  segment and the bubble before it is never rebuilt. */}
              <div data-ref={hasOpenUI() ? textItem().ref : undefined} class={cn("flex min-w-0 max-w-full flex-col", hasOpenUI() && "gap-2.5")}>
                <For each={segments()} keyed={false}>
                  {(seg, idx) => (
                    <Show
                      when={seg().kind === "openui"}
                      fallback={(() => {
                        const proseText = () => (seg().kind === "prose" ? (seg() as { readonly kind: "prose"; readonly text: string }).text : "")
                        const live = () => Boolean(textItem().streaming) && idx === segments().length - 1
                        // A streamed segment with nothing to read yet (no text, or only an opener still held back) draws no bubble.
                        const blank = createMemo(() => (live() ? splitPendingMarker(proseText()).visible : proseText()).trim() === "")
                        return (
                          <div class={hasOpenUI() ? "flex w-fit min-w-0 max-w-[max(calc(100%-clamp(7.5rem,37.5%-2.25rem,15rem)),12rem)] flex-col items-start in-data-narrow:max-w-full" : "flex min-w-0 max-w-full flex-col items-start"}>
                            <AgentBubble
                              class={cn(BUBBLE_POP, blank() && "hidden")}
                              data-pop={idx === 0 ? pop() : undefined}
                              onTransitionEnd={(event) => event.target === event.currentTarget && setPop(undefined)}
                              groupedWithPrev={idx === 0 && row?.()?.groupedWithPrevious}
                              groupedWithNext={idx === segments().length - 1 && row?.()?.groupedWithNext}
                            >
                              <ChatMarkdown
                                text={proseText()}
                                isStreaming={live()}
                                streamingId={idx === 0 ? textItem().key : `${textItem().key}:seg:${idx}`}
                                lineBreaks={shouldPreserveAssistantLineBreaks(proseText())}
                                headingLevelOffset={MESSAGE_HEADING_LEVEL}
                                renderInsights
                                address={!hasOpenUI() ? textItem().ref : undefined}
                                onSend={(text) => void send(props.sessionId, text)}
                              />
                            </AgentBubble>
                          </div>
                        )
                      })()}
                    >
                      <OpenUIBlock
                        code={seg().kind === "openui" ? (seg() as { readonly kind: "openui"; readonly code: string }).code : ""}
                        streaming={seg().kind === "openui" ? (seg() as { readonly kind: "openui"; readonly open: boolean }).open : false}
                        messageKey={textItem().key}
                        segmentIndex={idx}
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
        {(() => {
          // A send pops once, on the mount that shows it: its optimistic row, keyed by the operationId it keeps.
          const sent = untrack(() => item().key)
          const [pop, setPop] = createSignal(sent.startsWith("opt:") ? claimPop(`send:${sent.slice(4)}`, "send") : undefined)
          createEffect(pop, (popping) => {
            if (!popping) return
            const done = setTimeout(() => setPop(undefined), speed("base") + speed("snap"))
            return () => clearTimeout(done)
          })
          return (
            <Message
              sessionId={props.sessionId}
              side={item().kind === "user" ? "me" : "agent"}
              pop={pop()}
              onPopEnd={() => setPop(undefined)}
              target={(item() as { ref?: string }).ref}
              at={(item() as Extract<Item, { kind: "user" | "routine" }>).at}
              text={(item() as Extract<Item, { kind: "user" | "routine" }>).text}
            >
              <Bubble item={item() as Extract<Item, { kind: "user" | "routine" }>} groupedWithPrev={row?.()?.groupedWithPrevious} groupedWithNext={row?.()?.groupedWithNext} />
            </Message>
          )
        })()}
      </Match>
      <Match when={item().kind === "caption"}>
        <UpdateRow side={(item() as Extract<Item, { kind: "caption" }>).side}>{(item() as Extract<Item, { kind: "caption" }>).text}</UpdateRow>
      </Match>
      <Match when={item().kind === "divider"}>
        <Stamp tone={(item() as Extract<Item, { kind: "divider" }>).tone}>{(item() as Extract<Item, { kind: "divider" }>).text}</Stamp>
      </Match>
    </Switch>
  )
  const fastScrollToBottom = () => chatScroll.fastScrollToBottom()

  return (
    <>
    {/* t3code's timeline scrolls in its ScrollArea. The scroller keeps its place when content above it changes (overflow-anchor). A kept chat is skipped by layout altogether (content-visibility), so switching chats never lays out the ones behind it. */}
    <div class="absolute inset-0 isolate data-kept:pointer-events-none data-kept:invisible data-kept:[content-visibility:hidden]" data-kept={props.kept ? "" : undefined} inert={props.kept}>
    <ScrollArea
      verticalScrollbarClass="mt-13"
      rootProps={{
        "data-following": following() && !props.kept ? "" : undefined,
      }}
      viewportRef={(el) => (scroller = el)}
      viewportClass="overflow-x-hidden overflow-y-auto data-kept:invisible data-kept:pointer-events-none"
      viewportProps={{
        "data-timeline-viewport": "",
        "data-kept": props.kept ? "" : undefined,
        "data-away": away() ? "" : undefined,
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
          <TimelineRowCtx value={rowCtx}>
            {/* t3code's LegendList (MessagesTimeline): only the rows near the viewport are mounted, positioned from measured sizes. The list is part of the app's own chunk, so a chat's rows mount on its first frame. Rows stay clickable while the list scrolls (the follow glide scrolls every frame). */}
            <div class="contents *:pointer-events-auto!">
              <Virtualizer
                ref={list}
                data={keys()}
                scrollRef={viewport()}
                startMargin={listStart()}
                keepMounted={keepMounted()}
                bufferSize={1200}
                itemSize={96}
                cache={rememberedCache()}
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
              </Virtualizer>
            </div>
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
    <ScrollPill ref={(el) => (jump = el)} shown={!props.kept && away() && !findActive() && !chatScroll.gliding()} count={belowCount()} onClick={fastScrollToBottom} />
    <ReplyActions sessionId={props.sessionId} scroller={() => scroller} text={(ref) => refs().get(ref)} />
    </>
  )
}
