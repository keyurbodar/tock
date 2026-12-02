import type { JSX } from "@solidjs/web"
import { createContext, createEffect, createMemo, createSignal, For, Match, onCleanup, onSettled, Show, Switch, untrack, useContext } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { lazyModule } from "~/lib/lazy"
import { m } from "@tock/client/i18n"
import type { ProviderApprovalDecision, RunId, OrchestrationV2TurnItem, RuntimeRequestId } from "@tock/client/contracts/index"
import type { ApprovalTextPart, ThreadPendingApproval } from "@tock/client/state/threadRequests"
import { workEntryDisplayIndicatesToolFailure, workEntrySignalsSevereFailure, workLogEntryIsToolLike, type WorkLogEntry } from "@tock/client/timeline/session-logic"
import { liveWorkEntryLabel, resolveWorkGroupScrollIndex, shouldFollowWorkGroupAppend, workEntryDisplayLabel, workEntryIsVisibleInGroup, workEntryReadOutput, type MessagesTimelineRow, type WorkGroupScrollAnchor } from "@tock/client/timeline/MessagesTimeline.logic"
import { resolveWorkGroupScrollAnchor } from "@tock/client/timeline/scrollAnchor"
import { buildToolCallExpandedBody, sliceThoughtPreviewSource, thoughtPreviewMarkdown, toolGroupSummaryIconName, workEntryIconName, workEntryRawCommand, workToneIcon } from "@tock/client/timeline/TimelineWorkEntryRow.logic"
import type { WorkEntryIconName } from "@tock/client/timeline/TimelineToolActivityIcon"
import type { MarkdownExtensions } from "@tock/client/timeline/markdown/wordsHast"
import { liveThoughtLine, toolGroupAction } from "@tock/client/work-log/presentation"
import { isJsonToolText, toolCallLines, turnItemHasDetail, turnItemOutputText } from "@tock/client/work-log/itemDetail"
import { presentToolText } from "@tock/client/tock/toolText"
import { toolOutputImages } from "@tock/client/shared/toolOutput"
import { claudeSkillInvocation, isJavaScriptReplTool } from "@tock/client/shared/toolActivity"
import { formatDuration } from "@tock/client/shared/orchestrationTimingCopy"
import { msg } from "@tock/client/i18n"
import { InlineButton, Pressable } from "~/components/ui/button"
import { getVirtualizedScrollFadeClassName } from "~/components/ui/scroll-area"
import { markdownModule } from "./markdownRenderer"
import { cn } from "~/lib/utils"
import { observeVisibleAnimation, visibleAnimationRef } from "~/lib/visibleAnimation"
import {
  ActivityShimmerOverlay,
  ariaBool,
  ChevronRightIcon,
  CircleAlertIcon,
  failedToolIconClassName,
  TimelineRowTimestamp,
  toolIconAcceptsTint,
  ToolActivityIconView,
  WorkLogBlock,
  WorkLogButton,
  WorkLogDetails,
  WorkLogList,
  WorkLogRow,
  XIcon,
  type LineProps,
} from "./timeline-work-log"

/**
 * t3code's timeline rows (t3code:apps/web/src/components/chat/MessagesTimeline.tsx TimelineRowContent and
 * TurnFoldTimelineRow, TimelineWorkGroupRows.tsx, TimelineWorkEntryRow.tsx, V2ItemInspector.tsx ToolCallBody,
 * TimelineSystemDivider.tsx @f0a25747) in Solid, with t3code's structure and class strings and Tock's icons. Rows for things Tock has
 * no counterpart of (approvals, subagents, worktree setup, compaction, MCP apps, minimap, find) are not ported.
 */

export type TimelineRow = MessagesTimelineRow
type Row<K extends TimelineRow["kind"]> = Extract<TimelineRow, { kind: K }>

/** What a row reads from the timeline around it: t3code's TimelineRowCtx and TimelineRowActivityCtx, the parts Tock uses. */
export interface TimelineRowContextValue {
  readonly workspaceRoot: string | undefined
  readonly isWorking: boolean
  readonly latestRunId: RunId | null
  readonly liveAnswerPreview: string | null
  /** t3code's pendingApprovals: an approval waiting on the owner pauses the live rows and shows as its own row. */
  readonly pendingApprovals: ReadonlyMap<string, ThreadPendingApproval>
  readonly respondingRequestIds: ReadonlySet<string>
  readonly onRespondToApproval: (requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => void
  /** The card a Tock ask (a secret request) answers in, at its t3code row. */
  readonly renderAsk: (callId: string) => JSX.Element
  /** t3code's WorkGroupViewState: the entry each expanded group was left at, and the work entries the reader opened. */
  readonly workGroupViewState: WorkGroupViewState
  readonly onToggleWorkGroup: (groupId: string, rowId: string) => void
  readonly onToggleTurnFold: (runId: RunId) => void
  readonly onToggleAttemptFold?: (attemptId: string) => void
  /** t3code's onToggleWorkEntry: an entry opening or closing keeps its row still. */
  readonly onToggleWorkEntry: (entryId: string, collapsed: boolean) => void
  /** t3code's ChatMarkdown; the app supplies the renderer. */
  readonly Markdown: (props: { text: string; inline?: boolean; streaming?: boolean; streamingId?: string; lineBreaks?: boolean; class?: string; extensions?: MarkdownExtensions }) => JSX.Element
  /** Message rows are the app's own (bubbles, reactions, replies). */
  readonly renderMessage: (row: () => Row<"message">) => JSX.Element
  /** t3code's AssistantMetaTimelineRow: a response's actions and time below the tool rows that follow it. */
  readonly renderAssistantMeta: (row: () => Row<"assistant-meta">) => JSX.Element
}

export interface WorkGroupViewState {
  readonly scrollPositions: Map<string, WorkGroupScrollAnchor>
  readonly expandedEntries: Set<string>
}

export const TimelineRowCtx = createContext<TimelineRowContextValue>()
const useRowCtx = () => useContext(TimelineRowCtx)!

// ---- MessagesTimeline.tsx ----

export function TimelineRowContent(props: { row: TimelineRow }) {
  const row = () => props.row
  const isWorkLogRow = () => row().kind === "work" || row().kind === "work-live" || row().kind === "work-toggle" || row().kind === "thinking"
  const isExpandedToolGroupHeader = () => {
    const current = row()
    return (current.kind === "work-toggle" || current.kind === "work-live" || current.kind === "thinking") && current.expanded === true
  }
  const padding = () => {
    const current = row()
    if (isWorkLogRow()) return undefined
    if (current.kind === "turn-fold" || current.kind === "working") return "pb-1.5"
    if (current.kind === "message" && current.groupedWithNext) return "pb-1"
    if ((current.kind === "message" && current.message.role === "assistant" && !current.showAssistantMeta) || current.kind === "event" || current.kind === "attempt-fold" || current.kind === "viewed-images") return "pb-2"
    return "pb-4"
  }
  return (
    <div
      class={cn(padding(), row().kind === "message" && (row() as Row<"message">).message.role === "assistant" ? "group/assistant" : null)}
      data-timeline-row-id={row().id}
      data-timeline-row-kind={row().kind}
      data-message-id={row().kind === "message" ? (row() as Row<"message">).message.id : undefined}
      data-message-role={row().kind === "message" ? (row() as Row<"message">).message.role : undefined}
    >
      <Show when={isWorkLogRow()}>
        <WorkLogBlock continues={row().continuesWorkLog} layout={row().kind === "work" && (row() as Row<"work">).isExpandedToolGroup ? "group-content" : isExpandedToolGroupHeader() ? "group-header" : "standalone"}>
          <Switch>
            <Match when={row().kind === "work" && (row() as Row<"work">)}>
              {(work) => <WorkGroupSection anchorKey={work().id} groupedEntries={work().groupedEntries} isExpandedToolGroup={work().isExpandedToolGroup} displayLabel={work().displayLabel} />}
            </Match>
            <Match when={row().kind === "work-live" && (row() as Row<"work-live">)}>{(live) => <LiveWorkEntryTimelineRow row={live()} />}</Match>
            <Match when={row().kind === "work-toggle" && (row() as Row<"work-toggle">)}>{(toggle) => <WorkGroupToggleTimelineRow row={toggle()} />}</Match>
            <Match when={row().kind === "thinking" && (row() as Row<"thinking">)}>{(thinking) => <ThinkingTimelineRow row={thinking()} />}</Match>
          </Switch>
        </WorkLogBlock>
      </Show>
      <Switch>
        <Match when={row().kind === "turn-fold" && (row() as Row<"turn-fold">)}>{(fold) => <TurnFoldTimelineRow row={fold()} />}</Match>
        <Match when={row().kind === "attempt-fold" && (row() as Row<"attempt-fold">)}>{(fold) => <AttemptFoldTimelineRow row={fold()} />}</Match>
        <Match when={row().kind === "message" && (row() as Row<"message">)}>{(message) => useRowCtx().renderMessage(message)}</Match>
        <Match when={row().kind === "working" && (row() as Row<"working">)}>{(working) => <WorkingTimelineRow row={working()} />}</Match>
        <Match when={row().kind === "event" && (row() as Row<"event">)}>{(event) => <V2EventTimelineRow row={event()} />}</Match>
        <Match when={row().kind === "assistant-meta" && (row() as Row<"assistant-meta">)}>{(meta) => useRowCtx().renderAssistantMeta(meta)}</Match>
      </Switch>
    </div>
  )
}

function TurnFoldTimelineRow(props: { row: Row<"turn-fold"> }) {
  const ctx = useRowCtx()
  return (
    <div class="group/timeline-row border-b border-border/60 pb-2 pe-0.5 pt-1">
      <div class="relative flex items-center gap-1">
        <Pressable
          aria-expanded={ariaBool(props.row.expanded)}
          data-scroll-anchor-ignore=""
          onClick={() => ctx.onToggleTurnFold(props.row.runId)}
          class="flex cursor-pointer select-none items-center gap-1 rounded-md px-1 text-sm leading-relaxed text-muted-foreground tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
        >
          <span>{props.row.label}</span>
          <ChevronRightIcon class={cn("size-3.5 transition-transform duration-200", props.row.expanded && "rotate-90")} />
        </Pressable>
        <TimelineRowTimestamp createdAt={props.row.createdAt} class="ms-auto" />
      </div>
    </div>
  )
}

function AttemptFoldTimelineRow(props: { row: Row<"attempt-fold"> }) {
  const ctx = useRowCtx()
  return (
    <div>
      <Pressable
        aria-expanded={ariaBool(props.row.expanded)}
        data-scroll-anchor-ignore=""
        data-superseded-attempt-id={props.row.attemptId}
        onClick={() => ctx.onToggleAttemptFold?.(props.row.attemptId)}
        class="flex w-full cursor-pointer select-none items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2.5 py-2 text-left transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <ChevronRightIcon class={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200", props.row.expanded && "rotate-90")} />
        <span class="text-xs font-medium text-foreground/80">{props.row.label}</span>
        <span class="text-2xs text-muted-foreground">Cut off by a steer</span>
      </Pressable>
    </div>
  )
}

// ---- TimelineV2EventRow.tsx / V2LifecycleRow.tsx / TimelineSystemDivider.tsx ----

function V2EventTimelineRow(props: { row: Row<"event"> }) {
  const ctx = useRowCtx()
  const item = () => props.row.projectedItem.item
  return (
    <Switch>
      <Match when={item().type === "run_interrupt_result" && (item() as Extract<OrchestrationV2TurnItem, { type: "run_interrupt_result" }>)}>
        {(result) => <TimelineSystemDivider label={m(msg("Run interrupted"))} detail={result().message} icon={<Icon name="stop" class="size-3 shrink-0 self-center" />} wrapDetail />}
      </Match>
      <Match when={item().type === "secret_request"}>{ctx.renderAsk(item().id)}</Match>
    </Switch>
  )
}

export function TimelineSystemDivider(props: { label: string; detail?: string | null; tone?: "neutral" | "danger"; icon?: JSX.Element; wrapDetail?: boolean }) {
  return (
    <div class={cn("flex min-w-0 items-center gap-2 py-2 text-2xs text-muted-foreground", props.tone === "danger" && "text-destructive")}>
      <span aria-hidden="true" class="h-px flex-1 bg-border/70" />
      <span class={cn("min-w-0 rounded-full px-2 py-1", props.wrapDetail ? "text-center" : "flex flex-wrap items-center justify-center gap-1.5")}>
        <span class={cn("inline-flex items-baseline gap-1.5 align-baseline font-medium", props.wrapDetail && "shrink-0 whitespace-nowrap")}>
          {props.icon}
          {props.label}
        </span>
        <Show when={props.detail}>
          <span class={cn("min-w-0 opacity-70", props.wrapDetail ? "ml-1.5 wrap-anywhere" : "inline-flex items-center", props.wrapDetail ? "whitespace-pre-wrap" : "max-w-80 truncate")}>
            {"·\u00a0"}
            {props.detail}
          </span>
        </Show>
      </span>
      <span aria-hidden="true" class="h-px flex-1 bg-border/70" />
    </div>
  )
}

// ---- TimelineWorkGroupRows.tsx ----

export function WorkGroupSection(props: { anchorKey: string; groupedEntries: WorkLogEntry[]; isExpandedToolGroup: boolean; displayLabel?: string | undefined }) {
  const ctx = useRowCtx()
  const nonEmptyEntries = createMemo(() =>
    props.groupedEntries.filter((entry) => {
      const item = entry.projectedItem?.item
      return (item?.type === "approval_request" && ctx.pendingApprovals.has(item.requestId)) || workEntryIsVisibleInGroup(entry, props.isExpandedToolGroup)
    }),
  )
  return (
    <Show when={nonEmptyEntries().length > 0}>
      <Switch>
        <Match when={props.isExpandedToolGroup && nonEmptyEntries().every((entry) => entry.itemType === "reasoning")}>
          <ReasoningTraceContent entries={nonEmptyEntries()} />
        </Match>
        <Match when={props.isExpandedToolGroup}>
          <ExpandedWorkGroupEntries anchorKey={props.anchorKey} entries={nonEmptyEntries()} />
        </Match>
        <Match when>
          <section aria-label={m(msg("Activity"))}>
            <For each={nonEmptyEntries()} keyed={(entry) => entry.id}>
              {(workEntry) => <WorkEntryLogRow workEntry={workEntry()} displayLabel={props.displayLabel} />}
            </For>
          </section>
        </Match>
      </Switch>
    </Show>
  )
}

/** t3code's compactWorkEntryHeight: one collapsed row. */
const COMPACT_WORK_ENTRY_HEIGHT = 24

/**
 * t3code's expanded work group (t3code:apps/web/src/components/chat/TimelineWorkGroupRows.tsx:190-345 @f0a25747): its rows
 * scroll inside a box capped at calc(min(18rem, 50dvh) + the opened rows' extra height), a row appended while the reader is
 * at the bottom keeps them there, and the entry the reader left at is restored when the group remounts. t3code virtualizes
 * the rows with LegendList; Tock's list is the plain scroller those measurements describe, and the row offsets come from the
 * rows it lays out instead of the virtualizer's sizes.
 */
function ExpandedWorkGroupEntries(props: { anchorKey: string; entries: WorkLogEntry[] }) {
  const ctx = useRowCtx()
  const viewState = ctx.workGroupViewState
  let region: HTMLDivElement | undefined
  let scroller: HTMLDivElement | undefined
  /** t3code's initialScrollIndex: the entry the reader was left at, when this group is remounting. */
  const initialScrollIndex = untrack(() => resolveWorkGroupScrollIndex(props.entries, viewState.scrollPositions.get(props.anchorKey)))
  /** t3code's expandedContentHeight: what opened entries add beyond one row each, so opening one grows the box instead of scrolling it. */
  const [expandedContentHeight, setExpandedContentHeight] = createSignal(0)
  const [fades, setFades] = createSignal({ top: false, bottom: false, viewportHeight: 0 })

  const rows = () => [...(region?.querySelectorAll<HTMLElement>(":scope > [data-work-entry-id]") ?? [])]
  const positionAtIndex = (index: number) => {
    const all = rows()
    if (index >= all.length) return undefined
    let top = 0
    for (let i = 0; i < index; i++) top += all[i]!.offsetHeight
    return top
  }

  const updateScrollFades = () => {
    if (!scroller) return
    const distanceFromEnd = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop
    const viewportHeight = scroller.clientHeight
    const top = scroller.scrollTop > 1
    const bottom = distanceFromEnd > 1
    setFades((previous) => (previous.top === top && previous.bottom === bottom && previous.viewportHeight === viewportHeight ? previous : { top, bottom, viewportHeight }))
  }

  const handleScroll = () => {
    if (!scroller) return
    const position = resolveWorkGroupScrollAnchor({ data: props.entries, scroll: scroller.scrollTop, positionAtIndex })
    if (position) viewState.scrollPositions.set(props.anchorKey, { entryId: position.rowId, offset: position.offsetWithinRow })
    updateScrollFades()
  }

  const updateExpandedContentHeight = () => {
    let height = 0
    for (const entryId of viewState.expandedEntries) {
      const row = region?.querySelector<HTMLElement>(`:scope > [data-work-entry-id="${CSS.escape(entryId)}"]`)
      if (!row) continue
      height += Math.max(0, row.offsetHeight - COMPACT_WORK_ENTRY_HEIGHT)
    }
    setExpandedContentHeight(height)
  }

  const restoredOffset = () => {
    if (!initialScrollIndex || !scroller) return 0
    const rowTop = positionAtIndex(initialScrollIndex.index) ?? 0
    return Math.max(0, Math.min(rowTop - initialScrollIndex.viewOffset, scroller.scrollHeight - scroller.clientHeight))
  }

  /** t3code's handleLoad: bootstrap can report the restored target before the DOM has applied it, so it is reconciled once. */
  const handleLoad = () => {
    if (!initialScrollIndex || !scroller) return
    scroller.scrollTop = restoredOffset()
    requestAnimationFrame(() => {
      if (!initialScrollIndex || !scroller) return
      const offset = restoredOffset()
      if (Math.abs(scroller.scrollTop - offset) > 1) scroller.scrollTop = offset
    })
  }

  onSettled(() => {
    if (!region || !scroller) return
    updateExpandedContentHeight()
    updateScrollFades()
    handleLoad()
    const observer = new ResizeObserver(() => {
      updateExpandedContentHeight()
      updateScrollFades()
    })
    observer.observe(region)
    observer.observe(scroller)
    return () => observer.disconnect()
  })

  // A row appended while the reader is at the group's bottom keeps them there; a reader scrolled up stays put.
  // t3code captures the pre-change edge once per incoming array (TimelineWorkGroupRows.tsx:206-224); the edge here is the
  // last scroll the box reported, before this array's layout metrics arrive.
  let previousEntries = untrack(() => props.entries)
  createEffect(
    () => props.entries,
    (entries) => {
      updateExpandedContentHeight()
      const edge = untrack(fades)
      const follow = edge.viewportHeight > 0 && shouldFollowWorkGroupAppend(previousEntries, entries, edge.bottom ? Infinity : 0)
      previousEntries = entries
      if (!follow) return
      requestAnimationFrame(() => {
        if (!scroller) return
        scroller.scrollTop = scroller.scrollHeight
        updateScrollFades()
      })
    },
  )

  return (
    <WorkLogList>
      <div
        ref={(el: HTMLDivElement) => (scroller = el)}
        role="region"
        aria-label={m(msg("Tool calls"))}
        tabindex={0}
        data-tool-group-scroll=""
        onScroll={handleScroll}
        class={cn(
          "scrollbar-gutter-stable scroll-py-6 overflow-x-hidden overflow-y-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          getVirtualizedScrollFadeClassName(fades()),
        )}
        style={{ "max-height": `calc(min(18rem, 50dvh) + ${expandedContentHeight()}px)` }}
      >
        <div ref={(el: HTMLDivElement) => (region = el)}>
          <For each={props.entries} keyed={(entry) => entry.id}>
            {(entry) => <WorkEntryLogRow workEntry={entry()} />}
          </For>
        </div>
      </div>
    </WorkLogList>
  )
}

function WorkingTimer(props: { createdAt: string }) {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))
  const text = () => {
    const startedAtMs = Date.parse(props.createdAt)
    if (!Number.isFinite(startedAtMs)) return m(msg("{seconds}s", { seconds: 0 }))
    const elapsedSeconds = Math.max(0, Math.floor((now() - startedAtMs) / 1000))
    return elapsedSeconds < 60 ? m(msg("{seconds}s", { seconds: elapsedSeconds })) : formatDuration(elapsedSeconds * 1_000, m)
  }
  return <span class="tabular-nums">{text()}</span>
}

export function WorkingTimelineRow(props: { row: Row<"working"> }) {
  const label = () => (
    <Show when={props.row.createdAt} fallback={m(msg("Working..."))}>
      {(createdAt) => (
        <>
          {m(msg("Working for"))} <WorkingTimer createdAt={createdAt()} />
        </>
      )}
    </Show>
  )
  return (
    <div class="border-b border-border/60 pb-2 pt-1">
      <div class="flex h-6 min-w-0 items-baseline gap-2 px-1 text-sm leading-relaxed text-muted-foreground tabular-nums">
        <span ref={visibleAnimationRef} class="relative shrink-0 overflow-hidden whitespace-nowrap">
          {label()}
          <ActivityShimmerOverlay>{label()}</ActivityShimmerOverlay>
        </span>
      </div>
    </div>
  )
}

export function ThinkingTimelineRow(props: { row: Row<"thinking"> }) {
  const ctx = useRowCtx()
  // A failed group keeps this disclosure while an approval waits, but nothing is thinking then.
  const live = () => ctx.pendingApprovals.size === 0
  const activity = () => <LiveActivityRow label={props.row.label ?? ctx.liveAnswerPreview ?? m(msg("Thinking"))} iconName="brain" active={live()} shimmer={live()} />
  return (
    <Show when={props.row.groupId} fallback={activity()}>
      {(groupId) => (
        <Pressable
          class="group/live-work flex min-h-6 w-full max-w-full cursor-pointer items-center rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          aria-expanded={ariaBool(props.row.expanded === true)}
          onClick={() => ctx.onToggleWorkGroup(groupId(), props.row.id)}
        >
          {activity()}
        </Pressable>
      )}
    </Show>
  )
}

function LiveActivityRow(props: { label: JSX.Element; iconName?: WorkEntryIconName; toolIcon?: WorkLogEntry["toolIcon"]; failed?: boolean; active?: boolean; shimmer?: boolean }) {
  const animated = () => props.active === true && props.failed !== true
  const showShimmer = () => animated() && props.shimmer === true
  const [host, setHost] = createSignal<HTMLDivElement | null>(null)
  createEffect(
    () => (animated() ? host() : null),
    (el) => {
      if (!el) return
      const stop = observeVisibleAnimation(el)
      if (stop) onCleanup(stop)
    },
  )
  return (
    <div ref={setHost} class="relative min-h-6 w-fit max-w-full min-w-0 overflow-hidden rounded-md text-sm leading-relaxed">
      <LiveActivityContent label={props.label} iconName={props.iconName} toolIcon={props.toolIcon} failed={props.failed} announceFailure={props.failed} active={animated() && props.shimmer !== true} />
      <Show when={showShimmer()}>
        <ActivityShimmerOverlay>
          <LiveActivityContent label={props.label} iconName={props.iconName} toolIcon={props.toolIcon} highlighted />
        </ActivityShimmerOverlay>
      </Show>
    </div>
  )
}

function LiveActivityContent(props: { label: JSX.Element; iconName: WorkEntryIconName | undefined; toolIcon?: WorkLogEntry["toolIcon"]; failed?: boolean; announceFailure?: boolean; active?: boolean; highlighted?: boolean }) {
  const showTrailingFailureMark = () => props.failed === true && props.iconName !== undefined && !toolIconAcceptsTint(props.toolIcon)
  return (
    <WorkLogRow
      icon={
        <Show when={props.iconName}>
          {(iconName) => (
            <span
              class={cn("flex size-4 items-center justify-center", props.failed ? failedToolIconClassName : props.highlighted ? "text-foreground" : "text-icon-muted")}
              role={props.announceFailure ? "img" : undefined}
              aria-label={props.announceFailure ? m(msg("Tool call failed")) : undefined}
            >
              <ToolActivityIconView icon={props.toolIcon} fallbackName={iconName()} class="block size-4 shrink-0 stroke-2" muted={!props.highlighted} />
            </span>
          )}
        </Show>
      }
      label={<span class={cn("block truncate", props.highlighted && "text-foreground", props.active && "live-tool-shine")}>{props.label}</span>}
      trailing={
        <Show when={showTrailingFailureMark()}>
          <XIcon class={cn("size-3 shrink-0", failedToolIconClassName)} />
        </Show>
      }
    />
  )
}

export function LiveWorkEntryTimelineRow(props: { row: Row<"work-live"> }) {
  const ctx = useRowCtx()
  const label = () => liveWorkEntryLabel(props.row.entry, ctx.workspaceRoot, props.row.active, m)
  const failed = () => workEntryDisplayIndicatesToolFailure(props.row.entry)
  const thoughtLine = () => (props.row.thought && !props.row.expanded ? liveThoughtLine(sliceThoughtPreviewSource(props.row.thought.detail ?? "")) : "")
  const thoughtIsStatus = () => thoughtLine() !== "" && props.row.entry === props.row.thought
  const pendingApproval = () => {
    const item = props.row.entry.projectedItem?.item
    return item?.type === "approval_request" ? ctx.pendingApprovals.get(item.requestId) : undefined
  }
  return (
    <Show when={pendingApproval()} fallback={
    <Pressable
      class={cn(
        "group/live-work flex w-full max-w-full cursor-pointer rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        thoughtLine() ? "flex-col items-start" : "min-h-6 items-center",
      )}
      aria-label={failed() ? m(msg("{label}, tool call failed", { label: (thoughtLine() ? thoughtLine() + " " : "") + label() })) : undefined}
      aria-expanded={ariaBool(props.row.expanded)}
      onClick={() => ctx.onToggleWorkGroup(props.row.groupId, props.row.id)}
    >
      <Show when={thoughtLine()}>
        <WorkLogRow
          icon={
            <span class="flex size-4 items-center justify-center text-icon-muted">
              <ToolActivityIconView icon={undefined} fallbackName="brain" class="block size-4 shrink-0 stroke-2" muted />
            </span>
          }
          label={
            <span class="line-clamp-4">
              <ctx.Markdown inline text={thoughtLine()} extensions={thoughtPreviewMarkdown(m(msg("Thought")))} />
            </span>
          }
          wrapLabel
        />
      </Show>
      <LiveActivityRow
        label={
          <Switch fallback={label()}>
            <Match when={thoughtIsStatus()}>{props.row.active ? m(msg("Thinking")) : m(msg("Thought"))}</Match>
            <Match when={props.row.entry.itemType === "reasoning"}>
              <ctx.Markdown inline text={sliceThoughtPreviewSource(props.row.entry.detail ?? label())} extensions={thoughtPreviewMarkdown(props.row.active ? m(msg("Thinking")) : m(msg("Thought")))} />
            </Match>
          </Switch>
        }
        iconName={workEntryIconName(props.row.entry)}
        toolIcon={props.row.entry.toolIcon ?? props.row.entry.toolSource?.icon}
        failed={failed()}
        active={props.row.active}
      />
    </Pressable>
    }>
      {(approval) => <TimelinePendingApprovalRow approval={approval()} />}
    </Show>
  )
}

export function WorkGroupToggleTimelineRow(props: { row: Row<"work-toggle"> }) {
  const ctx = useRowCtx()
  return (
    <WorkLogButton
      aria-label={props.row.hasFailure ? m(msg("{label}, tool call failed", { label: props.row.summary })) : props.row.summary}
      aria-expanded={props.row.expanded}
      onClick={() => ctx.onToggleWorkGroup(props.row.groupId, props.row.id)}
      icon={<ToolActivityIconView icon={props.row.toolIcon} fallbackName={props.row.toolSurface ?? toolGroupSummaryIconName(props.row.summaryKind)} class="size-4 shrink-0 stroke-2 text-icon-muted" muted />}
      label={<span class="block truncate">{props.row.summary}</span>}
      trailing={<TimelineRowTimestamp createdAt={props.row.createdAt} />}
    />
  )
}

// ---- TimelineWorkEntryRow.tsx ----

const toolCallExpandedBodyClassName = "max-h-64 cursor-text overflow-auto [scrollbar-width:thin] whitespace-pre-wrap break-words font-mono text-secondary-label text-(length:--font-size-code,var(--text-2xs)) leading-relaxed select-text"

export function ReasoningTraceContent(props: { entries: ReadonlyArray<WorkLogEntry> }) {
  const ctx = useRowCtx()
  const isStreaming = (entry: WorkLogEntry) => ctx.isWorking && entry.runId === ctx.latestRunId && entry.toolLifecycleStatus === "inProgress"
  return (
    <WorkLogDetails followLive={props.entries.some(isStreaming)}>
      <For each={props.entries} keyed={(entry) => entry.id}>
        {(entry) => <ctx.Markdown class="text-foreground" text={entry().detail ?? ""} streaming={isStreaming(entry())} streamingId={entry().id} lineBreaks />}
      </For>
    </WorkLogDetails>
  )
}

function WorkEntryLogRow(props: { workEntry: WorkLogEntry; displayLabel?: string | undefined }) {
  const ctx = useRowCtx()
  const entry = () => props.workEntry
  const [expanded, setExpanded] = createSignal(untrack(() => ctx.workGroupViewState.expandedEntries.has(props.workEntry.id)))
  const toggleExpanded = () => {
    const next = !expanded()
    ctx.onToggleWorkEntry(entry().id, !next)
    if (next) ctx.workGroupViewState.expandedEntries.add(entry().id)
    else ctx.workGroupViewState.expandedEntries.delete(entry().id)
    setExpanded(next)
  }
  const failureItem = () => {
    const item = entry().projectedItem?.item
    return item?.type === "error" && item.status === "failed" ? item : undefined
  }
  const pendingApproval = () => {
    const item = entry().projectedItem?.item
    return item?.type === "approval_request" ? ctx.pendingApprovals.get(item.requestId) : undefined
  }
  return (
    <Show when={!pendingApproval()} fallback={<TimelinePendingApprovalRow approval={pendingApproval()!} />}>
    <Show when={failureItem()} fallback={<WorkEntryDetailRow workEntry={entry()} displayLabel={props.displayLabel} expanded={expanded()} toggle={toggleExpanded} />}>
      {(failure) => {
        const warning = () => failure().failure.class === "usage_limit"
        return (
          <WorkLogRow
            itemType="error"
            visibility={entry().projectedItem?.visibility}
            wrapLabel
            icon={<CircleAlertIcon class={cn("size-4", warning() ? "text-warning" : "text-destructive")} />}
            label={<span class={cn("text-sm font-medium", warning() ? "text-warning" : "text-destructive")}>{warning() ? m(msg("Usage limit reached.")) : entry().label}</span>}
            trailing={<TimelineRowTimestamp createdAt={entry().createdAt} alwaysVisible />}
          >
            <Show when={!warning()}>
              <p class="ms-7 whitespace-pre-wrap break-words py-1 text-sm leading-relaxed text-foreground/80">{failure().failure.message}</p>
            </Show>
          </WorkLogRow>
        )
      }}
    </Show>
    </Show>
  )
}

// ---- TimelinePendingApprovalRow.tsx / ApprovalText.tsx / ComposerPendingApprovalActions.tsx (inline) ----

/** t3code's APPROVAL_PRESENTATION, for the request kind Tock's asks carry (permission). */
const APPROVAL_PRESENTATION = {
  permission: { icon: "wrench", label: "App permission approval", detailLabel: "Permission request" },
} satisfies Partial<Record<ThreadPendingApproval["requestKind"], { icon: WorkEntryIconName; label: string; detailLabel: string }>>

export function TimelinePendingApprovalRow(props: { approval: ThreadPendingApproval }) {
  const ctx = useRowCtx()
  const presentation = () => APPROVAL_PRESENTATION.permission
  const canRespond = () => props.approval.responseCapability === "live"
  return (
    <WorkLogRow
      role="group"
      aria-label={presentation().label}
      itemType="approval_request"
      wrapLabel
      icon={<ToolActivityIconView icon={undefined} fallbackName={presentation().icon} class="block size-4 shrink-0 stroke-2 text-icon-muted" muted />}
      label={<ApprovalText text={props.approval.detail || presentation().label} label={presentation().detailLabel} />}
    >
      <div class="ms-7.5 flex min-w-0 flex-col gap-1 pb-1 text-xs">
        <Show when={props.approval.appName}>{(appName) => <span class="text-muted-foreground wrap-anywhere">{appName()}</span>}</Show>
        <Show when={props.approval.reason}>{(reason) => <span class="text-muted-foreground select-text wrap-anywhere">{reason()}</span>}</Show>
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Show when={canRespond()} fallback={<span class="text-warning">Provider process is gone. Interrupt or restart the run to respond.</span>}>
            <span class="inline-flex items-center gap-1 text-warning">
              <Icon name="shield" aria-hidden="true" class="size-3 shrink-0" />
              Waiting for approval
            </span>
            <span aria-hidden="true" class="text-muted-foreground">
              ·
            </span>
            <For each={(props.approval.options ?? []).filter((option) => option.decision === "decline" || option.decision === "accept")}>
              {(option) => (
                <InlineButton
                  tone={option.decision === "accept" ? "default" : "muted"}
                  disabled={ctx.respondingRequestIds.has(props.approval.requestId)}
                  onClick={() => {
                    if (!ctx.respondingRequestIds.has(props.approval.requestId)) ctx.onRespondToApproval(props.approval.requestId, option.decision)
                  }}
                >
                  <span class="whitespace-normal">{option.label}</span>
                </InlineButton>
              )}
            </For>
          </Show>
        </div>
      </div>
    </WorkLogRow>
  )
}

/** approvalTextParts loads with the first approval; until then the text shows as it is. */
const [approvalText, setApprovalText] = createSignal<typeof import("@tock/client/state/threadRequests")>()
const loadApprovalText = lazyModule(() => import("@tock/client/state/threadRequests").then((module) => void setApprovalText(() => module)))

/** What an approval asks, as it will run: undrawn characters named, a long text shown as its beginning and its end. */
function ApprovalText(props: { text: string; label?: string; class?: string }) {
  const [clipped, setClipped] = createSignal(false)
  const [endClipped, setEndClipped] = createSignal(false)
  void loadApprovalText()
  const scan = createMemo(() => approvalText()?.approvalTextParts(props.text) ?? { parts: [{ text: props.text }], tail: [], hiddenLength: 0 })
  const cut = () => scan().hiddenLength > 0
  return (
    <>
      <ApprovalTextBox parts={scan().parts} label={props.label} class={props.class} detail={cut() ? "cut" : "complete"} onClipped={setClipped} />
      <Show
        when={cut()}
        fallback={
          <Show when={clipped()}>
            <span class="block font-sans text-xs text-warning-foreground">Scroll to read all of it.</span>
          </Show>
        }
      >
        <span class="block font-sans text-xs text-warning-foreground">
          {scan().hiddenLength === 1
            ? `… ${scan().hiddenLength.toLocaleString()} character in the middle is not shown. The text ends with:`
            : `… ${scan().hiddenLength.toLocaleString()} characters in the middle are not shown. The text ends with:`}
        </span>
        <ApprovalTextBox parts={scan().tail} class={props.class} detail="end" fromEnd onClipped={setEndClipped} />
        <Show when={clipped() || endClipped()}>
          <span class="block font-sans text-xs text-warning-foreground">Scroll each part to read all of it.</span>
        </Show>
      </Show>
    </>
  )
}

function ApprovalTextBox(props: { parts: ReadonlyArray<ApprovalTextPart>; label?: string | undefined; class?: string | undefined; detail: "complete" | "cut" | "end"; fromEnd?: boolean; onClipped: (clipped: boolean) => void }) {
  let box: HTMLElement | undefined
  onSettled(() => {
    if (!box) return
    const element = box
    if (props.fromEnd) element.scrollTop = element.scrollHeight
    const measure = () => props.onClipped(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  })
  return (
    <code
      ref={(el: HTMLElement) => (box = el)}
      aria-label={props.label}
      class={cn(
        "block max-h-40 min-w-0 overflow-auto whitespace-pre-wrap font-mono text-xs leading-5 text-foreground select-text! wrap-anywhere [scrollbar-width:thin] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        props.class,
      )}
      data-approval-detail={props.detail}
      tabindex={0}
    >
      <For each={props.parts}>{(part) => (part.named ? <span class="rounded-xs bg-warning-surface text-warning-foreground">{part.text}</span> : part.text)}</For>
    </code>
  )
}

function WorkEntryDetailRow(props: { workEntry: WorkLogEntry; displayLabel?: string | undefined; expanded: boolean; toggle: () => void }) {
  const ctx = useRowCtx()
  const workEntry = () => props.workEntry
  const iconConfig = () => workToneIcon(workEntry().tone)
  const showWarningIndicator = () => workEntry().sourceActivityKind === "runtime.warning"
  const showFailedIndicator = () => !showWarningIndicator() && workEntryDisplayIndicatesToolFailure(workEntry())
  const showDestructiveRowStyle = () => !showWarningIndicator() && showFailedIndicator() && (workEntrySignalsSevereFailure(workEntry()) || !workLogEntryIsToolLike(workEntry()))
  const entryIconName = (): WorkEntryIconName => (showWarningIndicator() || showDestructiveRowStyle() ? "circle-alert" : workEntryIconName(workEntry()))
  const entryToolIcon = () => (showWarningIndicator() || showDestructiveRowStyle() ? undefined : (workEntry().toolIcon ?? workEntry().toolSource?.icon))
  const isReasoning = () => workEntry().itemType === "reasoning"
  const previewText = () =>
    isReasoning() && props.expanded
      ? workEntry().toolLifecycleStatus === "inProgress"
        ? m(msg("Thinking"))
        : m(msg("Thought"))
      : (props.displayLabel ?? workEntryDisplayLabel(workEntry(), ctx.workspaceRoot, m))
  const payload = () => workEntry().structuredPayload
  const skill = () => {
    const item = payload()
    return item?.type === "dynamic_tool" ? claudeSkillInvocation(item.toolName, item.input) : undefined
  }
  const plainOutput = () => (toolGroupAction(workEntry()) === "read" ? workEntryReadOutput(workEntry(), ctx.workspaceRoot) : skill() ? (skill()!.args ?? null) : undefined)
  const canExpand = () =>
    previewText().trim().length > 0 ||
    (workEntry().itemType === "dynamic_tool" && workEntry().toolData !== undefined) ||
    Boolean(workEntryRawCommand(workEntry()) || workEntry().command?.trim() || workEntry().detail?.trim() || workEntry().changedFiles?.length)
  const expandedBody = () => (props.expanded && !isReasoning() ? (plainOutput() !== undefined ? (plainOutput() && presentToolText(plainOutput()!)) : buildToolCallExpandedBody(workEntry(), ctx.workspaceRoot, previewText(), null, m)) : null)
  const canExpandProjectedItem = () => {
    const projected = workEntry().projectedItem
    return plainOutput() !== undefined ? Boolean(plainOutput()) : projected === undefined ? canExpand() : isReasoning() ? Boolean(workEntry().detail?.trim()) : turnItemHasDetail(projected.item)
  }
  const iconWrapperClass = () =>
    cn(
      "flex size-4 items-center justify-center",
      showWarningIndicator() ? "text-warning" : showDestructiveRowStyle() ? "text-destructive" : showFailedIndicator() ? failedToolIconClassName : workEntry().tone === "tool" ? "text-icon-muted" : iconConfig().className,
    )
  const headingClass = () => (showWarningIndicator() ? "font-medium text-warning" : showDestructiveRowStyle() ? "font-medium text-destructive" : workLogEntryIsToolLike(workEntry()) ? "text-secondary-label" : "text-foreground/80")
  const accessibleDisplayText = () => (showFailedIndicator() ? m(msg("{label}, tool call failed", { label: previewText() })) : previewText())
  const rowToggleProps = (): LineProps | undefined =>
    canExpandProjectedItem()
      ? {
          role: "button",
          tabIndex: 0,
          "aria-label": accessibleDisplayText(),
          "aria-expanded": props.expanded,
          onKeyDown: (e: KeyboardEvent) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault()
              props.toggle()
            }
          },
        }
      : undefined
  return (
    <WorkLogRow
      entryId={workEntry().id}
      itemType={workEntry().projectedItem?.item.type}
      visibility={workEntry().projectedItem?.visibility}
      onClick={canExpandProjectedItem() ? props.toggle : undefined}
      toggle={rowToggleProps()}
      wrapLabel={props.expanded}
      icon={
        <span class={iconWrapperClass()} role={showFailedIndicator() ? "img" : undefined} aria-label={showFailedIndicator() ? m(msg("Tool call failed")) : undefined}>
          <ToolActivityIconView icon={entryToolIcon()} fallbackName={entryIconName()} class="block size-4 shrink-0 stroke-2" muted />
        </span>
      }
      label={
        <div class="min-w-0 flex-1 overflow-hidden">
          <p class="flex min-w-0 w-full items-baseline gap-1.5 text-sm leading-relaxed">
            <span class={cn("min-w-0 flex-1", props.expanded ? "whitespace-pre-wrap break-words" : "truncate", headingClass())}>
              <Show when={isReasoning() && !props.expanded} fallback={previewText()}>
                <ctx.Markdown
                  inline
                  text={sliceThoughtPreviewSource(workEntry().detail ?? previewText())}
                  extensions={workEntry().toolLifecycleStatus === "inProgress" ? thoughtPreviewMarkdown(m(msg("Thinking"))) : thoughtPreviewMarkdown(m(msg("Thought")))}
                />
              </Show>
            </span>
          </p>
        </div>
      }
      trailing={
        <>
          <TimelineRowTimestamp createdAt={workEntry().createdAt} />
          <Show when={showFailedIndicator() && !showDestructiveRowStyle() && !toolIconAcceptsTint(entryToolIcon())}>
            <XIcon class={cn("size-3 shrink-0", failedToolIconClassName)} />
          </Show>
          <Show when={canExpandProjectedItem()}>
            <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
              <ChevronRightIcon class={cn("size-3 shrink-0 text-icon-muted opacity-70 transition-transform duration-200", props.expanded && "rotate-90")} />
            </span>
          </Show>
        </>
      }
    >
      <Show when={props.expanded && isReasoning()}>
        <ReasoningTraceContent entries={[workEntry()]} />
      </Show>
      <Show when={props.expanded && !isReasoning() && canExpandProjectedItem() && (expandedBody() || (workEntry().projectedItem && plainOutput() === undefined))}>
        <WorkLogDetails kind="panel">
          <Show when={workEntry().projectedItem && plainOutput() === undefined ? workEntry().projectedItem!.item : undefined} fallback={<pre class={toolCallExpandedBodyClassName}>{expandedBody()}</pre>}>
            {(item) => <V2ItemInspector item={item()} />}
          </Show>
        </WorkLogDetails>
      </Show>
    </WorkLogRow>
  )
}

// ---- V2ItemInspector.tsx (the item types Tock records) ----

const monoClassName = "font-mono text-(length:--font-size-code,var(--text-2xs)) leading-relaxed whitespace-pre-wrap break-words select-text"

/** t3code's SyntaxTokens: the plain text shows until its highlighter has loaded (its Suspense fallback). Tock's highlighter is sugar-high in t3code's dark code theme colours (SUGAR_HIGH), loaded with the markdown chunk. */
function SyntaxTokens(props: { text: string; language: "json" | "typescript" | "html" }) {
  return (
    <Show when={markdownModule()} fallback={props.text}>
      {(module) => <span class={module().SUGAR_HIGH} innerHTML={module().highlightCode(props.text, props.language)} />}
    </Show>
  )
}

function StructuredValue(props: { value: unknown; highlightJson?: boolean; language?: "typescript" | "html" | "json" }) {
  const text = () => (typeof props.value === "string" ? props.value : JSON.stringify(props.value, null, 2))
  const language = () => props.language ?? (props.highlightJson && isJsonToolText(text()) ? "json" : undefined)
  return (
    <Show when={text()}>
      <pre class={cn("max-h-80 overflow-auto text-muted-foreground", monoClassName)}>
        <Show when={language()} fallback={text()}>
          {(lang) => <SyntaxTokens text={text()} language={lang()} />}
        </Show>
      </pre>
    </Show>
  )
}

/** Tock's tool results carry their images inline, so t3code's asset fetch is the data URL itself. */
function ToolOutputImages(props: { item: OrchestrationV2TurnItem }) {
  const images = () => (props.item.type === "dynamic_tool" ? toolOutputImages(props.item.output).filter((image) => image.data) : [])
  return (
    <For each={images()}>
      {(image) => <img src={`data:${image.mimeType};base64,${image.data}`} alt="Tool output image" loading="lazy" class="block h-auto max-h-64 max-w-full rounded-md object-contain" />}
    </For>
  )
}

/** t3code's ToolOutput: Tock's items hold their whole output (turnItemNeedsDetailFetch is false), so nothing loads and an empty output shows nothing. */
function ToolOutput(props: { item: OrchestrationV2TurnItem }) {
  return <Show when={turnItemOutputText(props.item)}>{(output) => <StructuredValue value={presentToolText(output())} highlightJson />}</Show>
}

/** Tock's codemode runs JavaScript, as t3code's js and node_repl.js tools do. */
const CODEMODE_TOOL = "codemode"

function ToolCallBody(props: { item: Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }> }) {
  const call = () => toolCallLines({ args: props.item.input })
  return (
    <div class={cn("space-y-1.5", monoClassName)}>
      <ToolOutputImages item={props.item} />
      <Show when={call().args}>
        {(args) => (
          <div class="text-foreground/85">
            <For each={args()}>
              {(arg) => (
                <div>
                  <span class="text-muted-foreground">{arg[0]} </span>
                  <Switch fallback={arg[1]}>
                    <Match when={arg[0] === "html"}>
                      <StructuredValue value={arg[1]} language="html" />
                    </Match>
                    <Match when={arg[0] === "code" && (isJavaScriptReplTool(props.item.toolName) || props.item.toolName === CODEMODE_TOOL)}>
                      <StructuredValue value={arg[1]} language="typescript" />
                    </Match>
                    <Match when={isJsonToolText(arg[1])}>
                      <StructuredValue value={arg[1]} language="json" />
                    </Match>
                  </Switch>
                </div>
              )}
            </For>
          </div>
        )}
      </Show>
      <Show when={call().argsText}>{(text) => <StructuredValue value={text()} highlightJson />}</Show>
      <ToolOutput item={props.item} />
    </div>
  )
}

/** t3code's ToolCallBody for a command: the command (Tock's run tools carry their code under it), its output, and a non-zero exit. */
function CommandCallBody(props: { item: Extract<OrchestrationV2TurnItem, { type: "command_execution" }> }) {
  return (
    <div class={cn("space-y-1.5", monoClassName)}>
      <StructuredValue value={props.item.input} language="typescript" />
      <Show when={props.item.output}>{(output) => <StructuredValue value={presentToolText(output())} highlightJson />}</Show>
      <Show when={props.item.exitCode !== undefined && props.item.exitCode !== 0}>
        <div class="text-destructive">exit {props.item.exitCode}</div>
      </Show>
    </div>
  )
}

function V2ItemInspector(props: { item: OrchestrationV2TurnItem }) {
  const item = () => props.item
  return (
    <div class="space-y-2 text-xs" data-v2-item-inspector={item().type}>
      <Switch>
        <Match when={item().type === "dynamic_tool" && (item() as Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>)}>{(tool) => <ToolCallBody item={tool()} />}</Match>
        <Match when={item().type === "command_execution" && (item() as Extract<OrchestrationV2TurnItem, { type: "command_execution" }>)}>{(command) => <CommandCallBody item={command()} />}</Match>
        <Match when={item().type === "file_change" && (item() as Extract<OrchestrationV2TurnItem, { type: "file_change" }>)}>
          {(change) => <div class={cn("space-y-1.5", monoClassName)}><div class="text-foreground/85">{change().fileName}</div><StructuredValue value={change().newStr ?? ""} /></div>}
        </Match>
        <Match when={item().type === "approval_request" && (item() as Extract<OrchestrationV2TurnItem, { type: "approval_request" }>)}>{(approval) => <StructuredValue value={approval().prompt} />}</Match>
        <Match when={item().type === "user_input_request" && (item() as Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>)}>
          {(request) => <StructuredValue value={request().questions.map((question) => [question.question, ...question.options.map((option) => `• ${option.label}`)].join("\n")).join("\n\n")} />}
        </Match>
        <Match when={item().type === "error" && (item() as Extract<OrchestrationV2TurnItem, { type: "error" }>)}>{(error) => <StructuredValue value={error().failure.message} />}</Match>
      </Switch>
    </div>
  )
}
