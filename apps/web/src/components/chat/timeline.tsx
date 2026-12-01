import type { JSX } from "@solidjs/web"
import { createContext, createEffect, createMemo, createSignal, For, Match, onCleanup, onSettled, Show, Switch, untrack, useContext } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { m } from "@tock/client/i18n"
import type { RunId, OrchestrationV2TurnItem } from "@tock/client/contracts/index"
import { workEntryDisplayIndicatesToolFailure, workEntrySignalsSevereFailure, workLogEntryIsToolLike, type WorkLogEntry } from "@tock/client/timeline/session-logic"
import { liveWorkEntryLabel, shouldFollowWorkGroupAppend, workEntryDisplayLabel, workEntryIsVisibleInGroup, workEntryReadOutput, type MessagesTimelineRow } from "@tock/client/timeline/MessagesTimeline.logic"
import { buildToolCallExpandedBody, sliceThoughtPreviewSource, thoughtPreviewMarkdown, toolGroupSummaryIconName, workEntryIconName, workEntryRawCommand, workToneIcon } from "@tock/client/timeline/TimelineWorkEntryRow.logic"
import type { WorkEntryIconName } from "@tock/client/timeline/TimelineToolActivityIcon"
import type { MarkdownExtensions } from "@tock/client/timeline/markdown/wordsHast"
import { liveThoughtLine, toolGroupAction } from "@tock/client/work-log/presentation"
import { isJsonToolText, toolCallLines, turnItemHasDetail, turnItemOutputText } from "@tock/client/work-log/itemDetail"
import { claudeSkillInvocation, isJavaScriptReplTool } from "@tock/client/shared/toolActivity"
import { formatDuration } from "@tock/client/shared/orchestrationTimingCopy"
import { msg } from "@tock/client/i18n"
import { Pressable } from "~/components/ui/button"
import { ScrollArea } from "~/components/ui/scroll-area"
import { cn } from "~/lib/utils"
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
  /** An ask waits on the owner (t3code's pendingApprovals): nothing is thinking then. */
  readonly awaitingOwner: boolean
  /** Work entries the reader opened, kept across re-renders (t3code's workGroupViewState.expandedEntries). */
  readonly expandedEntries: Set<string>
  readonly onToggleWorkGroup: (groupId: string, rowId: string) => void
  readonly onToggleTurnFold: (runId: RunId) => void
  /** t3code's onToggleWorkEntry: an entry opening or closing keeps its row still. */
  readonly onToggleWorkEntry: (entryId: string, collapsed: boolean) => void
  /** t3code's ChatMarkdown; the app supplies the renderer. */
  readonly Markdown: (props: { text: string; inline?: boolean; streaming?: boolean; streamingId?: string; lineBreaks?: boolean; class?: string; extensions?: MarkdownExtensions }) => JSX.Element
  /** Message rows are the app's own (bubbles, reactions, replies). */
  readonly renderMessage: (row: () => Row<"message">) => JSX.Element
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
    if ((current.kind === "message" && current.message.role === "assistant" && !current.showAssistantMeta) || current.kind === "event" || current.kind === "viewed-images") return "pb-2"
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
        <Match when={row().kind === "message" && (row() as Row<"message">)}>{(message) => useRowCtx().renderMessage(message)}</Match>
        <Match when={row().kind === "working" && (row() as Row<"working">)}>{(working) => <WorkingTimelineRow row={working()} />}</Match>
        <Match when={row().kind === "event" && (row() as Row<"event">)}>{(event) => <V2EventTimelineRow row={event()} />}</Match>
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
          <ChevronRightIcon class={cn("size-3.5", props.row.expanded && "rotate-90")} />
        </Pressable>
        <TimelineRowTimestamp createdAt={props.row.createdAt} class="ms-auto" />
      </div>
    </div>
  )
}

// ---- TimelineV2EventRow.tsx / V2LifecycleRow.tsx / TimelineSystemDivider.tsx ----

function V2EventTimelineRow(props: { row: Row<"event"> }) {
  const item = () => props.row.projectedItem.item
  return (
    <Show when={item().type === "run_interrupt_result" && (item() as Extract<OrchestrationV2TurnItem, { type: "run_interrupt_result" }>)}>
      {(result) => <TimelineSystemDivider label={m(msg("Run interrupted"))} detail={result().message} icon={<Icon name="stop" class="size-3 shrink-0 self-center" />} wrapDetail />}
    </Show>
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
  const nonEmptyEntries = createMemo(() => props.groupedEntries.filter((entry) => workEntryIsVisibleInGroup(entry, props.isExpandedToolGroup)))
  return (
    <Show when={nonEmptyEntries().length > 0}>
      <Switch>
        <Match when={props.isExpandedToolGroup && nonEmptyEntries().every((entry) => entry.itemType === "reasoning")}>
          <ReasoningTraceContent entries={nonEmptyEntries()} />
        </Match>
        <Match when={props.isExpandedToolGroup}>
          <ExpandedWorkGroupEntries entries={nonEmptyEntries()} />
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

/** t3code virtualizes this list (LegendList); Tock's groups are short, so it is a plain scroll area with the same bounds. */
/** t3code's compactWorkEntryHeight: one collapsed row. */
const COMPACT_WORK_ENTRY_HEIGHT = 24

function ExpandedWorkGroupEntries(props: { entries: WorkLogEntry[] }) {
  let viewport: HTMLDivElement | undefined
  let region: HTMLDivElement | undefined
  /** t3code's expandedContentHeight: what opened entries add beyond one row each, so opening one grows the box instead of scrolling it. */
  const [expandedContentHeight, setExpandedContentHeight] = createSignal(0)
  const updateExpandedContentHeight = () => {
    let height = 0
    for (const row of region?.querySelectorAll<HTMLElement>(":scope > [data-work-entry-id]") ?? []) {
      if (!row.querySelector(':scope > [aria-expanded="true"]')) continue
      height += Math.max(0, row.offsetHeight - COMPACT_WORK_ENTRY_HEIGHT)
    }
    setExpandedContentHeight(height)
  }
  onSettled(() => {
    if (!region) return
    const observer = new ResizeObserver(updateExpandedContentHeight)
    observer.observe(region)
    return () => observer.disconnect()
  })
  let previous = untrack(() => props.entries)
  createEffect(
    () => props.entries,
    (entries) => {
      const atEnd = viewport !== undefined && viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 1
      const follow = viewport !== undefined && viewport.clientHeight > 0 && shouldFollowWorkGroupAppend(previous, entries, atEnd ? 0 : Infinity)
      previous = entries
      if (follow) requestAnimationFrame(() => viewport && (viewport.scrollTop = viewport.scrollHeight))
    },
  )
  return (
    <WorkLogList>
      <ScrollArea
        scrollFade
        hideScrollbars
        viewportRef={(el) => (viewport = el)}
        style={{ "max-height": `calc(min(18rem, 50dvh) + ${expandedContentHeight()}px)` }}
        viewportClass="scrollbar-gutter-stable scroll-py-6 overflow-x-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <div ref={(el) => (region = el)} role="region" aria-label={m(msg("Tool calls"))} data-tool-group-scroll="">
          <For each={props.entries} keyed={(entry) => entry.id}>
            {(entry) => <WorkEntryLogRow workEntry={entry()} />}
          </For>
        </div>
      </ScrollArea>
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
  return (
    <div class="border-b border-border/60 pb-2 pt-1">
      <div class="flex h-6 min-w-0 items-baseline gap-2 px-1 text-sm leading-relaxed text-muted-foreground tabular-nums">
        <span class="relative shrink-0 overflow-hidden whitespace-nowrap">
          <Show when={props.row.createdAt} fallback={m(msg("Working..."))}>
            {(createdAt) => (
              <>
                {m(msg("Working for"))} <WorkingTimer createdAt={createdAt()} />
              </>
            )}
          </Show>
        </span>
      </div>
    </div>
  )
}

export function ThinkingTimelineRow(props: { row: Row<"thinking"> }) {
  const ctx = useRowCtx()
  // A failed group keeps this disclosure while an approval waits, but nothing is thinking then.
  const live = () => !ctx.awaitingOwner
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
  return (
    <div class="relative min-h-6 w-fit max-w-full min-w-0 overflow-hidden rounded-md text-sm leading-relaxed">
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
  return (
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

const toolCallExpandedBodyClassName = "max-h-64 cursor-text overflow-auto whitespace-pre-wrap break-words font-mono text-secondary-label text-(length:--font-size-code,var(--text-2xs)) leading-relaxed select-text"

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
  const [expanded, setExpanded] = createSignal(untrack(() => ctx.expandedEntries.has(props.workEntry.id)))
  const toggleExpanded = () => {
    const next = !expanded()
    ctx.onToggleWorkEntry(entry().id, !next)
    if (next) ctx.expandedEntries.add(entry().id)
    else ctx.expandedEntries.delete(entry().id)
    setExpanded(next)
  }
  const failureItem = () => {
    const item = entry().projectedItem?.item
    return item?.type === "error" && item.status === "failed" ? item : undefined
  }
  return (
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
  const expandedBody = () => (props.expanded && !isReasoning() ? (plainOutput() !== undefined ? plainOutput() : buildToolCallExpandedBody(workEntry(), ctx.workspaceRoot, previewText(), null, m)) : null)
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
      icon={
        <span class={iconWrapperClass()} role={showFailedIndicator() ? "img" : undefined} aria-label={showFailedIndicator() ? m(msg("Tool call failed")) : undefined}>
          <ToolActivityIconView icon={entryToolIcon()} fallbackName={entryIconName()} class="block size-4 shrink-0 stroke-2" muted />
        </span>
      }
      label={
        <div class="min-w-0 flex-1 overflow-hidden">
          <p class="flex min-w-0 w-full items-baseline gap-1.5 text-sm leading-relaxed">
            <span class={cn("min-w-0 flex-1", "truncate", headingClass())}>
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

/** t3code highlights JSON, HTML and TypeScript values with Shiki; Tock shows them as plain text, t3code's fallback. */
function StructuredValue(props: { value: unknown }) {
  const text = () => (typeof props.value === "string" ? props.value : JSON.stringify(props.value, null, 2))
  return (
    <Show when={text()}>
      <pre class={cn("max-h-80 overflow-auto text-muted-foreground", monoClassName)}>{text()}</pre>
    </Show>
  )
}

function V2ItemInspector(props: { item: OrchestrationV2TurnItem }) {
  const call = () => (props.item.type === "dynamic_tool" ? toolCallLines({ args: props.item.input }) : null)
  const output = () => turnItemOutputText(props.item)
  return (
    <div class="space-y-2 text-xs" data-v2-item-inspector={props.item.type}>
      <Show when={call()}>
        {(lines) => (
          <div class={cn("space-y-1.5", monoClassName)}>
            <Show when={lines().args}>
              {(args) => (
                <div class="text-foreground/85">
                  <For each={args()}>
                    {(arg) => (
                      <div>
                        <span class="text-muted-foreground">{arg[0]} </span>
                        <Show when={arg[0] === "html" || (arg[0] === "code" && isJavaScriptReplTool(props.item.type === "dynamic_tool" ? props.item.toolName : null)) || isJsonToolText(arg[1])} fallback={arg[1]}>
                          <StructuredValue value={arg[1]} />
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </Show>
            <Show when={lines().argsText}>{(text) => <StructuredValue value={text()} />}</Show>
            <Show when={output()} fallback={<div class="text-muted-foreground italic">{m(msg("No output."))}</div>}>
              {(text) => <StructuredValue value={text()} />}
            </Show>
          </div>
        )}
      </Show>
      <Show when={props.item.type === "error" && props.item}>{(item) => <StructuredValue value={(item() as Extract<OrchestrationV2TurnItem, { type: "error" }>).failure.message} />}</Show>
    </div>
  )
}
