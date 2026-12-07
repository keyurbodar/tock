import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import type { OrchestrationV2TurnItem, ToolActivityIcon } from "@tock/client/contracts/index"
import { m } from "@tock/client/i18n"
import { isJavaScriptReplTool } from "@tock/client/shared/toolActivity"
import { toolOutputImages } from "@tock/client/shared/toolOutput"
import type { WorkEntryIconName } from "@tock/client/timeline/TimelineToolActivityIcon"
import {
  formatChatTimestampTooltip,
  formatDayAwareTimestamp,
} from "@tock/client/timeline/timestampFormat"
import { presentToolText } from "@tock/client/tock/toolText"
import {
  isJsonToolText,
  toolCallLines,
  turnItemOutputText,
} from "@tock/client/work-log/itemDetail"
import {
  liveThoughtLine,
  resolveWorkEntryToolPresentation,
  summarizeToolGroup,
  toolGroupAction,
  toolGroupSummaryKind,
  workEntryDisplayIndicatesToolFailure,
  type ToolGroupSummaryKind,
  type WorkLogPresentationEntry,
  type WorkLogToolLifecycleStatus,
} from "@tock/client/work-log/presentation"
import { TOOL_SENTENCES } from "@tock/protocol"
import {
  AlertCircle,
  Brain,
  Check,
  ChevronRight,
  Code2,
  Copy,
  Eye,
  GitPullRequest,
  Globe,
  Hammer,
  ListChecks,
  MessageCircle,
  Monitor,
  Search,
  Smartphone,
  Sparkles,
  SquarePen,
  Terminal,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react"
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { cn } from "~/lib/utils"
import type { WorkStep, WorkStepStatus } from "./types"

// ---- WorkLog structural primitives (ported from apps/web/src/components/chat/timeline-work-log.tsx) ----

function toolGroupSummaryIconName(kind: ToolGroupSummaryKind): WorkEntryIconName {
  switch (kind) {
    case "pull-request":
    case "link-pr":
    case "unlink-pr":
    case "list-prs":
    case "watch-pr":
    case "unwatch-pr":
      return "pull-request"
    case "read":
      return "eye"
    case "edit":
      return "square-pen"
    case "command":
      return "terminal"
    case "thread-create":
      return "t3-code"
    case "browser":
      return "browser"
    case "device":
      return "device"
    case "search":
      return "globe"
    case "code-search":
      return "search"
    case "other":
      return "wrench"
    case "dynamic-tool":
      return "hammer"
    case "reasoning":
      return "brain"
    case "agent-tool":
      return "bot"
    case "tone-tool":
      return "zap"
    case "update":
    case "mixed":
      return "hammer"
  }
}

function workToneIcon(tone: WorkLogPresentationEntry["tone"]): {
  readonly iconName: WorkEntryIconName
  readonly className: string
} {
  if (tone === "error") return { iconName: "circle-alert", className: "text-danger" }
  if (tone === "thinking") return { iconName: "brain", className: "text-secondary" }
  if (tone === "info") return { iconName: "check", className: "text-secondary" }
  return { iconName: "zap", className: "text-primary" }
}

function workEntryIconName(workEntry: WorkLogPresentationEntry): WorkEntryIconName {
  if (workEntry.itemType === "user_input_request" || workEntry.itemType === "approval_request") {
    return "message-circle"
  }
  if (workEntry.itemType === "todo_list") return "list-todo"
  if (workEntry.toolSurface) return workEntry.toolSurface
  if (
    workEntry.structuredPayload?.type === "dynamic_tool" &&
    isJavaScriptReplTool(workEntry.structuredPayload.toolName)
  ) {
    return "code"
  }
  const toolPresentation = resolveWorkEntryToolPresentation(workEntry, undefined, m)
  if (toolPresentation) return toolPresentation.icon
  const action = toolGroupAction(workEntry)
  if (action !== "other") return toolGroupSummaryIconName(action)
  if (workEntry.itemType === "dynamic_tool") return "wrench"
  if (workEntry.itemType === "subagent") return "bot"
  return workToneIcon(workEntry.tone).iconName
}

const GroupedRows = createContext(false)

export function WorkLogBlock({
  layout = "standalone",
  continues,
  className,
  children,
}: {
  readonly layout?: "standalone" | "group-header" | "group-content"
  readonly continues?: boolean
  readonly className?: string
  readonly children: ReactNode
}) {
  return (
    <div
      className={cn(
        continues || layout === "group-header"
          ? "pb-0"
          : layout === "group-content"
            ? "pb-1"
            : "pb-2",
        className,
      )}
    >
      {children}
    </div>
  )
}

function WorkLogList({ children }: { readonly children: ReactNode }) {
  return (
    <GroupedRows.Provider value={true}>
      <div className="flex min-w-0 flex-col">{children}</div>
    </GroupedRows.Provider>
  )
}

interface RowContent {
  readonly icon?: ReactNode
  readonly label: ReactNode
  readonly trailing?: ReactNode
  readonly wrapLabel?: boolean
}

interface LineProps {
  readonly role?: "button"
  readonly tabIndex?: 0
  readonly "aria-label"?: string
  readonly "aria-expanded"?: boolean
  readonly "aria-controls"?: string
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
}

const focusRingClassName =
  "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent"

function WorkLogLine({
  icon,
  label,
  trailing,
  wrapLabel,
  role,
  tabIndex,
  onKeyDown,
  "aria-label": ariaLabel,
  "aria-expanded": ariaExpanded,
  "aria-controls": ariaControls,
}: RowContent & LineProps) {
  return (
    <div
      role={role}
      tabIndex={tabIndex}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      onKeyDown={onKeyDown}
      className={cn(
        "flex min-h-6 min-w-0 gap-1.5 text-body select-none [&_*]:select-none",
        wrapLabel ? "items-start" : "items-center",
        role === "button" && focusRingClassName,
      )}
    >
      <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
        {icon && (
          <span className="relative w-6 shrink-0 leading-0">
            <span className="inline-block size-6 overflow-hidden align-[calc(0.5cap_-_0.75rem)]">
              <span className="flex size-full items-center justify-center">{icon}</span>
            </span>
          </span>
        )}
        <div
          className={cn(
            "min-w-0 flex-1 text-secondary",
            !wrapLabel && "truncate [&_*]:whitespace-nowrap",
          )}
        >
          {label}
        </div>
      </div>
      {trailing}
    </div>
  )
}

function rowClassName(grouped: boolean, interactive: boolean, focusable = interactive): string {
  return cn(
    "group/timeline-row relative w-full min-w-0 rounded-md px-0.5 text-left transition-colors",
    grouped ? "py-0" : "py-0.5",
    interactive && "cursor-pointer",
    focusable && focusRingClassName,
  )
}

function WorkLogButton({
  icon,
  label,
  trailing,
  wrapLabel,
  "aria-label": ariaLabel,
  "aria-expanded": ariaExpanded,
  onClick,
}: RowContent & {
  readonly "aria-label"?: string
  readonly "aria-expanded"?: boolean
  readonly onClick: () => void
}) {
  const grouped = useContext(GroupedRows)
  return (
    <button
      type="button"
      className={rowClassName(grouped, true)}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      onClick={onClick}
    >
      <WorkLogLine icon={icon} label={label} trailing={trailing} wrapLabel={wrapLabel} />
    </button>
  )
}

export function WorkLogRow({
  icon,
  label,
  trailing,
  wrapLabel,
  toggle,
  onClick,
  children,
  entryId,
  itemType,
  role,
  "aria-label": ariaLabel,
}: RowContent & {
  readonly toggle?: LineProps
  readonly onClick?: () => void
  readonly children?: ReactNode
  readonly entryId?: string
  readonly itemType?: string
  readonly role?: "group" | "status"
  readonly "aria-label"?: string
}) {
  const grouped = useContext(GroupedRows)
  const detailsId = useId()
  return (
    <div
      role={role}
      aria-label={ariaLabel}
      className={rowClassName(grouped, onClick !== undefined, false)}
      onClick={onClick}
      data-work-entry-id={entryId}
      data-v2-item-type={itemType}
    >
      <WorkLogLine
        aria-controls={toggle ? detailsId : undefined}
        {...toggle}
        icon={icon}
        label={label}
        trailing={trailing}
        wrapLabel={wrapLabel}
      />
      {toggle ? <div id={detailsId}>{children}</div> : children}
    </div>
  )
}

const LIVE_EDGE_PX = 4

function WorkLogDetails({
  children,
  kind = "text",
  followLive = false,
}: {
  readonly children: ReactNode
  readonly kind?: "text" | "panel" | "media"
  readonly followLive?: boolean
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const atLiveEdgeRef = useRef(true)

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller || !followLive) return
    const pin = () => {
      if (atLiveEdgeRef.current) {
        scroller.scrollTop = scroller.scrollHeight
      }
    }
    const observer = new MutationObserver(pin)
    observer.observe(scroller, { childList: true, subtree: true, characterData: true })
    pin()
    return () => observer.disconnect()
  }, [followLive])

  return (
    <div
      ref={scrollerRef}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
        atLiveEdgeRef.current = scrollHeight - scrollTop - clientHeight <= LIVE_EDGE_PX
      }}
      data-scrollable={kind === "text" ? "" : undefined}
      className={cn(
        "cursor-auto",
        kind === "text"
          ? "ms-7 flex max-h-96 flex-col gap-3 overflow-auto px-0.5 py-1 select-text tk-scroll"
          : kind === "panel"
            ? "ms-7 mt-0.5 mb-1.5 pb-2 select-text"
            : "ms-7 mt-1",
      )}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  )
}

// ---- TimelineRowTimestamp ----

function TimelineRowTimestamp({
  createdAt,
  className,
  alwaysVisible,
}: {
  readonly createdAt: string
  readonly className?: string
  readonly alwaysVisible?: boolean
}) {
  const shortLabel = formatDayAwareTimestamp(createdAt, "locale", undefined, undefined, m)
  const tooltipLabel = formatChatTimestampTooltip(createdAt, "locale", m)
  if (!shortLabel) return null

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "pointer-events-none absolute me-1 shrink-0 whitespace-nowrap rounded-md text-secondary text-caption tabular-nums opacity-0 group-hover/timeline-row:pointer-events-auto group-hover/timeline-row:static group-hover/timeline-row:opacity-100 group-focus-within/timeline-row:pointer-events-auto group-focus-within/timeline-row:static group-focus-within/timeline-row:opacity-100",
              alwaysVisible && "pointer-events-auto static opacity-100",
              className,
            )}
          />
        }
      >
        {shortLabel}
      </TooltipTrigger>
      <TooltipPopup>{tooltipLabel}</TooltipPopup>
    </Tooltip>
  )
}

// ---- ToolActivityIconView ----

const WORK_ENTRY_ICONS: Record<WorkEntryIconName, LucideIcon> = {
  bot: Sparkles,
  brain: Brain,
  browser: Globe,
  check: Check,
  "list-todo": ListChecks,
  "circle-alert": AlertCircle,
  computer: Monitor,
  code: Code2,
  device: Smartphone,
  eye: Eye,
  globe: Globe,
  hammer: Hammer,
  "message-circle": MessageCircle,
  search: Search,
  "square-pen": SquarePen,
  terminal: Terminal,
  "pull-request": GitPullRequest,
  "t3-code": Sparkles,
  wrench: Wrench,
  x: X,
  zap: Zap,
}

function ToolActivityIconView({
  fallbackName,
  className,
  muted,
}: {
  readonly icon?: ToolActivityIcon
  readonly fallbackName: WorkEntryIconName
  readonly className?: string
  readonly muted?: boolean
}) {
  const IconComp = WORK_ENTRY_ICONS[fallbackName]
  return (
    <IconComp
      className={cn(className, muted && "text-secondary")}
      aria-hidden="true"
    />
  )
}

// ---- Pure step presentation & summary logic ----

const CODEMODE_TOOL = "codemode"
const MAX_PREVIEW_CHARS = 12_000

function stepStatusToLifecycle(status: WorkStepStatus): WorkLogToolLifecycleStatus {
  switch (status) {
    case "running":
    case "waiting":
      return "inProgress"
    case "failed":
      return "failed"
    case "cancelled":
      return "stopped"
    case "completed":
      return "completed"
  }
}

function isoFromEpoch(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return ""
  return new Date(ms).toISOString()
}

export function formatWorkDuration(startedAt?: number, endedAt?: number): string | null {
  if (startedAt === undefined || endedAt === undefined || endedAt < startedAt) return null
  const ms = endedAt - startedAt
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  const min = Math.floor(sec / 60)
  const rem = Math.round(sec % 60)
  return rem > 0 ? `${min}m ${rem}s` : `${min}m`
}

export function stepToPresentationEntry(step: WorkStep): WorkLogPresentationEntry {
  const createdAt = isoFromEpoch(step.startedAt)
  const toolLifecycleStatus = stepStatusToLifecycle(step.status)

  if (step.kind === "thinking") {
    return {
      id: step.id,
      createdAt,
      label: step.title,
      tone: "thinking",
      detail: step.output,
      itemType: "reasoning",
      toolLifecycleStatus,
      structuredPayload: step.structuredItem,
    }
  }

  const toolName = step.toolName
  const sentenceKind = toolName ? TOOL_SENTENCES[toolName]?.kind : undefined
  const isRead =
    sentenceKind === "read" ||
    toolName === "Read" ||
    toolName === "file_read" ||
    toolName === "read_file"
  const isEdit =
    step.itemType === "file_change" ||
    sentenceKind === "write" ||
    toolName === "file_write" ||
    toolName === "edit_file" ||
    toolName === "write_file"
  const isCommand =
    step.itemType === "command_execution" ||
    sentenceKind === "run" ||
    toolName === "command" ||
    toolName === "bash" ||
    toolName === "shell"
  const isWebSearch =
    step.itemType === "web_search" ||
    Boolean(toolName && /^web[_-]?search$/i.test(toolName))
  const isCodeSearch =
    step.itemType === "file_search" ||
    Boolean(toolName && /^(grep|glob|find|file[_-]?search|code[_-]?search)$/i.test(toolName))

  const itemType: OrchestrationV2TurnItem["type"] =
    step.itemType ??
    (isCommand
      ? "command_execution"
      : isEdit
        ? "file_change"
        : isWebSearch
          ? "web_search"
          : isCodeSearch
            ? "file_search"
            : "dynamic_tool")

  return {
    id: step.id,
    createdAt,
    label: step.title,
    tone: step.status === "failed" ? "error" : "tool",
    command: isCommand && typeof step.input === "string" ? step.input : undefined,
    detail: step.output,
    changedFiles: step.fileName ? [step.fileName] : undefined,
    toolTitle: toolName ?? step.title,
    toolData: toolName ? { toolName } : undefined,
    requestKind: isRead ? "file-read" : undefined,
    itemType,
    toolLifecycleStatus,
    structuredPayload: step.structuredItem,
    toolSurface: step.toolSurface,
    toolIcon: step.toolIcon,
  }
}

export function stepIconName(step: WorkStep, entry: WorkLogPresentationEntry): WorkEntryIconName {
  if (step.status === "failed") return "circle-alert"
  if (step.kind === "thinking") return "brain"
  if (step.toolName === CODEMODE_TOOL || isJavaScriptReplTool(step.toolName)) return "code"
  return workEntryIconName(entry)
}

interface WorkGroupSummary {
  readonly summary: string
  readonly iconName: WorkEntryIconName
  readonly hasFailure: boolean
  readonly hasRunning: boolean
  readonly createdAt: string
}

export function summarizeWorkSteps(steps: readonly WorkStep[]): WorkGroupSummary {
  const entries = steps.map(stepToPresentationEntry)
  const summarized = summarizeToolGroup(entries, m)
  const summaryKind = toolGroupSummaryKind(entries)
  const iconName = toolGroupSummaryIconName(summaryKind)
  const hasRunning = steps.some((s) => s.status === "running" || s.status === "waiting")
  const hasFailure =
    steps.some((s) => s.status === "failed") || summarized.hasFailure

  let earliestStart: number | undefined
  let latestEnd: number | undefined
  for (const step of steps) {
    if (step.startedAt !== undefined && (earliestStart === undefined || step.startedAt < earliestStart)) {
      earliestStart = step.startedAt
    }
    if (step.endedAt !== undefined && (latestEnd === undefined || step.endedAt > latestEnd)) {
      latestEnd = step.endedAt
    }
  }
  const duration = formatWorkDuration(earliestStart, latestEnd)
  const createdAt = isoFromEpoch(earliestStart)

  const allThinking = steps.length > 0 && steps.every((s) => s.kind === "thinking")
  if (allThinking) {
    const summary = hasRunning
      ? "Thinking"
      : duration
        ? `Thought for ${duration}`
        : summarized.summary
    return { summary, iconName: "brain", hasFailure, hasRunning, createdAt }
  }

  return {
    summary: summarized.summary,
    iconName,
    hasFailure,
    hasRunning,
    createdAt,
  }
}

// ---- V2ItemInspector-style expanded details ----

const monoClassName =
  "font-mono text-(length:--font-size-code,var(--text-2xs)) leading-relaxed whitespace-pre-wrap break-words select-text"

function truncateText(text: string): string {
  if (text.length <= MAX_PREVIEW_CHARS) return text
  return `${text.slice(0, MAX_PREVIEW_CHARS)}\n… (${text.length - MAX_PREVIEW_CHARS} more characters)`
}

function prettyOutputText(text: string): string {
  const presented = presentToolText(text)
  if (isJsonToolText(presented)) {
    try {
      return truncateText(JSON.stringify(JSON.parse(presented), null, 2))
    } catch {
      return truncateText(presented)
    }
  }
  return truncateText(presented)
}

function CopyDetailButton({ text }: { readonly text: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation()
        void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => undefined)
      }}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs text-muted transition-colors duration-snap hover:bg-fill-ghost-hover hover:text-primary"
      aria-label={copied ? "Copied" : "Copy output"}
    >
      {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  )
}

function StructuredValue({ value }: { readonly value: unknown }) {
  const raw = typeof value === "string" ? value : JSON.stringify(value, null, 2)
  if (!raw || !raw.trim()) return null
  return (
    <pre className={cn("max-h-80 overflow-auto text-secondary tk-scroll", monoClassName)}>
      {prettyOutputText(raw)}
    </pre>
  )
}

function ToolInspector({ step }: { readonly step: WorkStep }) {
  const item = step.structuredItem
  const images = useMemo(() => {
    const source =
      item?.type === "dynamic_tool" ? item.output : step.rawOutput
    return toolOutputImages(source).filter((img) => Boolean(img.data))
  }, [item, step.rawOutput])

  const call = useMemo(() => {
    if (step.itemType === "command_execution" && typeof step.input === "string") {
      return toolCallLines({ command: step.input })
    }
    return toolCallLines({ args: step.input })
  }, [step.input, step.itemType])

  const outputText = useMemo(() => {
    if (item) {
      const fromItem = turnItemOutputText(item)
      if (fromItem) return fromItem
    }
    return step.output?.trim() ? step.output : null
  }, [item, step.output])

  const copyPayload = useMemo(() => {
    const parts: string[] = []
    if (call.command) parts.push(call.command)
    else if (call.args) parts.push(call.args.map(([k, v]) => `${k} ${v}`).join("\n"))
    else if (call.argsText) parts.push(call.argsText)
    if (outputText) parts.push(outputText)
    return parts.join("\n\n")
  }, [call, outputText])

  return (
    <div
      className="space-y-2 rounded-lg bg-surface-1/60 px-2.5 py-2 text-caption"
      data-v2-item-inspector={step.itemType ?? "dynamic_tool"}
    >
      {copyPayload && (
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-mono text-3xs text-muted">
            {step.toolName ?? step.itemType ?? "tool"}
          </span>
          <CopyDetailButton text={copyPayload} />
        </div>
      )}

      {images.length > 0 && (
        <div className="flex flex-wrap gap-2">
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
        </div>
      )}

      <div className={cn("space-y-1.5", monoClassName)}>
        {step.itemType === "file_change" && step.fileName && (
          <div className="text-primary">{step.fileName}</div>
        )}

        {call.command && <StructuredValue value={call.command} />}

        {call.args && (
          <div className="space-y-0.5 text-primary">
            {call.args.map(([key, value]) => (
              <div key={key}>
                <span className="text-secondary">{key} </span>
                {isJsonToolText(value) || value.includes("\n") ? (
                  <StructuredValue value={value} />
                ) : (
                  <span>{value}</span>
                )}
              </div>
            ))}
          </div>
        )}

        {call.argsText && <StructuredValue value={call.argsText} />}

        {outputText && <StructuredValue value={outputText} />}

        {step.exitCode !== undefined && step.exitCode !== 0 && (
          <div className="text-danger">exit {step.exitCode}</div>
        )}
      </div>
    </div>
  )
}

// ---- Individual step row (WorkEntryDetailRow) ----

function WorkEntryDetailRow({
  step,
  defaultExpanded = false,
}: {
  readonly step: WorkStep
  readonly defaultExpanded?: boolean
}) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const entry = useMemo(() => stepToPresentationEntry(step), [step])

  const isReasoning = step.kind === "thinking"
  const isRunning = step.status === "running" || step.status === "waiting"
  const showFailed =
    step.status === "failed" || workEntryDisplayIndicatesToolFailure(entry)

  const iconName = stepIconName(step, entry)
  const toneConfig = workToneIcon(entry.tone)

  const hasToolInput = useMemo(() => {
    if (isReasoning) return false
    const call =
      step.itemType === "command_execution" && typeof step.input === "string"
        ? toolCallLines({ command: step.input })
        : toolCallLines({ args: step.input })
    return call.command !== null || call.args !== null || call.argsText !== null
  }, [isReasoning, step.input, step.itemType])

  const hasToolImages = useMemo(() => {
    if (isReasoning) return false
    const source =
      step.structuredItem?.type === "dynamic_tool" ? step.structuredItem.output : step.rawOutput
    return toolOutputImages(source).some((img) => Boolean(img.data))
  }, [isReasoning, step.rawOutput, step.structuredItem])

  const canExpand = isReasoning
    ? Boolean(step.output?.trim())
    : Boolean(
        hasToolInput ||
          step.output?.trim() ||
          hasToolImages ||
          (step.exitCode !== undefined && step.exitCode !== 0),
      )

  const displayLabel = useMemo(() => {
    if (isReasoning) {
      if (expanded) return isRunning ? "Thinking" : "Thought"
      const preview = step.output ? liveThoughtLine(step.output) : ""
      return preview || (isRunning ? "Thinking" : "Thought")
    }
    return step.title
  }, [expanded, isReasoning, isRunning, step.output, step.title])

  const createdAt = isoFromEpoch(step.startedAt)
  const toggle = () => setExpanded((prev) => !prev)

  const toggleProps: LineProps | undefined = canExpand
    ? {
        role: "button",
        tabIndex: 0,
        "aria-label": showFailed ? `${displayLabel}, tool call failed` : displayLabel,
        "aria-expanded": expanded,
        onKeyDown: (event) => {
          if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault()
            toggle()
          }
        },
      }
    : undefined

  return (
    <WorkLogRow
      entryId={step.id}
      itemType={entry.itemType}
      onClick={canExpand ? toggle : undefined}
      toggle={toggleProps}
      wrapLabel={expanded}
      icon={
        <span
          className={cn(
            "flex size-4 items-center justify-center",
            showFailed
              ? "text-danger"
              : entry.tone === "tool"
                ? "text-secondary"
                : toneConfig.className,
          )}
          role={showFailed ? "img" : undefined}
          aria-label={showFailed ? "Tool call failed" : undefined}
        >
          <ToolActivityIconView
            icon={step.toolIcon}
            fallbackName={iconName}
            className="block size-4 shrink-0 stroke-2"
            muted={!showFailed}
          />
        </span>
      }
      label={
        <div className="min-w-0 flex-1 overflow-hidden">
          <p className="flex min-w-0 w-full items-baseline gap-1.5 text-body">
            <span
              className={cn(
                "min-w-0 flex-1",
                expanded ? "whitespace-pre-wrap break-words" : "truncate",
                showFailed ? "font-medium text-danger" : "text-secondary",
                isRunning && !expanded && "tk-shim",
              )}
            >
              {displayLabel}
            </span>
          </p>
        </div>
      }
      trailing={
        <>
          {createdAt && <TimelineRowTimestamp createdAt={createdAt} />}
          {showFailed && <X className="size-3 shrink-0 text-danger" aria-hidden="true" />}
          {canExpand && (
            <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
              <ChevronRight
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
      {expanded && isReasoning && step.output && (
        <WorkLogDetails kind="text" followLive={isRunning}>
          <div className="whitespace-pre-wrap break-words text-body text-secondary">
            {step.output}
          </div>
        </WorkLogDetails>
      )}
      {expanded && !isReasoning && canExpand && (
        <WorkLogDetails kind="panel">
          <ToolInspector step={step} />
        </WorkLogDetails>
      )}
    </WorkLogRow>
  )
}

// ---- Main WorkLog component ----

export interface WorkLogProps {
  readonly steps: readonly WorkStep[]
  readonly live?: boolean
  readonly defaultExpanded?: boolean
  readonly className?: string
}

export function WorkLog({
  steps,
  live = false,
  defaultExpanded = false,
  className,
}: WorkLogProps) {
  const [groupExpanded, setGroupExpanded] = useState(defaultExpanded)
  const groupSummary = useMemo(() => summarizeWorkSteps(steps), [steps])

  if (steps.length === 0) return null

  // While live, show the active step rows inline without collapsing into a settled summary toggle.
  if (live) {
    return (
      <WorkLogBlock className={cn("w-full max-w-[min(100%,44rem)]", className)}>
        <WorkLogList>
          {steps.map((step) => (
            <WorkEntryDetailRow key={step.id} step={step} />
          ))}
        </WorkLogList>
      </WorkLogBlock>
    )
  }

  return (
    <WorkLogBlock className={cn("w-full max-w-[min(100%,44rem)]", className)}>
      <WorkLogButton
        aria-label={
          groupSummary.hasFailure
            ? `${groupSummary.summary}, tool call failed`
            : groupSummary.summary
        }
        aria-expanded={groupExpanded}
        onClick={() => setGroupExpanded((prev) => !prev)}
        icon={
          <ToolActivityIconView
            fallbackName={groupSummary.iconName}
            className="size-4 shrink-0 stroke-2 text-secondary"
            muted
          />
        }
        label={
          <span className={cn("block truncate", groupSummary.hasRunning && "tk-shim")}>
            {groupSummary.summary}
          </span>
        }
        trailing={
          <>
            {groupSummary.createdAt && <TimelineRowTimestamp createdAt={groupSummary.createdAt} />}
            <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
              <ChevronRight
                className={cn(
                  "size-3 shrink-0 text-secondary opacity-70 transition-transform duration-snap ease-in-out",
                  groupExpanded && "rotate-90",
                )}
              />
            </span>
          </>
        }
      />
      {groupExpanded && (
        <WorkLogList>
          {steps.map((step) => (
            <WorkEntryDetailRow key={step.id} step={step} />
          ))}
        </WorkLogList>
      )}
    </WorkLogBlock>
  )
}
