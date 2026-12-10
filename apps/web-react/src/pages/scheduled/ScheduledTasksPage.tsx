import { MAIN_THREAD_ID } from "@kiko/protocol"
import { useNavigate } from "@tanstack/react-router"
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Filter,
  Hash,
  Loader2,
  Mail,
  Pause,
  Pencil,
  PenLine,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  TrendingUp,
  X,
  Zap,
} from "lucide-react"
import { type ReactElement, useMemo, useRef, useState } from "react"
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Skeleton,
  toast,
} from "~/components/ui"
import { cn } from "~/lib/utils"
import { useSessions } from "~/state/app-store"
import {
  type RoutineView,
  useRoutineRunNowMutation,
  useRoutineUpsertMutation,
  useRoutinesQuery,
} from "~/state/queries"
import {
  DEFAULT_YUKI_SETUP_PROMPT,
  type ScheduledTaskDraft,
  type ScheduledTaskFocusSection,
  ScheduledTaskModal,
  formatScheduleSummary,
  routineToDraft,
  startYukiRoutineSetup,
} from "./ScheduledTaskModal"

type StatusFilter = "all" | "enabled" | "attention"
type TriggerFilter = "all" | "schedule" | "event" | "builtin"
type GroupKey = "schedule" | "event" | "builtin" | "off"

interface RoutineTemplate {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly scheduleLabel: string
  readonly icon: "sun" | "mail" | "calendar" | "trending" | "pen" | "radar"
  readonly setupPrompt: string
}

const ROUTINE_TEMPLATES: readonly RoutineTemplate[] = [
  {
    id: "daily-briefing",
    name: "Daily briefing",
    description: "What needs your attention today across calendar, email, and messages.",
    scheduleLabel: "Weekdays 8:00 AM",
    icon: "sun",
    setupPrompt:
      "Set up a Daily briefing routine for me (weekdays at 8:00 AM) that summarizes what needs my attention today across calendar, email, and messages. Ask me 1–2 quick clarifying questions if needed, then create the routine.",
  },
  {
    id: "inbox-triage",
    name: "Inbox triage",
    description: "Categorize your inbox and draft replies to anything urgent.",
    scheduleLabel: "Weekdays 8:00 AM",
    icon: "mail",
    setupPrompt:
      "Set up an Inbox triage routine for me (weekdays at 8:00 AM) that categorizes my inbox, flags urgent threads waiting on a reply, and drafts responses. Ask me 1–2 quick clarifying questions if needed, then create the routine.",
  },
  {
    id: "meeting-prep",
    name: "Meeting prep",
    description: "A short brief before each meeting covering attendees, context, and agenda.",
    scheduleLabel: "Weekdays 8:00 AM",
    icon: "calendar",
    setupPrompt:
      "Set up a Meeting prep routine for me (weekdays at 8:00 AM) that prepares a short brief before each meeting on my calendar covering attendees, context, and agenda. Ask me 1–2 quick clarifying questions if needed, then create the routine.",
  },
  {
    id: "weekly-review",
    name: "Weekly review",
    description: "A Friday summary of what shipped, open blockers, and next week's priorities.",
    scheduleLabel: "Fridays 4:00 PM",
    icon: "trending",
    setupPrompt:
      "Set up a Weekly review routine for me (every Friday at 4:00 PM) that summarizes what shipped and happened this week along with open blockers and next week’s priorities. Ask me 1–2 quick clarifying questions if needed, then create the routine.",
  },
  {
    id: "content-ideas",
    name: "Content ideas",
    description: "Draft a few post ideas each week from the latest news in your industry.",
    scheduleLabel: "Mondays 9:00 AM",
    icon: "pen",
    setupPrompt:
      "Set up a Content ideas routine for me (every Monday at 9:00 AM) that drafts post ideas each week from the latest news in my industry. Ask me what industry, topics, and channels to target, then create the routine.",
  },
  {
    id: "monitor-topic",
    name: "Monitor a topic",
    description: "Watch for news or mentions of a topic, competitor, or keyword.",
    scheduleLabel: "Daily 9:00 AM",
    icon: "radar",
    setupPrompt:
      "Set up a Monitor a topic routine for me (daily at 9:00 AM) that watches for news or mentions of a topic, competitor, or keyword and stays quiet if nothing notable changed. Ask me what to monitor, then create the routine.",
  },
]

const STATUS_FILTER_OPTIONS: readonly { readonly value: StatusFilter; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "enabled", label: "Enabled" },
  { value: "attention", label: "Needs attention" },
]

const TRIGGER_FILTER_OPTIONS: readonly { readonly value: TriggerFilter; readonly label: string }[] = [
  { value: "all", label: "All triggers" },
  { value: "schedule", label: "Schedule" },
  { value: "event", label: "Event" },
  { value: "builtin", label: "Built in" },
]

const GROUP_META: readonly {
  readonly key: GroupKey
  readonly label: string
  readonly columnLabel: string
}[] = [
  { key: "schedule", label: "Schedule", columnLabel: "Next run" },
  { key: "event", label: "Event", columnLabel: "Waits for" },
  { key: "builtin", label: "Built in", columnLabel: "Next run" },
  { key: "off", label: "Off", columnLabel: "" },
]

function getRoutineTriggerCategory(routine: RoutineView): "schedule" | "event" | "builtin" {
  if (routine.id.startsWith("builtin:")) return "builtin"
  if (routine.watchKind) return "event"
  return "schedule"
}

function getRoutineGroup(routine: RoutineView): GroupKey {
  if (!routine.enabled) return "off"
  return getRoutineTriggerCategory(routine)
}

function extractShortDescription(prompt: string): string {
  const firstLine = prompt
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean)
  return firstLine ?? ""
}

function formatNextRunCompact(ts: number | null, isEvent: boolean): string {
  if (!ts) return isEvent ? "On change" : "—"
  const target = new Date(ts)
  const now = new Date()
  const timePart = target.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  ).getTime()
  const dayDiff = Math.round((startOfTarget - startOfToday) / 86_400_000)

  if (dayDiff === 0) return timePart
  if (dayDiff === 1) return "Tomorrow"
  return target.toLocaleDateString([], { month: "short", day: "numeric" })
}

function formatTriggerChipLabel(routine: RoutineView): string {
  if (routine.watchKind === "url") return "Page changes"
  if (routine.watchKind === "mcp") return "MCP event"
  if (routine.watchKind === "script") return "Script watch"
  if (routine.surfaceId && routine.surfaceId.toLowerCase().includes("telegram")) {
    return "Telegram"
  }
  return formatScheduleSummary(routine.scheduleType, routine.schedule)
}

function formatWatchTargetShort(target: string): string {
  try {
    const parsed = new URL(target)
    return parsed.host.replace(/^www\./, "")
  } catch {
    return target.length > 22 ? `${target.slice(0, 22)}…` : target
  }
}

function renderTemplateIcon(icon: RoutineTemplate["icon"]): ReactElement {
  const cls = "size-4"
  switch (icon) {
    case "sun":
      return <Sun className={cls} />
    case "mail":
      return <Mail className={cls} />
    case "calendar":
      return <Calendar className={cls} />
    case "trending":
      return <TrendingUp className={cls} />
    case "pen":
      return <PenLine className={cls} />
    case "radar":
      return <Radar className={cls} />
  }
}

function renderRoutineIcon(category: "schedule" | "event" | "builtin"): ReactElement {
  const cls = "size-4 shrink-0 text-secondary"
  switch (category) {
    case "builtin":
      return <Sparkles className={cls} />
    case "event":
      return <Zap className={cls} />
    case "schedule":
      return <Calendar className={cls} />
  }
}

function RoutineRow({
  routine,
  channelName,
  isRunningAction,
  onOpenDetail,
  onOpenChannel,
  onEdit,
  onRunNow,
  onToggleEnabled,
}: {
  readonly routine: RoutineView
  readonly channelName: string | null
  readonly isRunningAction: boolean
  readonly onOpenDetail: () => void
  readonly onOpenChannel: (channelId: string) => void
  readonly onEdit: (focus?: ScheduledTaskFocusSection) => void
  readonly onRunNow: () => void
  readonly onToggleEnabled: (enabled: boolean) => void
}): ReactElement {
  const category = getRoutineTriggerCategory(routine)
  const isEvent = category === "event"
  const shortDesc = extractShortDescription(routine.prompt)
  const triggerLabel = formatTriggerChipLabel(routine)
  const isRunning = Boolean(routine.hasActiveRun || isRunningAction)
  const isFailed = routine.enabled && routine.lastRunStatus === "failed"

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpenDetail}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          onOpenDetail()
        }
      }}
      className="group flex h-[42px] cursor-pointer items-center gap-3 rounded-md px-3 transition-colors duration-fast ease-out hover:bg-hover focus-visible:shadow-focus focus-visible:outline-none"
    >
      <span className="grid size-4 shrink-0 place-items-center">
        {renderRoutineIcon(category)}
      </span>

      <span className="max-w-[240px] shrink-0 truncate text-footnote font-medium text-primary">
        {routine.name}
      </span>

      {shortDesc ? (
        <span className="min-w-0 flex-1 truncate text-footnote text-muted">{shortDesc}</span>
      ) : (
        <span className="min-w-0 flex-1" />
      )}

      {/* Interactive chips */}
      <div
        className="hidden shrink-0 items-center gap-1.5 sm:flex"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => onEdit("trigger")}
          title="Edit trigger & schedule"
          className="inline-flex h-[22px] max-w-[164px] cursor-pointer items-center gap-1 rounded-md border border-line px-2 py-0.5 text-caption text-secondary transition-colors duration-fast ease-out hover:bg-selected hover:text-primary"
        >
          <Clock className="size-3 shrink-0 text-muted" />
          <span className="truncate">{triggerLabel}</span>
        </button>

        {routine.channelId && channelName ? (
          <button
            type="button"
            onClick={() => onOpenChannel(routine.channelId!)}
            title={`Open ${channelName}`}
            className="inline-flex h-[22px] max-w-[140px] cursor-pointer items-center gap-1 rounded-md border border-line px-2 py-0.5 text-caption text-secondary transition-colors duration-fast ease-out hover:bg-selected hover:text-primary"
          >
            <Hash className="size-3 shrink-0 text-muted" />
            <span className="truncate">{channelName}</span>
          </button>
        ) : routine.watchTarget ? (
          <button
            type="button"
            onClick={() => onEdit("trigger")}
            title={routine.watchTarget}
            className="inline-flex h-[22px] max-w-[140px] cursor-pointer items-center gap-1 rounded-md border border-line px-2 py-0.5 text-caption text-secondary transition-colors duration-fast ease-out hover:bg-selected hover:text-primary"
          >
            <Zap className="size-3 shrink-0 text-muted" />
            <span className="truncate">{formatWatchTargetShort(routine.watchTarget)}</span>
          </button>
        ) : null}
      </div>

      {/* Right-aligned status / next-run column with hover quick actions (zero layout shift) */}
      <div
        className="flex w-[120px] shrink-0 items-center justify-end gap-1.5"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {isRunning ? (
          <span className="inline-flex items-center gap-1.5 text-caption text-info">
            <Loader2 className="size-3 animate-spin shrink-0" />
            <span>Running now</span>
          </span>
        ) : !routine.enabled ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onEdit()}
              title="Edit routine"
              aria-label={`Edit ${routine.name}`}
              className="hidden size-6 cursor-pointer place-items-center rounded-md text-secondary transition-colors duration-fast ease-out hover:bg-selected hover:text-primary group-hover:grid group-focus-within:grid"
            >
              <Pencil className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onToggleEnabled(true)}
              className="inline-flex h-6 cursor-pointer items-center rounded-md px-2 text-caption text-secondary transition-colors duration-fast ease-out hover:bg-selected hover:text-primary"
            >
              Enable
            </button>
          </div>
        ) : (
          <>
            {/* Default status / next run label (hidden on hover when quick actions appear) */}
            <div className="flex items-center justify-end group-hover:hidden group-focus-within:hidden">
              {isFailed ? (
                <button
                  type="button"
                  onClick={onOpenDetail}
                  className="inline-flex cursor-pointer items-center gap-1 text-caption text-danger hover:underline"
                >
                  <AlertTriangle className="size-3 shrink-0" />
                  <span>Failed</span>
                </button>
              ) : (
                <span className="text-caption text-secondary tabular-nums">
                  {formatNextRunCompact(routine.nextRunAt, isEvent)}
                </span>
              )}
            </div>

            {/* Hover quick actions */}
            <div className="hidden items-center justify-end gap-0.5 group-hover:flex group-focus-within:flex">
              <button
                type="button"
                onClick={onRunNow}
                title={isFailed ? "Retry now" : "Run now"}
                aria-label={`Run ${routine.name} now`}
                className="grid size-6 cursor-pointer place-items-center rounded-md text-secondary transition-colors duration-fast ease-out hover:bg-selected hover:text-primary"
              >
                <Play className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onToggleEnabled(false)}
                title="Pause routine"
                aria-label={`Pause ${routine.name}`}
                className="grid size-6 cursor-pointer place-items-center rounded-md text-secondary transition-colors duration-fast ease-out hover:bg-selected hover:text-primary"
              >
                <Pause className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onEdit()}
                title="Edit routine"
                aria-label={`Edit ${routine.name}`}
                className="grid size-6 cursor-pointer place-items-center rounded-md text-secondary transition-colors duration-fast ease-out hover:bg-selected hover:text-primary"
              >
                <Pencil className="size-3.5" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function TemplateCard({
  template,
  onSelect,
}: {
  readonly template: RoutineTemplate
  readonly onSelect: (template: RoutineTemplate) => void
}): ReactElement {
  return (
    <button
      type="button"
      onClick={() => onSelect(template)}
      className="group flex w-full cursor-pointer items-start gap-3 rounded-lg border border-subtle bg-soft p-3 text-left transition-colors duration-fast ease-out hover:bg-hover focus-visible:shadow-focus focus-visible:outline-none"
    >
      <span className="relative mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-control text-secondary transition-colors duration-fast ease-out group-hover:bg-selected group-hover:text-primary">
        <span className="absolute inset-0 flex items-center justify-center transition-opacity duration-fast ease-out group-hover:opacity-0">
          {renderTemplateIcon(template.icon)}
        </span>
        <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-fast ease-out group-hover:opacity-100">
          <Plus className="size-4" />
        </span>
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-footnote font-medium text-primary">{template.name}</span>
          <span className="shrink-0 text-caption text-muted">{template.scheduleLabel}</span>
        </div>
        <p className="mt-0.5 mb-0 line-clamp-2 text-caption text-secondary">
          {template.description}
        </p>
      </div>
    </button>
  )
}

export function ScheduledTasksPage(): ReactElement {
  const navigate = useNavigate()
  const sessions = useSessions()

  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [triggerFilter, setTriggerFilter] = useState<TriggerFilter>("all")
  const [collapsedGroups, setCollapsedGroups] = useState<Readonly<Record<GroupKey, boolean>>>({
    schedule: false,
    event: false,
    builtin: false,
    off: true,
  })
  const [modalOpen, setModalOpen] = useState(false)
  const [modalDraft, setModalDraft] = useState<ScheduledTaskDraft | null>(null)
  const [modalFocus, setModalFocus] = useState<ScheduledTaskFocusSection | undefined>(undefined)
  const [runningIds, setRunningIds] = useState<ReadonlySet<string>>(() => new Set())
  const searchInputRef = useRef<HTMLInputElement>(null)

  const routinesQuery = useRoutinesQuery()
  const upsertRoutine = useRoutineUpsertMutation()
  const runNow = useRoutineRunNowMutation()

  const routines = routinesQuery.data ?? []

  const channelTitleById = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of sessions) {
      map.set(s.id, s.title || s.plainTitle || s.id)
    }
    return map
  }, [sessions])

  const activeFilterCount =
    (statusFilter !== "all" ? 1 : 0) + (triggerFilter !== "all" ? 1 : 0)
  const hasAnyFilterOrSearch = activeFilterCount > 0 || searchQuery.trim().length > 0

  const groupedRoutines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const buckets: Record<GroupKey, RoutineView[]> = {
      schedule: [],
      event: [],
      builtin: [],
      off: [],
    }

    for (const routine of routines) {
      if (statusFilter === "enabled" && !routine.enabled) continue
      if (statusFilter === "attention" && !(routine.enabled && routine.lastRunStatus === "failed")) {
        continue
      }

      const category = getRoutineTriggerCategory(routine)
      if (triggerFilter !== "all" && category !== triggerFilter) continue

      if (q) {
        const channelTitle = routine.channelId ? (channelTitleById.get(routine.channelId) ?? "") : ""
        const hay = `${routine.name} ${routine.prompt} ${channelTitle} ${routine.watchTarget ?? ""}`.toLowerCase()
        if (!hay.includes(q)) continue
      }

      buckets[getRoutineGroup(routine)].push(routine)
    }

    for (const key of Object.keys(buckets) as GroupKey[]) {
      buckets[key].sort((a, b) => {
        if (a.hasActiveRun && !b.hasActiveRun) return -1
        if (!a.hasActiveRun && b.hasActiveRun) return 1
        const aNext = a.enabled && a.nextRunAt ? a.nextRunAt : Number.MAX_SAFE_INTEGER
        const bNext = b.enabled && b.nextRunAt ? b.nextRunAt : Number.MAX_SAFE_INTEGER
        if (aNext !== bNext) return aNext - bNext
        return a.name.localeCompare(b.name)
      })
    }

    return buckets
  }, [routines, statusFilter, triggerFilter, searchQuery, channelTitleById])

  const totalVisible =
    groupedRoutines.schedule.length +
    groupedRoutines.event.length +
    groupedRoutines.builtin.length +
    groupedRoutines.off.length

  const toggleGroup = (key: GroupKey) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const openNewModal = (draft: ScheduledTaskDraft | null = null) => {
    setModalDraft(draft)
    setModalFocus("name")
    setModalOpen(true)
  }

  const openEditModal = (routine: RoutineView, focus?: ScheduledTaskFocusSection) => {
    setModalDraft(routineToDraft(routine))
    setModalFocus(focus)
    setModalOpen(true)
  }

  const handleTemplateSelect = (template: RoutineTemplate) => {
    startYukiRoutineSetup(navigate, template.setupPrompt, template.name)
  }

  const handleOpenChannel = (targetChannelId: string) => {
    if (targetChannelId === MAIN_THREAD_ID) {
      void navigate({ to: "/" })
    } else {
      void navigate({ to: "/t/$id", params: { id: targetChannelId } })
    }
  }

  const handleToggleEnabled = (routine: RoutineView, enabled: boolean) => {
    void upsertRoutine
      .mutateAsync({
        routine: {
          id: routine.id,
          name: routine.name,
          schedule: routine.schedule,
          scheduleType: routine.scheduleType,
          prompt: routine.prompt,
          checkScript: routine.checkScript ?? null,
          quietIfUnchanged: routine.quietIfUnchanged,
          enabled,
          channelId: routine.channelId ?? null,
          watchKind: routine.watchKind ?? null,
          watchTarget: routine.watchTarget ?? null,
          autoDeleteOnMatch: routine.autoDeleteOnMatch,
          surfaceId: routine.surfaceId ?? null,
        },
      })
      .then(() => {
        toast.success(enabled ? `Enabled "${routine.name}"` : `Paused "${routine.name}"`)
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : `Failed to update "${routine.name}"`)
      })
  }

  const handleRunNow = (routine: RoutineView) => {
    setRunningIds((prev) => {
      const next = new Set(prev)
      next.add(routine.id)
      return next
    })
    void runNow
      .mutateAsync({ routineId: routine.id })
      .then(() => {
        toast.success(`Started "${routine.name}"`)
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : `Failed to run "${routine.name}"`)
      })
      .finally(() => {
        setRunningIds((prev) => {
          const next = new Set(prev)
          next.delete(routine.id)
          return next
        })
      })
  }

  return (
    <div className="h-full overflow-x-hidden overflow-y-auto tk-scroll">
      <div className="mx-auto w-full max-w-[840px] px-6 pt-16 pb-16 md:pt-24">
        {/* Header row */}
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <h1 className="m-0 font-title text-display font-normal tracking-tight text-primary">
            Routines
          </h1>

          <div className="flex items-center gap-1.5">
            {searchOpen ? (
              <div className="flex h-7 items-center gap-1.5 rounded-md border border-subtle bg-soft px-2">
                <Search className="size-3.5 shrink-0 text-muted" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setSearchQuery("")
                      setSearchOpen(false)
                    }
                  }}
                  placeholder="Search routines…"
                  aria-label="Search routines"
                  autoFocus
                  className="w-36 bg-transparent text-base text-primary outline-none placeholder:text-muted pointer-fine:text-footnote sm:w-44"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("")
                    setSearchOpen(false)
                  }}
                  aria-label="Clear search"
                  className="grid size-4 cursor-pointer place-items-center rounded-sm text-muted hover:text-primary"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSearchOpen(true)
                  requestAnimationFrame(() => searchInputRef.current?.focus())
                }}
                title="Search routines"
                aria-label="Search routines"
                className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md bg-soft text-secondary transition-colors duration-fast ease-out hover:bg-hover hover:text-primary"
              >
                <Search className="size-3.5" />
              </button>
            )}

            {/* Filter popover */}
            <Popover>
              <PopoverTrigger
                type="button"
                aria-label="Filter routines"
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-footnote transition-colors duration-fast ease-out",
                  activeFilterCount > 0
                    ? "bg-selected text-primary hover:bg-selected-hover"
                    : "bg-soft text-secondary hover:bg-hover hover:text-primary",
                )}
              >
                <Filter className="size-3.5" />
                <span>Filter</span>
                {activeFilterCount > 0 ? (
                  <span className="grid size-4 place-items-center rounded-full bg-accent-solid text-3xs font-medium text-on-accent tabular-nums">
                    {activeFilterCount}
                  </span>
                ) : null}
              </PopoverTrigger>
              <PopoverContent align="end" width="sm" padding="compact">
                <div className="space-y-3 p-1">
                  <div>
                    <div className="px-2 py-1 text-caption text-muted">Status</div>
                    <div className="space-y-0.5">
                      {STATUS_FILTER_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setStatusFilter(opt.value)}
                          className={cn(
                            "flex h-7 w-full cursor-pointer items-center justify-between rounded-md px-2 text-footnote transition-colors duration-fast ease-out",
                            statusFilter === opt.value
                              ? "bg-selected text-primary"
                              : "text-secondary hover:bg-hover hover:text-primary",
                          )}
                        >
                          <span>{opt.label}</span>
                          {statusFilter === opt.value ? <Check className="size-3.5" /> : null}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-subtle pt-2">
                    <div className="px-2 py-1 text-caption text-muted">Trigger</div>
                    <div className="space-y-0.5">
                      {TRIGGER_FILTER_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setTriggerFilter(opt.value)}
                          className={cn(
                            "flex h-7 w-full cursor-pointer items-center justify-between rounded-md px-2 text-footnote transition-colors duration-fast ease-out",
                            triggerFilter === opt.value
                              ? "bg-selected text-primary"
                              : "text-secondary hover:bg-hover hover:text-primary",
                          )}
                        >
                          <span>{opt.label}</span>
                          {triggerFilter === opt.value ? <Check className="size-3.5" /> : null}
                        </button>
                      ))}
                    </div>
                  </div>

                  {activeFilterCount > 0 ? (
                    <div className="border-t border-subtle pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setStatusFilter("all")
                          setTriggerFilter("all")
                        }}
                        className="flex h-7 w-full cursor-pointer items-center justify-center rounded-md text-caption text-secondary transition-colors duration-fast ease-out hover:bg-hover hover:text-primary"
                      >
                        Reset filters
                      </button>
                    </div>
                  ) : null}
                </div>
              </PopoverContent>
            </Popover>

            {/* + New routine dropdown */}
            <Menu>
              <MenuTrigger className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent-solid px-2.5 text-footnote font-medium text-on-accent transition-colors duration-fast ease-out hover:bg-accent-hover">
                <Plus className="size-3.5" />
                <span>New routine</span>
                <ChevronDown className="size-3 opacity-80" />
              </MenuTrigger>
              <MenuContent align="end" width="content">
                <MenuItem
                  onClick={() =>
                    startYukiRoutineSetup(navigate, DEFAULT_YUKI_SETUP_PROMPT, "New routine")
                  }
                >
                  <Sparkles className="size-4" />
                  <span>Ask Yuki</span>
                </MenuItem>
                <MenuItem onClick={() => openNewModal(null)}>
                  <PenLine className="size-4" />
                  <span>Set up manually</span>
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </div>

        {/* Main list states */}
        {routinesQuery.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-8 w-full rounded-md" />
            {Array.from({ length: 4 }).map((_, idx) => (
              <Skeleton key={idx} className="h-[42px] w-full rounded-md" />
            ))}
          </div>
        ) : routinesQuery.isError ? (
          <div className="flex flex-col items-center rounded-xl border border-subtle bg-soft px-6 py-10 text-center">
            <div className="text-body text-primary">Couldn’t load routines.</div>
            <div className="mt-1 text-footnote text-secondary">
              {routinesQuery.error instanceof Error
                ? routinesQuery.error.message
                : "Please try again."}
            </div>
            <button
              type="button"
              onClick={() => void routinesQuery.refetch()}
              disabled={routinesQuery.isFetching}
              className="mt-4 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-control px-3 text-footnote text-primary transition-colors duration-fast ease-out hover:bg-control-hover disabled:opacity-disabled"
            >
              <RefreshCw
                className={cn("size-3.5", routinesQuery.isFetching && "animate-spin")}
              />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          <>
            {routines.length === 0 ? (
              <div className="flex flex-col items-center rounded-xl border border-subtle bg-soft px-6 py-10 text-center">
                <span className="grid size-10 place-items-center rounded-lg bg-control text-secondary">
                  <Clock className="size-5" />
                </span>
                <div className="mt-3 text-body font-medium text-primary">No routines yet</div>
                <div className="mt-1 max-w-sm text-footnote text-secondary">
                  Automate recurring briefs, inbox triage, or monitoring on a schedule or event.
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      startYukiRoutineSetup(navigate, DEFAULT_YUKI_SETUP_PROMPT, "New routine")
                    }
                    className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-accent-solid px-3 text-footnote font-medium text-on-accent transition-colors duration-fast ease-out hover:bg-accent-hover"
                  >
                    <Sparkles className="size-3.5" />
                    <span>Ask Yuki</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewModal(null)}
                    className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-control px-3 text-footnote text-primary transition-colors duration-fast ease-out hover:bg-control-hover"
                  >
                    Set up manually
                  </button>
                </div>
              </div>
            ) : totalVisible === 0 ? (
              <div className="flex flex-col items-center rounded-xl border border-subtle bg-soft px-6 py-8 text-center">
                <div className="text-body text-primary">No matching routines</div>
                <div className="mt-1 text-footnote text-secondary">
                  Try adjusting your search or filter settings.
                </div>
                {hasAnyFilterOrSearch ? (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter("all")
                      setTriggerFilter("all")
                      setSearchQuery("")
                    }}
                    className="mt-3 inline-flex h-7 cursor-pointer items-center rounded-md bg-control px-3 text-footnote text-primary transition-colors duration-fast ease-out hover:bg-control-hover"
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="-mx-3 space-y-2">
                {GROUP_META.map((group) => {
                  const items = groupedRoutines[group.key]
                  if (items.length === 0) return null
                  const isCollapsed = collapsedGroups[group.key]

                  return (
                    <section key={group.key} aria-label={group.label}>
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.key)}
                        aria-expanded={!isCollapsed}
                        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md bg-soft px-3 text-left transition-colors duration-fast ease-out select-none hover:bg-hover"
                      >
                        <span className="grid size-3.5 shrink-0 place-items-center text-muted">
                          {isCollapsed ? (
                            <ChevronRight className="size-3.5" />
                          ) : (
                            <ChevronDown className="size-3.5" />
                          )}
                        </span>
                        <span className="text-footnote font-medium text-primary">
                          {group.label}
                        </span>
                        <span className="text-caption text-muted tabular-nums">
                          {items.length}
                        </span>
                        {group.columnLabel ? (
                          <span className="ml-auto w-[120px] text-right text-caption text-muted">
                            {group.columnLabel}
                          </span>
                        ) : null}
                      </button>

                      {!isCollapsed ? (
                        <div className="mt-0.5 space-y-0.5">
                          {items.map((routine) => (
                            <RoutineRow
                              key={routine.id}
                              routine={routine}
                              channelName={
                                routine.channelId
                                  ? (channelTitleById.get(routine.channelId) ?? "Channel")
                                  : null
                              }
                              isRunningAction={runningIds.has(routine.id)}
                              onOpenDetail={() => {
                                void navigate({
                                  to: "/routines/$id",
                                  params: { id: routine.id },
                                })
                              }}
                              onOpenChannel={handleOpenChannel}
                              onEdit={(focus) => openEditModal(routine, focus)}
                              onRunNow={() => handleRunNow(routine)}
                              onToggleEnabled={(enabled) => handleToggleEnabled(routine, enabled)}
                            />
                          ))}
                        </div>
                      ) : null}
                    </section>
                  )
                })}
              </div>
            )}

            {/* Subtle Start from a template section */}
            <section className="mt-12">
              <div className="mb-3 flex items-baseline justify-between gap-2">
                <h2 className="m-0 font-title text-heading font-normal text-primary">
                  Start from a template
                </h2>
                <span className="text-caption text-muted">
                  Ready to set up, customize anything after
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {ROUTINE_TEMPLATES.map((tpl) => (
                  <TemplateCard key={tpl.id} template={tpl} onSelect={handleTemplateSelect} />
                ))}
              </div>
            </section>
          </>
        )}
      </div>

      <ScheduledTaskModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        initialDraft={modalDraft}
        initialFocus={modalFocus}
      />
    </div>
  )
}
