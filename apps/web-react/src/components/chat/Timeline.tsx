import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { Square } from "lucide-react"
import { m, msg } from "@tock/client/i18n"
import type { OrchestrationV2TurnItem, RunId } from "@tock/client/contracts/index"
import type { ThreadPendingApproval } from "@tock/client/state/threadRequests"
import {
  workEntryDisplayIndicatesToolFailure,
  workEntrySignalsSevereFailure,
  workLogEntryIsToolLike,
  type WorkLogEntry,
} from "@tock/client/timeline/session-logic"
import {
  liveWorkEntryLabel,
  resolveWorkGroupScrollIndex,
  shouldFollowWorkGroupAppend,
  workEntryDisplayLabel,
  workEntryIsVisibleInGroup,
  workEntryReadOutput,
  type MessagesTimelineRow,
  type WorkGroupScrollAnchor,
} from "@tock/client/timeline/MessagesTimeline.logic"
import { resolveWorkGroupScrollAnchor } from "@tock/client/timeline/scrollAnchor"
import {
  buildToolCallExpandedBody,
  sliceThoughtPreviewSource,
  thoughtPreviewMarkdown,
  toolGroupSummaryIconName,
  workEntryIconName,
  workEntryRawCommand,
  workToneIcon,
} from "@tock/client/timeline/TimelineWorkEntryRow.logic"
import type { WorkEntryIconName } from "@tock/client/timeline/TimelineToolActivityIcon"
import type { MarkdownExtensions } from "@tock/client/timeline/markdown/wordsHast"
import { liveThoughtLine, toolGroupAction } from "@tock/client/work-log/presentation"
import {
  isJsonToolText,
  toolCallLines,
  turnItemHasDetail,
  turnItemOutputText,
} from "@tock/client/work-log/itemDetail"
import { presentToolText } from "@tock/client/tock/toolText"
import { toolOutputImages } from "@tock/client/shared/toolOutput"
import { claudeSkillInvocation, isJavaScriptReplTool } from "@tock/client/shared/toolActivity"
import { formatDuration } from "@tock/client/shared/orchestrationTimingCopy"
import type { OrbState } from "thinking-orbs/engine"
import { MiddleTruncate } from "~/components/ui/middle-truncate"
import { getVirtualizedScrollFadeClassName } from "~/components/ui/scroll-area"
import { behavior } from "~/lib/behavior"
import { highlightCode, SUGAR_HIGH } from "~/lib/code-highlight"
import { morphWidth } from "~/lib/motion"
import { cn } from "~/lib/utils"
import { observeVisibleAnimation } from "~/lib/visibleAnimation"
import { ThinkingOrb } from "./ThinkingOrb"
import {
  ChevronRightIcon,
  CircleAlertIcon,
  failedToolIconClassName,
  TimelineRowTimestamp,
  ToolActivityIconView,
  toolIconAcceptsTint,
  WorkLogBlock,
  WorkLogButton,
  WorkLogDetails,
  WorkLogList,
  WorkLogRow,
  XIcon,
  type LineProps,
} from "./TimelineWorkLog"

/**
 * t3code's timeline rows (ported verbatim from apps/web/src/components/chat/timeline.tsx)
 * in React 19, preserving exact DOM structure, class strings, data attributes, and @tock/client logic.
 */

export type TimelineRow = MessagesTimelineRow
type Row<K extends TimelineRow["kind"]> = Extract<TimelineRow, { kind: K }>

export interface TimelineMarkdownProps {
  readonly text: string
  readonly inline?: boolean
  readonly streaming?: boolean
  readonly streamingId?: string
  readonly lineBreaks?: boolean
  readonly className?: string
  readonly extensions?: MarkdownExtensions
}

/** What a row reads from the timeline around it: t3code's TimelineRowCtx and TimelineRowActivityCtx. */
export interface TimelineRowContextValue {
  readonly sessionId: string
  readonly workspaceRoot: string | undefined
  readonly isWorking: boolean
  readonly hasLiveWork: boolean
  /** A step chip is live: the Thinking chip beside it holds still, so one chip shimmers. */
  readonly hasLiveStep: boolean
  readonly activeTurnStartedAt: string | null
  readonly latestRunId: RunId | null
  readonly liveAnswerPreview: string | null
  readonly pendingApprovals: ReadonlyMap<string, ThreadPendingApproval>
  readonly workGroupViewState: WorkGroupViewState
  readonly onToggleWorkGroup: (groupId: string, rowId: string) => void
  readonly onToggleTurnFold: (runId: RunId) => void
  readonly onToggleAttemptFold?: (attemptId: string) => void
  readonly onToggleWorkEntry: (entryId: string, collapsed: boolean) => void
  readonly Markdown: (props: TimelineMarkdownProps) => ReactNode
  readonly renderMessage: (row: Row<"message">) => ReactNode
  readonly renderAssistantMeta: (row: Row<"assistant-meta">) => ReactNode
  readonly renderProposedPlan?: (row: Row<"proposed-plan">) => ReactNode
  readonly renderHtmlRender?: (row: Row<"html-render">) => ReactNode
  readonly renderSentMessage?: (row: Row<"sent-message">) => ReactNode
  readonly renderSecretRequest?: (
    item: Extract<OrchestrationV2TurnItem, { type: "secret_request" }>,
  ) => ReactNode
}

export interface WorkGroupViewState {
  readonly scrollPositions: Map<string, WorkGroupScrollAnchor>
  readonly expandedEntries: Set<string>
}

export const TimelineRowCtx = createContext<TimelineRowContextValue | null>(null)

function useRowCtx(): TimelineRowContextValue {
  const ctx = useContext(TimelineRowCtx)
  if (!ctx) throw new Error("TimelineRowContent must be rendered inside TimelineRowCtx")
  return ctx
}

// ---- MessagesTimeline.tsx ----

const EVENT_CARDS = new Set(["secret_request", "run_interrupt_result"])

export function TimelineRowContent({ row }: { readonly row: TimelineRow }) {
  const ctx = useRowCtx()
  const suppressed = row.kind === "working" && ctx.hasLiveWork
  if (suppressed) return null

  const isWorkLogRow =
    row.kind === "work" ||
    row.kind === "work-live" ||
    row.kind === "work-toggle" ||
    row.kind === "thinking"

  const isExpandedToolGroupHeader =
    (row.kind === "work-toggle" || row.kind === "work-live" || row.kind === "thinking") &&
    row.expanded === true

  let padding: string | undefined
  if (!isWorkLogRow) {
    if (row.kind === "turn-fold" || row.kind === "working") {
      padding = "pb-1.5"
    } else if (row.kind === "message" && row.message.role === "assistant") {
      padding = row.groupedWithNext ? "pb-1" : "pb-4"
    } else if (row.kind === "message" && row.groupedWithNext) {
      padding = "pb-0.5"
    } else if (row.kind === "message") {
      padding = "pb-xl"
    } else if (row.kind === "event") {
      padding = EVENT_CARDS.has(row.projectedItem?.item.type ?? "") ? "pb-2" : undefined
    } else if (
      row.kind === "attempt-fold" ||
      row.kind === "viewed-images" ||
      row.kind === "html-render" ||
      row.kind === "sent-message"
    ) {
      padding = "pb-2"
    } else {
      padding = "pb-4"
    }
  }

  return (
    <div
      className={cn(
        "min-w-0 max-w-full",
        padding,
        row.kind === "message" && row.message.role === "assistant" ? "group/assistant" : null,
      )}
      data-timeline-row-id={row.id}
      data-timeline-row-kind={row.kind}
      data-message-id={row.kind === "message" ? row.message.id : undefined}
      data-message-role={row.kind === "message" ? row.message.role : undefined}
    >
      {isWorkLogRow && (
        <WorkLogBlock
          continues={row.continuesWorkLog}
          layout={
            row.kind === "work" && row.isExpandedToolGroup
              ? "group-content"
              : isExpandedToolGroupHeader
                ? "group-header"
                : "standalone"
          }
        >
          {row.kind === "work" && (
            <WorkGroupSection
              anchorKey={row.id}
              groupedEntries={row.groupedEntries}
              isExpandedToolGroup={row.isExpandedToolGroup}
              displayLabel={row.displayLabel}
            />
          )}
          {row.kind === "work-live" && <LiveWorkEntryTimelineRow row={row} />}
          {row.kind === "work-toggle" && <WorkGroupToggleTimelineRow row={row} />}
          {row.kind === "thinking" && <ThinkingTimelineRow row={row} />}
        </WorkLogBlock>
      )}
      {row.kind === "turn-fold" && <TurnFoldTimelineRow row={row} />}
      {row.kind === "attempt-fold" && <AttemptFoldTimelineRow row={row} />}
      {row.kind === "message" && ctx.renderMessage(row)}
      {row.kind === "working" && <WorkingTimelineRow row={row} />}
      {row.kind === "event" && <V2EventTimelineRow row={row} />}
      {row.kind === "assistant-meta" && ctx.renderAssistantMeta(row)}
      {row.kind === "proposed-plan" && ctx.renderProposedPlan?.(row)}
      {row.kind === "html-render" && ctx.renderHtmlRender?.(row)}
      {row.kind === "sent-message" && ctx.renderSentMessage?.(row)}
    </div>
  )
}

function toolOrbState(iconName: WorkEntryIconName | undefined): OrbState {
  switch (iconName) {
    case "terminal":
    case "wrench":
    case "hammer":
    case "code":
      return "solving"
    case "search":
    case "globe":
    case "browser":
      return "searching"
    case "eye":
      return "listening"
    case "square-pen":
      return "composing"
    case "brain":
      return "working"
    default:
      return "working"
  }
}

function ExpandChipIcon() {
  return (
    <svg
      className="size-3.5 text-muted transition-colors"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.5 2.5h4v4M13.5 2.5 9.25 6.75M6.5 13.5h-4v-4M2.5 13.5l4.25-4.25" />
    </svg>
  )
}

export function TurnFoldTimelineRow({ row }: { readonly row: Row<"turn-fold"> }) {
  const ctx = useRowCtx()
  const match = /^(Worked for)\s+(.+)$/i.exec(row.label.trim())
  const lead = match ? match[1]! : row.label
  const time = match ? match[2]! : ""

  return (
    <div className="group/timeline-row flex items-center gap-2 pb-1 pt-0.5">
      <button
        type="button"
        aria-expanded={row.expanded}
        data-scroll-anchor-ignore=""
        onClick={() => ctx.onToggleTurnFold(row.runId)}
        className="tk-chip tk-chip-done focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent"
      >
        <span className="tk-wl">{lead}</span>
        {time && <span className="tk-clk">{time}</span>}
        <ChevronRightIcon
          className={cn(
            "size-3 text-muted transition-transform duration-snap ease-in-out",
            row.expanded && "rotate-90",
          )}
        />
      </button>
    </div>
  )
}

function AttemptFoldTimelineRow({ row }: { readonly row: Row<"attempt-fold"> }) {
  const ctx = useRowCtx()
  return (
    <div>
      <button
        type="button"
        aria-expanded={row.expanded}
        data-scroll-anchor-ignore=""
        data-superseded-attempt-id={row.attemptId}
        onClick={() => ctx.onToggleAttemptFold?.(row.attemptId)}
        className="flex w-full cursor-pointer select-none items-center gap-2 rounded-md bg-neutral px-2.5 py-2 text-left transition-colors hover:bg-fill-ghost-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent"
      >
        <ChevronRightIcon
          className={cn(
            "size-3.5 shrink-0 text-secondary transition-transform duration-snap ease-in-out",
            row.expanded && "rotate-90",
          )}
        />
        <span className="min-w-0 truncate text-caption font-medium text-primary">{row.label}</span>
        <span className="shrink-0 text-2xs text-secondary">Cut off by a steer</span>
      </button>
    </div>
  )
}

// ---- TimelineV2EventRow.tsx / V2LifecycleRow.tsx / TimelineSystemDivider.tsx ----

function V2EventTimelineRow({ row }: { readonly row: Row<"event"> }) {
  const ctx = useRowCtx()
  const item = row.projectedItem?.item
  if (!item) return null
  if (item.type === "secret_request") {
    return <>{ctx.renderSecretRequest?.(item) ?? null}</>
  }
  if (item.type === "run_interrupt_result") {
    return (
      <TimelineSystemDivider
        label={m(msg("Run interrupted"))}
        detail={item.message}
        icon={<Square className="size-3 shrink-0 self-center" aria-hidden="true" />}
        wrapDetail
      />
    )
  }
  return null
}

export function TimelineSystemDivider({
  label,
  detail,
  tone,
  icon,
  wrapDetail,
}: {
  readonly label: string
  readonly detail?: string | null
  readonly tone?: "neutral" | "danger"
  readonly icon?: ReactNode
  readonly wrapDetail?: boolean
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-2 py-2 text-2xs text-secondary",
        tone === "danger" && "text-danger",
      )}
    >
      <span aria-hidden="true" className="h-px flex-1 bg-line" />
      <span
        className={cn(
          "min-w-0 rounded-full px-2 py-1",
          wrapDetail ? "text-center" : "flex flex-wrap items-center justify-center gap-1.5",
        )}
      >
        <span
          className={cn(
            "inline-flex items-baseline gap-1.5 align-baseline font-medium",
            wrapDetail && "shrink-0 whitespace-nowrap",
          )}
        >
          {icon}
          {label}
        </span>
        {detail && (
          <span
            title={wrapDetail ? undefined : detail}
            className={cn(
              "min-w-0 opacity-70",
              wrapDetail ? "ml-1.5 wrap-anywhere whitespace-pre-wrap" : "inline-flex max-w-80 items-center truncate",
            )}
          >
            {"·\u00a0"}
            {detail}
          </span>
        )}
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-line" />
    </div>
  )
}

// ---- TimelineWorkGroupRows.tsx ----

export function WorkGroupSection({
  anchorKey,
  groupedEntries,
  isExpandedToolGroup,
  displayLabel,
}: {
  readonly anchorKey: string
  readonly groupedEntries: WorkLogEntry[]
  readonly isExpandedToolGroup: boolean
  readonly displayLabel?: string | undefined
}) {
  const nonEmptyEntries = useMemo(
    () => groupedEntries.filter((entry) => workEntryIsVisibleInGroup(entry, isExpandedToolGroup)),
    [groupedEntries, isExpandedToolGroup],
  )
  if (nonEmptyEntries.length === 0) return null

  if (isExpandedToolGroup && nonEmptyEntries.every((entry) => entry.itemType === "reasoning")) {
    return <ReasoningTraceContent entries={nonEmptyEntries} />
  }
  if (isExpandedToolGroup) {
    return <ExpandedWorkGroupEntries anchorKey={anchorKey} entries={nonEmptyEntries} />
  }
  return (
    <section aria-label={m(msg("Activity"))}>
      {nonEmptyEntries.map((workEntry) => (
        <WorkEntryLogRow key={workEntry.id} workEntry={workEntry} displayLabel={displayLabel} />
      ))}
    </section>
  )
}

/** t3code's compactWorkEntryHeight: one collapsed row. */
const COMPACT_WORK_ENTRY_HEIGHT = 24

function ExpandedWorkGroupEntries({
  anchorKey,
  entries,
}: {
  readonly anchorKey: string
  readonly entries: WorkLogEntry[]
}) {
  const ctx = useRowCtx()
  const viewState = ctx.workGroupViewState
  const regionRef = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const initialScrollIndexRef = useRef(
    resolveWorkGroupScrollIndex(entries, viewState.scrollPositions.get(anchorKey)),
  )
  const [expandedContentHeight, setExpandedContentHeight] = useState(0)
  const [fades, setFades] = useState({ top: false, bottom: false, viewportHeight: 0 })
  const fadesRef = useRef(fades)
  fadesRef.current = fades

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => COMPACT_WORK_ENTRY_HEIGHT,
    getItemKey: (index) => entries[index]?.id ?? index,
    overscan: 10,
    initialRect: { width: 640, height: 288 },
  })

  const positionAtIndex = useCallback(
    (index: number) => {
      if (index < 0 || index >= entries.length) return undefined
      return virtualizer.measurementsCache[index]?.start
    },
    [entries.length, virtualizer],
  )

  const updateScrollFades = useCallback(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const distanceFromEnd = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop
    const viewportHeight = scroller.clientHeight
    const top = scroller.scrollTop > 1
    const bottom = distanceFromEnd > 1
    setFades((previous) =>
      previous.top === top &&
      previous.bottom === bottom &&
      previous.viewportHeight === viewportHeight
        ? previous
        : { top, bottom, viewportHeight },
    )
  }, [])

  const handleScroll = useCallback(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const position = resolveWorkGroupScrollAnchor({
      data: entries,
      scroll: scroller.scrollTop,
      positionAtIndex,
    })
    if (position) {
      viewState.scrollPositions.set(anchorKey, {
        entryId: position.rowId,
        offset: position.offsetWithinRow,
      })
    }
    updateScrollFades()
  }, [anchorKey, entries, positionAtIndex, updateScrollFades, viewState.scrollPositions])

  const updateExpandedContentHeight = useCallback(() => {
    const region = regionRef.current
    let height = 0
    for (const entryId of viewState.expandedEntries) {
      const row = region?.querySelector<HTMLElement>(
        `[data-work-entry-id="${typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(entryId) : entryId}"]`,
      )
      if (!row) continue
      height += Math.max(0, row.offsetHeight - COMPACT_WORK_ENTRY_HEIGHT)
    }
    setExpandedContentHeight(height)
  }, [viewState.expandedEntries])

  useEffect(() => {
    const region = regionRef.current
    const scroller = scrollerRef.current
    if (!region || !scroller) return
    updateExpandedContentHeight()
    updateScrollFades()

    const initialScrollIndex = initialScrollIndexRef.current
    if (initialScrollIndex) {
      const applyRestored = () => {
        const rowTop = positionAtIndex(initialScrollIndex.index) ?? 0
        const target = Math.max(
          0,
          Math.min(rowTop - initialScrollIndex.viewOffset, scroller.scrollHeight - scroller.clientHeight),
        )
        scroller.scrollTop = target
      }
      applyRestored()
      requestAnimationFrame(() => {
        if (!scrollerRef.current) return
        const rowTop = positionAtIndex(initialScrollIndex.index) ?? 0
        const target = Math.max(
          0,
          Math.min(rowTop - initialScrollIndex.viewOffset, scroller.scrollHeight - scroller.clientHeight),
        )
        if (Math.abs(scroller.scrollTop - target) > 1) scroller.scrollTop = target
      })
    }

    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      updateExpandedContentHeight()
      updateScrollFades()
    })
    observer.observe(region)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [positionAtIndex, updateExpandedContentHeight, updateScrollFades])

  const previousEntriesRef = useRef(entries)
  useEffect(() => {
    updateExpandedContentHeight()
    const edge = fadesRef.current
    const follow =
      edge.viewportHeight > 0 &&
      shouldFollowWorkGroupAppend(previousEntriesRef.current, entries, edge.bottom ? Infinity : 0)
    previousEntriesRef.current = entries
    if (!follow) return
    const raf = requestAnimationFrame(() => {
      const scroller = scrollerRef.current
      if (!scroller) return
      scroller.scrollTop = scroller.scrollHeight
      updateScrollFades()
    })
    return () => cancelAnimationFrame(raf)
  }, [entries, updateExpandedContentHeight, updateScrollFades])

  const virtualItems = virtualizer.getVirtualItems()

  return (
    <WorkLogList>
      <div
        ref={scrollerRef}
        role="region"
        aria-label={m(msg("Tool calls"))}
        tabIndex={0}
        data-tool-group-scroll=""
        data-scrollable=""
        onScroll={handleScroll}
        className={cn(
          "scroll-py-6 overflow-x-hidden overflow-y-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent",
          getVirtualizedScrollFadeClassName(fades),
        )}
        style={{ maxHeight: `calc(min(18rem, 50dvh) + ${expandedContentHeight}px)` }}
      >
        <div
          ref={regionRef}
          className="relative w-full"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualItems.map((virtualRow) => {
            const entry = entries[virtualRow.index]
            if (!entry) return null
            return (
              <div
                key={entry.id}
                data-index={virtualRow.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full"
                style={{ transform: `translateY(${virtualRow.start}px)` }}
              >
                <WorkEntryLogRow workEntry={entry} />
              </div>
            )
          })}
        </div>
      </div>
    </WorkLogList>
  )
}

/** One quarter-second clock for every live timer, running only while one is mounted. */
let tickNowValue = Date.now()
let tickerTimer: ReturnType<typeof setInterval> | undefined
const tickerListeners = new Set<() => void>()

function subscribeTicker(listener: () => void): () => void {
  if (tickerListeners.size === 0) {
    tickNowValue = Date.now()
    tickerTimer = setInterval(() => {
      tickNowValue = Date.now()
      for (const l of tickerListeners) l()
    }, 250)
  }
  tickerListeners.add(listener)
  return () => {
    tickerListeners.delete(listener)
    if (tickerListeners.size === 0 && tickerTimer !== undefined) {
      clearInterval(tickerTimer)
      tickerTimer = undefined
    }
  }
}

const getTickNow = () => tickNowValue

function useTicker(): number {
  return useSyncExternalStore(subscribeTicker, getTickNow, getTickNow)
}

/** A chip label that shimmers while live; its loop runs only while it is on screen (--visible-animation-state). */
function Shim({
  live,
  className,
  children,
}: {
  readonly live: boolean
  readonly className?: string
  readonly children: ReactNode
}) {
  const ref = useRef<HTMLSpanElement | null>(null)
  useEffect(() => observeVisibleAnimation(ref.current), [])
  return (
    <span ref={ref} className={cn(className, live && "tk-shim")}>
      {children}
    </span>
  )
}

/** One typing dot, paused while off screen. */
function Dot() {
  const ref = useRef<HTMLElement | null>(null)
  useEffect(() => observeVisibleAnimation(ref.current), [])
  return <i ref={ref} />
}

function WorkingTimer({ createdAt }: { readonly createdAt: string }) {
  const now = useTicker()
  const startedAtMs = Date.parse(createdAt)
  let text = "0.0s"
  if (Number.isFinite(startedAtMs)) {
    const elapsedMs = Math.max(0, now - startedAtMs)
    text =
      elapsedMs < 60_000
        ? `${(elapsedMs / 1000).toFixed(1)}s`
        : formatDuration(Math.floor(elapsedMs / 1000) * 1_000, m)
  }
  return <span className="tk-clk inline-block min-w-[4ch] tabular-nums">{text}</span>
}

export function WorkingTimelineRow({ row }: { readonly row: Row<"working"> }) {
  const ctx = useRowCtx()
  const chipRef = useRef<HTMLSpanElement | null>(null)
  const [morphed, setMorphed] = useState(() =>
    row.createdAt ? Date.now() - Date.parse(row.createdAt) >= behavior.workingMorphMs : false,
  )

  useEffect(() => {
    if (morphed) return
    const t = setTimeout(() => {
      const prevWidth = chipRef.current?.getBoundingClientRect().width ?? 0
      setMorphed(true)
      requestAnimationFrame(() => morphWidth(chipRef.current, prevWidth))
    }, behavior.workingMorphMs)
    return () => clearTimeout(t)
  }, [morphed])

  if (ctx.hasLiveWork) return null

  return (
    <div className="tk-chips pb-1 pt-0.5">
      <span
        ref={chipRef}
        className={cn("tk-chip", morphed ? "tk-chip-live" : "tk-chip-typing")}
        role="status"
        aria-label={morphed ? undefined : m(msg("Working..."))}
      >
        {morphed ? (
          <span className="contents *:animate-fade-in">
            <ThinkingOrb state="working" size={20} />
            <Shim live className="tk-roll-in">
              {m(msg("Thinking"))}
            </Shim>
            {row.createdAt && <WorkingTimer createdAt={row.createdAt} />}
          </span>
        ) : (
          <>
            <Dot />
            <Dot />
            <Dot />
          </>
        )}
      </span>
    </div>
  )
}

export function ThinkingTimelineRow({ row }: { readonly row: Row<"thinking"> }) {
  const ctx = useRowCtx()
  const live = ctx.pendingApprovals.size === 0 && !ctx.hasLiveStep
  const label = row.label ?? ctx.liveAnswerPreview ?? m(msg("Thinking"))
  const chipRef = useRef<HTMLElement | null>(null)
  const lastWidthRef = useRef(0)

  useEffect(() => {
    const prev = lastWidthRef.current
    const raf = requestAnimationFrame(() => {
      if (chipRef.current) {
        lastWidthRef.current =
          prev > 0 ? morphWidth(chipRef.current, prev) : chipRef.current.getBoundingClientRect().width
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [label])

  const content = (
    <>
      {live && <ThinkingOrb state="working" size={20} />}
      {label && (
        <Shim key={label} live={live} className="tk-roll-in max-w-[320px] truncate">
          {label}
        </Shim>
      )}
      {live && ctx.activeTurnStartedAt && <WorkingTimer createdAt={ctx.activeTurnStartedAt} />}
    </>
  )

  return (
    <div className="tk-chips pb-1 pt-0.5">
      {row.groupId ? (
        <button
          ref={(el) => {
            chipRef.current = el
          }}
          type="button"
          className={cn(
            "tk-chip cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent",
            live ? "tk-chip-live" : "tk-chip-done",
          )}
          aria-expanded={row.expanded === true}
          onClick={() => ctx.onToggleWorkGroup(row.groupId!, row.id)}
        >
          {content}
        </button>
      ) : (
        <span
          ref={(el) => {
            chipRef.current = el
          }}
          className={cn("tk-chip", live ? "tk-chip-live" : "tk-chip-done")}
        >
          {content}
        </span>
      )}
    </div>
  )
}

/** Step chips seen live in this session: a remount or a return to the chat shows them in place instead of sliding again. */
const slidSteps = new Set<string>()
const rememberSlidStep = (id: string) => {
  slidSteps.add(id)
  if (slidSteps.size > 500) {
    const oldest = slidSteps.values().next().value
    if (oldest !== undefined) slidSteps.delete(oldest)
  }
}

export function LiveWorkEntryTimelineRow({ row }: { readonly row: Row<"work-live"> }) {
  const ctx = useRowCtx()
  const label = liveWorkEntryLabel(row.entry, ctx.workspaceRoot, row.active, m)
  const failed = workEntryDisplayIndicatesToolFailure(row.entry)
  const thoughtLine =
    row.thought && !row.expanded
      ? liveThoughtLine(sliceThoughtPreviewSource(row.thought.detail ?? ""))
      : ""
  const thoughtIsStatus = thoughtLine !== "" && row.entry === row.thought
  const orbState = toolOrbState(workEntryIconName(row.entry))
  const stepText = thoughtIsStatus
    ? row.active
      ? m(msg("Thinking"))
      : m(msg("Thought"))
    : label
  const stepLive = row.active && !failed
  const thoughtLive = row.active && thoughtIsStatus

  const isNewRef = useRef<boolean | null>(null)
  if (isNewRef.current === null) {
    isNewRef.current = row.active && !slidSteps.has(row.entry.id)
    rememberSlidStep(row.entry.id)
  }

  const stepChipRef = useRef<HTMLButtonElement | null>(null)
  const lastStepWidthRef = useRef(0)

  useEffect(() => {
    const prev = lastStepWidthRef.current
    const raf = requestAnimationFrame(() => {
      if (!stepChipRef.current) return
      lastStepWidthRef.current =
        prev > 0
          ? morphWidth(stepChipRef.current, prev)
          : stepChipRef.current.getBoundingClientRect().width
    })
    return () => cancelAnimationFrame(raf)
  }, [stepText])

  return (
    <div className="tk-chips pb-1 pt-0.5">
      <button
        type="button"
        aria-expanded={row.expanded}
        onClick={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
        className={cn("tk-chip", thoughtLive ? "tk-chip-live" : "tk-chip-done")}
      >
        {thoughtLive && <ThinkingOrb state="working" size={20} />}
        <Shim live={thoughtLive} className="max-w-[180px] truncate">
          {thoughtLine || m(msg("Thinking"))}
        </Shim>
        {row.active && ctx.activeTurnStartedAt && <WorkingTimer createdAt={ctx.activeTurnStartedAt} />}
      </button>
      {!thoughtIsStatus && (
        <button
          ref={(el) => {
            stepChipRef.current = el
            if (el && lastStepWidthRef.current === 0) {
              lastStepWidthRef.current = el.getBoundingClientRect().width
            }
          }}
          type="button"
          title={stepText}
          data-new={isNewRef.current ? "" : undefined}
          aria-label={failed ? m(msg("{label}, tool call failed", { label: stepText })) : stepText}
          aria-expanded={row.expanded}
          onClick={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
          className={cn(
            "tk-chip tk-chip-slide-in max-w-[360px]",
            stepLive ? "tk-chip-live" : "tk-chip-done",
          )}
        >
          {stepLive ? (
            <ThinkingOrb state={orbState} size={20} />
          ) : failed ? (
            <XIcon className={cn("size-3.5 shrink-0", failedToolIconClassName)} />
          ) : null}
          {stepText && <MiddleTruncate key={stepText} text={stepText} split="path" className="tk-roll-in" />}
          <ExpandChipIcon />
        </button>
      )}
    </div>
  )
}

export function WorkGroupToggleTimelineRow({ row }: { readonly row: Row<"work-toggle"> }) {
  const ctx = useRowCtx()
  return (
    <WorkLogButton
      aria-label={
        row.hasFailure ? m(msg("{label}, tool call failed", { label: row.summary })) : row.summary
      }
      aria-expanded={row.expanded}
      onClick={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
      icon={
        <ToolActivityIconView
          icon={row.toolIcon}
          fallbackName={row.toolSurface ?? toolGroupSummaryIconName(row.summaryKind)}
          className="size-4 shrink-0 stroke-2 text-secondary"
          muted
        />
      }
      label={<span className="block truncate">{row.summary}</span>}
      trailing={<TimelineRowTimestamp createdAt={row.createdAt} />}
    />
  )
}

// ---- TimelineWorkEntryRow.tsx ----

const toolCallExpandedBodyClassName =
  "max-h-64 cursor-text overflow-auto whitespace-pre-wrap break-words font-mono text-secondary text-(length:--font-size-code,var(--text-2xs)) select-text"

export function ReasoningTraceContent({ entries }: { readonly entries: ReadonlyArray<WorkLogEntry> }) {
  const ctx = useRowCtx()
  const isStreaming = (entry: WorkLogEntry) =>
    ctx.isWorking && entry.runId === ctx.latestRunId && entry.toolLifecycleStatus === "inProgress"

  return (
    <WorkLogDetails followLive={entries.some(isStreaming)}>
      {entries.map((entry) => (
        <div key={entry.id}>
          {ctx.Markdown({
            className: "text-primary",
            text: entry.detail ?? "",
            streaming: isStreaming(entry),
            streamingId: entry.id,
            lineBreaks: true,
          })}
        </div>
      ))}
    </WorkLogDetails>
  )
}

export function WorkEntryLogRow({
  workEntry,
  displayLabel,
}: {
  readonly workEntry: WorkLogEntry
  readonly displayLabel?: string | undefined
}) {
  const ctx = useRowCtx()
  const [expanded, setExpanded] = useState(() =>
    ctx.workGroupViewState.expandedEntries.has(workEntry.id),
  )

  const toggleExpanded = useCallback(() => {
    setExpanded((prev) => {
      const next = !prev
      ctx.onToggleWorkEntry(workEntry.id, !next)
      if (next) ctx.workGroupViewState.expandedEntries.add(workEntry.id)
      else ctx.workGroupViewState.expandedEntries.delete(workEntry.id)
      return next
    })
  }, [ctx, workEntry.id])

  const projectedItem = workEntry.projectedItem?.item
  const failureItem =
    projectedItem?.type === "error" && projectedItem.status === "failed"
      ? projectedItem
      : undefined

  if (failureItem) {
    const warning = failureItem.failure.class === "usage_limit"
    return (
      <WorkLogRow
        entryId={workEntry.id}
        itemType="error"
        visibility={workEntry.projectedItem?.visibility}
        wrapLabel
        icon={<CircleAlertIcon className={cn("size-4", warning ? "text-warning" : "text-danger")} />}
        label={
          <span className={cn("text-body font-medium", warning ? "text-warning" : "text-danger")}>
            {warning ? m(msg("Usage limit reached.")) : workEntry.label}
          </span>
        }
        trailing={<TimelineRowTimestamp createdAt={workEntry.createdAt} alwaysVisible />}
      >
        {!warning && (
          <p className="ms-7 whitespace-pre-wrap break-words py-1 text-body text-primary">
            {failureItem.failure.message}
          </p>
        )}
      </WorkLogRow>
    )
  }

  return (
    <WorkEntryDetailRow
      workEntry={workEntry}
      displayLabel={displayLabel}
      expanded={expanded}
      toggle={toggleExpanded}
    />
  )
}

export function WorkEntryDetailRow({
  workEntry,
  displayLabel,
  expanded,
  toggle,
}: {
  readonly workEntry: WorkLogEntry
  readonly displayLabel?: string | undefined
  readonly expanded: boolean
  readonly toggle: () => void
}) {
  const ctx = useRowCtx()
  const iconConfig = workToneIcon(workEntry.tone)
  const showWarningIndicator = workEntry.sourceActivityKind === "runtime.warning"
  const showFailedIndicator = !showWarningIndicator && workEntryDisplayIndicatesToolFailure(workEntry)
  const showDestructiveRowStyle =
    !showWarningIndicator &&
    showFailedIndicator &&
    (workEntrySignalsSevereFailure(workEntry) || !workLogEntryIsToolLike(workEntry))
  const entryIconName: WorkEntryIconName =
    showWarningIndicator || showDestructiveRowStyle ? "circle-alert" : workEntryIconName(workEntry)
  const entryToolIcon =
    showWarningIndicator || showDestructiveRowStyle
      ? undefined
      : (workEntry.toolIcon ?? workEntry.toolSource?.icon)
  const isReasoning = workEntry.itemType === "reasoning"
  const previewText =
    isReasoning && expanded
      ? workEntry.toolLifecycleStatus === "inProgress"
        ? m(msg("Thinking"))
        : m(msg("Thought"))
      : (displayLabel ?? workEntryDisplayLabel(workEntry, ctx.workspaceRoot, m))
  const payload = workEntry.structuredPayload
  const skill =
    payload?.type === "dynamic_tool" ? claudeSkillInvocation(payload.toolName, payload.input) : undefined
  const plainOutput =
    toolGroupAction(workEntry) === "read"
      ? workEntryReadOutput(workEntry, ctx.workspaceRoot)
      : skill
        ? (skill.args ?? null)
        : undefined
  const canExpand =
    previewText.trim().length > 0 ||
    (workEntry.itemType === "dynamic_tool" && workEntry.toolData !== undefined) ||
    Boolean(
      workEntryRawCommand(workEntry) ||
        workEntry.command?.trim() ||
        workEntry.detail?.trim() ||
        workEntry.changedFiles?.length,
    )
  const expandedBody =
    expanded && !isReasoning
      ? plainOutput !== undefined
        ? plainOutput && presentToolText(plainOutput)
        : buildToolCallExpandedBody(workEntry, ctx.workspaceRoot, previewText, null, m)
      : null
  const projected = workEntry.projectedItem
  const canExpandProjectedItem =
    plainOutput !== undefined
      ? Boolean(plainOutput)
      : projected === undefined
        ? canExpand
        : isReasoning
          ? Boolean(workEntry.detail?.trim())
          : turnItemHasDetail(projected.item)
  const iconWrapperClass = cn(
    "flex size-4 items-center justify-center",
    showWarningIndicator
      ? "text-warning"
      : showDestructiveRowStyle
        ? "text-danger"
        : showFailedIndicator
          ? failedToolIconClassName
          : workEntry.tone === "tool"
            ? "text-secondary"
            : iconConfig.className,
  )
  const headingClass = showWarningIndicator
    ? "font-medium text-warning"
    : showDestructiveRowStyle
      ? "font-medium text-danger"
      : workLogEntryIsToolLike(workEntry)
        ? "text-secondary"
        : "text-primary"
  const accessibleDisplayText = showFailedIndicator
    ? m(msg("{label}, tool call failed", { label: previewText }))
    : previewText
  const rowToggleProps: LineProps | undefined = canExpandProjectedItem
    ? {
        role: "button",
        tabIndex: 0,
        "aria-label": accessibleDisplayText,
        "aria-expanded": expanded,
        onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault()
            toggle()
          }
        },
      }
    : undefined

  return (
    <WorkLogRow
      entryId={workEntry.id}
      itemType={workEntry.projectedItem?.item.type}
      visibility={workEntry.projectedItem?.visibility}
      onClick={canExpandProjectedItem ? toggle : undefined}
      toggle={rowToggleProps}
      wrapLabel={expanded}
      icon={
        <span
          className={iconWrapperClass}
          role={showFailedIndicator ? "img" : undefined}
          aria-label={showFailedIndicator ? m(msg("Tool call failed")) : undefined}
        >
          <ToolActivityIconView
            icon={entryToolIcon}
            fallbackName={entryIconName}
            className="block size-4 shrink-0 stroke-2"
            muted
          />
        </span>
      }
      label={
        <div className="min-w-0 flex-1 overflow-hidden">
          <p className="flex w-full min-w-0 items-baseline gap-1.5 text-body">
            <span
              className={cn(
                "min-w-0 flex-1",
                expanded ? "whitespace-pre-wrap break-words" : "truncate",
                headingClass,
              )}
            >
              {isReasoning && !expanded
                ? ctx.Markdown({
                    inline: true,
                    text: sliceThoughtPreviewSource(workEntry.detail ?? previewText),
                    extensions:
                      workEntry.toolLifecycleStatus === "inProgress"
                        ? thoughtPreviewMarkdown(m(msg("Thinking")))
                        : thoughtPreviewMarkdown(m(msg("Thought"))),
                  })
                : previewText}
            </span>
          </p>
        </div>
      }
      trailing={
        <>
          <TimelineRowTimestamp createdAt={workEntry.createdAt} />
          {showFailedIndicator && !showDestructiveRowStyle && !toolIconAcceptsTint(entryToolIcon) && (
            <XIcon className={cn("size-3 shrink-0", failedToolIconClassName)} />
          )}
          {canExpandProjectedItem && (
            <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
              <ChevronRightIcon
                className={cn(
                  "size-3 shrink-0 text-secondary opacity-70 transition-transform duration-snap ease-in-out",
                  expanded && "rotate-90",
                )}
              />
            </span>
          )}
        </>
      }
    >
      {expanded && isReasoning && <ReasoningTraceContent entries={[workEntry]} />}
      {expanded &&
        !isReasoning &&
        canExpandProjectedItem &&
        (expandedBody || (workEntry.projectedItem && plainOutput === undefined)) && (
          <WorkLogDetails kind="panel">
            {workEntry.projectedItem && plainOutput === undefined ? (
              <V2ItemInspector item={workEntry.projectedItem.item} />
            ) : (
              <pre data-scrollable="" className={toolCallExpandedBodyClassName}>
                {expandedBody}
              </pre>
            )}
          </WorkLogDetails>
        )}
    </WorkLogRow>
  )
}

// ---- V2ItemInspector.tsx (the item types Tock records) ----

const monoClassName =
  "font-mono text-(length:--font-size-code,var(--text-2xs)) leading-relaxed whitespace-pre-wrap break-words select-text"

/** t3code's SyntaxTokens: highlights code with sugar-high in t3code's dark/light code theme colours (SUGAR_HIGH). */
export function SyntaxTokens({
  text,
  language,
}: {
  readonly text: string
  readonly language: "json" | "typescript" | "html"
}) {
  const html = useMemo(() => highlightCode(text, language), [text, language])
  return <span className={SUGAR_HIGH} dangerouslySetInnerHTML={{ __html: html }} />
}

function StructuredValue({
  value,
  highlightJson,
  language,
}: {
  readonly value: unknown
  readonly highlightJson?: boolean
  readonly language?: "typescript" | "html" | "json"
}) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2)
  if (!text) return null
  const resolvedLanguage = language ?? (highlightJson && isJsonToolText(text) ? "json" : undefined)
  return (
    <pre className={cn("max-h-80 overflow-auto text-secondary", monoClassName)}>
      {resolvedLanguage ? <SyntaxTokens text={text} language={resolvedLanguage} /> : text}
    </pre>
  )
}

/** Tock's tool results carry their images inline, so t3code's asset fetch is the data URL itself. */
function ToolOutputImages({ item }: { readonly item: OrchestrationV2TurnItem }) {
  const images =
    item.type === "dynamic_tool"
      ? toolOutputImages(item.output).filter((image) => Boolean(image.data))
      : []
  if (images.length === 0) return null
  return (
    <>
      {images.map((image, idx) => (
        <img
          key={idx}
          src={`data:${image.mimeType};base64,${image.data}`}
          alt="Tool output image"
          loading="lazy"
          decoding="async"
          className="block h-auto min-h-16 max-h-64 max-w-full rounded-md object-contain object-left"
        />
      ))}
    </>
  )
}

/** t3code's ToolOutput: Tock's items hold their whole output (turnItemNeedsDetailFetch is false). */
export function ToolOutput({ item }: { readonly item: OrchestrationV2TurnItem }) {
  const output = turnItemOutputText(item)
  if (!output) return null
  return <StructuredValue value={presentToolText(output)} highlightJson />
}

/** Tock's codemode runs JavaScript, as t3code's js and node_repl.js tools do. */
const CODEMODE_TOOL = "codemode"

export function ToolCallBody({
  item,
}: {
  readonly item: Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>
}) {
  const call = toolCallLines({ args: item.input })
  return (
    <div className={cn("space-y-1.5", monoClassName)}>
      <ToolOutputImages item={item} />
      {call.args && (
        <div className="text-primary">
          {call.args.map((arg, index) => (
            <div key={`${arg[0]}-${index}`}>
              <span className="text-secondary">{arg[0]} </span>
              {arg[0] === "html" ? (
                <StructuredValue value={arg[1]} language="html" />
              ) : arg[0] === "code" &&
                (isJavaScriptReplTool(item.toolName) || item.toolName === CODEMODE_TOOL) ? (
                <StructuredValue value={arg[1]} language="typescript" />
              ) : isJsonToolText(arg[1]) ? (
                <StructuredValue value={arg[1]} language="json" />
              ) : (
                arg[1]
              )}
            </div>
          ))}
        </div>
      )}
      {call.argsText && <StructuredValue value={call.argsText} highlightJson />}
      <ToolOutput item={item} />
    </div>
  )
}

/** t3code's ToolCallBody for a command: the command (Tock's run tools carry their code under it), its output, and a non-zero exit. */
function CommandCallBody({
  item,
}: {
  readonly item: Extract<OrchestrationV2TurnItem, { type: "command_execution" }>
}) {
  return (
    <div className={cn("space-y-1.5", monoClassName)}>
      <StructuredValue value={item.input} language="typescript" />
      {item.output && <StructuredValue value={presentToolText(item.output)} highlightJson />}
      {item.exitCode !== undefined && item.exitCode !== 0 && (
        <div className="text-danger">exit {item.exitCode}</div>
      )}
    </div>
  )
}

export function V2ItemInspector({ item }: { readonly item: OrchestrationV2TurnItem }) {
  return (
    <div className="space-y-2 text-caption" data-v2-item-inspector={item.type}>
      {item.type === "dynamic_tool" && <ToolCallBody item={item} />}
      {item.type === "command_execution" && <CommandCallBody item={item} />}
      {item.type === "file_change" && (
        <div className={cn("space-y-1.5", monoClassName)}>
          <div className="text-primary">{item.fileName}</div>
          <StructuredValue value={item.newStr ?? ""} />
        </div>
      )}
      {item.type === "approval_request" && <StructuredValue value={item.prompt} />}
      {item.type === "user_input_request" && (
        <StructuredValue
          value={item.questions
            .map((question) =>
              [question.question, ...question.options.map((option) => `• ${option.label}`)].join("\n"),
            )
            .join("\n\n")}
        />
      )}
      {item.type === "error" && <StructuredValue value={item.failure.message} />}
    </div>
  )
}
