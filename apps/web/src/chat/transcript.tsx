import { createFold } from "./fold"
import { createEffect, createMemo, createSignal, For, Match, onCleanup, onSettled, Show, Switch, untrack } from "solid-js"
import { Skeleton } from "~/lib/motion"
import { buildItems, type Item } from "./items"
import { ChatMarkdown, MESSAGE_HEADING_LEVEL, shouldPreserveAssistantLineBreaks } from "~/components/ChatMarkdown"
import type { MarkdownExtensions } from "@tock/client/timeline/markdown/wordsHast"
import { tockTimelineInput } from "@tock/client/tock/turnItems"
import { deriveTimelineEntriesFromVisibleTurnItems } from "@tock/client/timeline/session-logic"
import { computeStableMessagesTimelineRows, deriveMessagesTimelineRows, liveAnswerPreview, type MessagesTimelineRow, type StableMessagesTimelineRowsState } from "@tock/client/timeline/MessagesTimeline.logic"
import type { RunId } from "@tock/client/contracts/index"
import { TimelineRowContent, TimelineRowCtx, type TimelineRowContextValue } from "~/components/chat/timeline"
import { AskCard } from "./ask"
import { ToolCard } from "./cards"
import { Message } from "./message"
import { Stamp, UpdateRow, UserBubble } from "~/components/chat/message"
import { ChipCard } from "~/components/chat/chip-card"
import { ScrollPill } from "~/components/chat/scroll-pill"
import { ScrollArea } from "~/components/ui/scroll-area"
import { splitFiles } from "./attachments"
import { Attachments } from "./files"
import { LinkMenu, openLinkMenu } from "./link"
import { parseQuote } from "./quote"
import { QuoteChip, ReplyActions } from "./reply"
import { app, isWorking, type ThreadState } from "../state/app"
import { cancelIdle, whenIdle } from "../lib/idle"

/** How close to the end counts as at the end, and how a long chat mounts: its newest items first, more as you near the top. */
const COLUMN_BOTTOM_PX = 112
const TRANSCRIPT_WINDOW = 16
const TRANSCRIPT_STEP = 20
const TRANSCRIPT_EDGE_PX = 1600
/** While a reply grows and you follow, each frame closes this share of the gap to the end; a jump bigger than FOLLOW_SNAP_PX lands at once. */
const FOLLOW_SHARE = 0.24
const FOLLOW_SNAP_PX = 1200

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
        <div class="tds-ref" data-ref={props.item.kind === "user" ? props.item.ref : undefined} data-kind="media" data-side={mine() ? "me" : "agent"}>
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

/** One finished exchange in the shapes a chat loads into: drawn as the transcript's bones while its messages load. */
const SAMPLE: readonly Item[] = [
  { kind: "divider", key: "divider", text: "Today" },
  { kind: "user", key: "user", text: "Plan the week ahead with me", images: [], at: null },
  { kind: "text", key: "text", text: "Here is a first pass at the week, with the three things worth a look today.", streaming: false, at: null },
]

export function Transcript(props: { state: ThreadState | undefined; sessionId: string; kept?: boolean }) {
  let scroller!: HTMLDivElement
  let column!: HTMLDivElement
  let following = true
  let held = false
  let baseline = { top: 0, height: 0 }
  const [away, setAway] = createSignal(false)
  /** Entrances play only for what arrives after a chat's first paint, so opening or switching chats shows the history at rest. */
  const [ready, setReady] = createSignal(false)
  const distance = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
  const toEnd = (smooth = false) => {
    following = true
    setAway(false)
    const height = scroller.scrollHeight
    const top = smooth ? scroller.scrollTop : Math.max(0, height - scroller.clientHeight)
    scroller.scrollTo({ top: height, behavior: "instant" })
    baseline = { top, height }
  }
  /** The scrollTop the follow glide last wrote: its own scroll events skip the reader-intent checks and their layout reads. */
  let ours = -1
  const onScroll = () => {
    if (ours >= 0 && Math.abs(scroller.scrollTop - ours) < 1) {
      ours = -1
      return
    }
    ours = -1
    if (scroller.scrollTop < TRANSCRIPT_EDGE_PX && untrack(depth) < untrack(items).length) {
      const pinnedTop = scroller.scrollTop < 1
      const fromEnd = pinnedTop ? scroller.scrollHeight : 0
      setDepth((now) => now + TRANSCRIPT_STEP)
      if (pinnedTop) requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight - fromEnd))
    }
    const next = { top: scroller.scrollTop, height: scroller.scrollHeight }
    const upward = next.height >= baseline.height && next.top < baseline.top - 1
    baseline = next
    if (upward) takeOver()
    if (!held && distance() <= COLUMN_BOTTOM_PX) following = true
    setAway(!following && distance() > COLUMN_BOTTOM_PX)
  }
  /**
   * The one scroll owner while a reply grows (t3code's follow, ClaudeDevs "Now"): each frame glides scrollTop a share of
   * the way to the end (motion.stream.follow), so the newest line rises steadily instead of jumping a line per chunk. A
   * jump bigger than follow-snap (a sent message, a whole block at once) lands at once. It only runs while a reply is
   * streaming and you are following; anything that grows the chat at rest (follow-ups, the composer) still snaps.
   */
  let glide = 0
  const step = () => {
    glide = 0
    if (!following) return
    const gap = distance()
    if (gap <= 1) return
    if (gap > FOLLOW_SNAP_PX) return toEnd()
    ours = scroller.scrollTop + Math.max(1, Math.round(gap * FOLLOW_SHARE))
    scroller.scrollTop = ours
    baseline = { top: ours, height: baseline.height }
    glide = requestAnimationFrame(step)
  }
  const follow = () => {
    if (!glide) glide = requestAnimationFrame(step)
  }
  /**
   * A box that glides to its content's height (fit: the streaming bubble, the work-log pane) reports each frame's change;
   * while you follow the end, the chat moves by exactly that much in the same frame, so the newest line holds a steady
   * distance above the composer and nothing below it ever jumps.
   */
  const onFit = (e: Event) => {
    if (!following || held) return
    ours = scroller.scrollTop + (e as CustomEvent<number>).detail
    scroller.scrollTop = ours
    baseline = { top: ours, height: baseline.height }
  }
  onCleanup(() => cancelAnimationFrame(glide))
  /** The reader takes over the moment they wheel, touch, press, drag or select in the chat; following resumes only when they come back to the end themselves. */
  const takeOver = () => {
    following = false
    cancelAnimationFrame(glide)
    glide = 0
  }
  const press = () => {
    held = true
    takeOver()
  }
  const release = () => {
    if (!held) return
    held = false
    const selected = document.getSelection()
    if (distance() <= COLUMN_BOTTOM_PX && (!selected || selected.isCollapsed || !scroller.contains(selected.anchorNode))) following = true
  }
  const onSelect = () => {
    const selected = document.getSelection()
    if (selected && !selected.isCollapsed && scroller.contains(selected.anchorNode)) takeOver()
  }
  addEventListener("pointerup", release)
  addEventListener("pointercancel", release)
  addEventListener("touchend", release)
  document.addEventListener("selectionchange", onSelect)
  onCleanup(() => {
    removeEventListener("pointerup", release)
    removeEventListener("pointercancel", release)
    removeEventListener("touchend", release)
    document.removeEventListener("selectionchange", onSelect)
  })
  /**
   * Growth while you follow always glides (follow snaps only jumps past follow-snap). Snapping at rest closed the gap the
   * glide still trailed when a reply ended in one frame: the jump Keyur saw at the very end of a stream.
   */
  const grow = new ResizeObserver(() => {
    if (following) follow()
    else setAway(distance() > COLUMN_BOTTOM_PX)
  })
  /** Show more and Show less hold the reader's place: the bubble they opened stays put instead of the chat chasing its end, unless a reply is streaming there. */
  const hold = () => {
    if (!isWorking(untrack(() => props.state))) following = false
  }
  onSettled(() => {
    scroller.addEventListener("tds-hold", hold)
    scroller.addEventListener("tds-fit", onFit)
    // border-box: the column's bottom padding is the composer and follow-up reserve; when it grows (chips arrive, the
    // composer gets taller) the chat must keep following the end, and a content-box observer never sees padding change.
    grow.observe(column, { box: "border-box" })
    toEnd()
  })
  onCleanup(() => grow.disconnect())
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
  const timelineInput = createMemo(() =>
    props.state ? tockTimelineInput({ threadId: props.sessionId, entries: props.state.entries, live: props.state.live, steps: props.state.steps, parting: props.state.parting, now: Date.now() }) : null,
  )
  const timelineEntries = createMemo(() => {
    const input = timelineInput()
    return input ? deriveTimelineEntriesFromVisibleTurnItems({ visibleTurnItems: input.visibleTurnItems, optimisticMessages: [], attachmentUrlById: input.attachmentUrlById }) : []
  })
  let stable: StableMessagesTimelineRowsState = { byId: new Map(), result: [] }
  const rows = createMemo(() => {
    const input = timelineInput()
    if (!input) return []
    stable = computeStableMessagesTimelineRows(
      deriveMessagesTimelineRows({
        timelineEntries: timelineEntries(),
        latestRun: input.latestRun,
        runningRunId: input.runningRunId,
        isWorking: input.isWorking,
        activeTurnStartedAt: input.activeTurnStartedAt,
        expandedWorkGroupIds: expandedWorkGroupIds(),
        expandedRunIds: expandedRunIds(),
        turnDiffSummaries: [],
        supportsConversationRollback: false,
      }),
      stable,
    )
    return stable.result
  })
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
    get expandedEntries() {
      return expandedEntries
    },
    onToggleWorkGroup: (groupId) => setExpandedWorkGroupIds((set) => toggled(set, groupId)),
    onToggleTurnFold: (runId) => setExpandedRunIds((set) => toggled(set, runId)),
    Markdown: (markdown) => <ChatMarkdown text={markdown.text} inline={markdown.inline} isStreaming={markdown.streaming} streamingId={markdown.streamingId} lineBreaks={markdown.lineBreaks} class={markdown.class} extensions={markdown.extensions} />,
    renderMessage: (row) => <Show when={messageItems().get(row().message.id)}>{(item) => view(item as () => Item)}</Show>,
  }
  const built = createMemo(() => (props.state ? buildItems(props.state.entries, props.state.live, props.state.pending, app.connection === "open" || app.connection === "connecting", Date.now(), props.state.parting) : []))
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
  const [depth, setDepth] = createSignal<number>(TRANSCRIPT_WINDOW)
  /** Long chats mount their newest items first and the rest as you scroll up (overflow-anchor keeps your place), so opening a 500-message chat costs what opening a short one does. */
  const shown = createMemo(() => {
    const all = merged()
    return all.length > depth() ? all.slice(all.length - depth()) : all
  })
  createEffect(
    () => props.sessionId,
    () => void setDepth(TRANSCRIPT_WINDOW),
  )
  /** The rest of a long chat mounts above the fold in idle slices right after it opens, so scrolling back later never waits on a mount. */
  let idle = 0
  const fill = () => {
    cancelIdle(idle)
    if (untrack(depth) >= untrack(items).length) return
    idle = whenIdle(() => {
      setDepth((now) => now + TRANSCRIPT_STEP)
      fill()
    })
  }
  createEffect(
    () => [props.sessionId, items().length] as const,
    () => fill(),
  )
  onCleanup(() => cancelIdle(idle))
  /** Messages that arrived while you were scrolled up: counted from the moment the pill appears. */
  const messages = createMemo(() => new Set(items().flatMap((item) => (item.kind === "text" ? [item.key.replace(/:\d+$/, "")] : item.kind === "user" ? [item.key] : []))).size)
  const [mark, setMark] = createSignal(0)
  createEffect(away, (on) => void (on && setMark(untrack(messages))))
  const unseen = () => (away() ? Math.max(0, messages() - mark()) : 0)
  const all = () => setDepth(Number.POSITIVE_INFINITY)
  addEventListener("tds-transcript-all", all)
  onCleanup(() => removeEventListener("tds-transcript-all", all))
  createEffect(
    () => props.state?.pending.at(-1)?.id,
    (sent) => {
      if (sent) requestAnimationFrame(() => toEnd())
    },
  )
  createEffect(
    () => props.sessionId,
    () => {
      requestAnimationFrame(() => toEnd())
    },
  )
  createEffect(
    () => (props.state?.phase !== "loading" && items().length > 0 ? props.sessionId : undefined),
    (painted) => {
      setReady(false)
      if (!painted) return
      const once = new ResizeObserver(() => (once.disconnect(), requestAnimationFrame(() => setReady(true))))
      once.observe(scroller)
      return () => once.disconnect()
    },
  )
  const view = (item: () => Item) => (
    <Switch>
      <Match when={item().kind === "text"}>
        <Message sessionId={props.sessionId} side="agent" target={(item() as Extract<Item, { kind: "text" }>).ref} at={(item() as Extract<Item, { kind: "text" }>).at} text={(item() as Extract<Item, { kind: "text" }>).text}>
          <ChatMarkdown
            text={(item() as Extract<Item, { kind: "text" }>).text}
            isStreaming={(item() as Extract<Item, { kind: "text" }>).streaming}
            streamingId={(item() as Extract<Item, { kind: "text" }>).key}
            lineBreaks={shouldPreserveAssistantLineBreaks((item() as Extract<Item, { kind: "text" }>).text)}
            headingLevelOffset={MESSAGE_HEADING_LEVEL}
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
    <div class="absolute inset-0 isolate">
    <ScrollArea
      viewportRef={(el) => (scroller = el)}
      viewportClass="[overflow-anchor:auto] data-kept:invisible data-kept:pointer-events-none data-kept:[content-visibility:hidden]"
      viewportProps={{
        "data-timeline-viewport": "",
        "data-kept": props.kept ? "" : undefined,
        "data-away": away() ? "" : undefined,
        "data-ready": ready() ? "" : undefined,
        inert: props.kept,
        "aria-hidden": props.kept ? "true" : undefined,
        onContextMenu: openLinkMenu,
        onScroll,
        onWheel: (e) => void (e.deltaY < 0 && takeOver()),
        onPointerDown: press,
        onTouchStart: press,
      }}
    >
      <Skeleton
        fill
        id={`transcript:${props.sessionId}`}
        label="Loading messages"
        loading={props.state?.phase === "loading" && items().length === 0}
        sample={() => <div data-timeline-column="" data-motion="" class="mx-auto flex min-h-full w-[calc(100%-40px)] max-w-(--chat-content-max-width) flex-col justify-end gap-3 pt-[84px] pb-[max(112px,calc(var(--composer-reserve,112px)+var(--followup-reserve,0px)+16px))] transition-opacity duration-150 ease-out starting:opacity-0 in-data-narrow:px-3">{SAMPLE.map((item) => view(() => item))}</div>}
      >
        <div ref={column} data-timeline-column="" data-motion="" class="mx-auto flex min-h-full w-[calc(100%-40px)] max-w-(--chat-content-max-width) flex-col justify-end gap-3 pt-[84px] pb-[max(112px,calc(var(--composer-reserve,112px)+var(--followup-reserve,0px)+16px))] transition-opacity duration-150 ease-out starting:opacity-0 in-data-narrow:px-3">
          <TimelineRowCtx value={rowCtx}>
            <For each={shown()} keyed={(entry) => entry.key}>
              {(entry) => (
                <Show when={"row" in entry() ? (entry() as { row: MessagesTimelineRow }).row : undefined} fallback={view(() => (entry() as { item: Item }).item)}>
                  {(row) => <TimelineRowContent row={row()} />}
                </Show>
              )}
            </For>
          </TimelineRowCtx>
        </div>
      </Skeleton>
    </ScrollArea>
    </div>
    {/* The edge fades are a painted overlay, not a mask on the scroller: a mask made every scrolled frame repaint and re-layerize the whole chat. The tail above the composer shows only while there is more chat below. */}
    <div class={"pointer-events-none absolute inset-0 [contain:strict]" + (props.kept ? " hidden" : "")} aria-hidden="true">
      <div class="absolute inset-x-0 top-0 h-[120px] bg-[linear-gradient(to_bottom,var(--background)_52px,transparent)]" />
      <div class="absolute inset-x-0 bottom-0 h-[calc(var(--composer-reserve,48px)+1px)] bg-background" />
      <div class={"absolute inset-x-0 bottom-[var(--composer-reserve,48px)] h-[28px] bg-[linear-gradient(to_top,var(--background),transparent)] transition-opacity duration-200 ease-out " + (away() ? "opacity-100" : "opacity-0")} />
    </div>
    <ScrollPill ref={(el) => (jump = el)} shown={away()} count={unseen()} onClick={() => toEnd(true)} />
    <ReplyActions sessionId={props.sessionId} scroller={() => scroller} text={(ref) => refs().get(ref)} />
    <LinkMenu />
    <ChipCard />
    </>
  )
}
