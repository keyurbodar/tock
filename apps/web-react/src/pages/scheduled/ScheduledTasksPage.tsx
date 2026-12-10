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
  Pause,
  Pencil,
  PenLine,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
  Zap,
} from "lucide-react"
import { type ReactElement, useMemo, useRef, useState } from "react"
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  Skeleton,
  menuItemClass,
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
  type RoutineUpsertWithMeta,
  type RoutineViewWithMeta,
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
  const meta = routine as RoutineViewWithMeta
  if (meta.triggerKind === "builtin" || routine.id.startsWith("builtin:")) return "builtin"
  if (
    meta.triggerKind === "event" ||
    meta.triggerKind === "telegram" ||
    meta.triggerKind === "webhook"
  ) {
    return "event"
  }
  if (routine.watchKind) return "event"
  if (routine.watchTarget?.startsWith("webhook:")) return "event"
  if (routine.surfaceId && routine.surfaceId.toLowerCase().includes("telegram")) return "event"
  return "schedule"
}

function getRoutineGroup(routine: RoutineView): GroupKey {
  if (!routine.enabled) return "off"
  return getRoutineTriggerCategory(routine)
}

function isShoutingLine(line: string): boolean {
  const letters = line.replace(/[^a-zA-Z]/g, "")
  if (letters.length < 6) return false
  const upper = letters.replace(/[^A-Z]/g, "").length
  return upper / letters.length >= 0.72
}

function cleanPromptLine(raw: string): string {
  return raw
    .replace(/^#+\s*/, "")
    .replace(/^[-*•]\s+/, "")
    .replace(/^>\s+/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}

function getRoutineShortDescription(routine: RoutineView): string {
  const meta = routine as RoutineViewWithMeta
  const explicit = meta.description?.trim()
  if (explicit) return explicit

  const lines = routine.prompt
    .split(/\r?\n/)
    .map(cleanPromptLine)
    .filter((l) => l.length > 0)

  if (lines.length === 0) return ""

  const calmLine = lines.find((l) => !isShoutingLine(l))
  if (calmLine) {
    const firstSentence = calmLine.split(/(?<=[.!?])\s+/)[0] ?? calmLine
    return firstSentence.length > 110 ? `${firstSentence.slice(0, 107).trimEnd()}…` : firstSentence
  }

  const fallback = lines[0]!
  const softened = fallback.charAt(0).toUpperCase() + fallback.slice(1).toLowerCase()
  return softened.length > 110 ? `${softened.slice(0, 107).trimEnd()}…` : softened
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
  const meta = routine as RoutineViewWithMeta
  if (meta.triggerKind === "telegram") return "Telegram message"
  if (meta.triggerKind === "webhook" || routine.watchTarget?.startsWith("webhook:")) {
    return "Webhook"
  }
  if (routine.watchKind === "url") return "Page changes"
  if (routine.watchKind === "mcp") return "MCP event"
  if (routine.watchKind === "script") return "Script watch"
  if (routine.surfaceId && routine.surfaceId.toLowerCase().includes("telegram")) {
    return "Telegram message"
  }
  return formatScheduleSummary(routine.scheduleType, routine.schedule)
}

function formatWatchTargetShort(target: string): string {
  if (target.startsWith("webhook:")) return target.slice("webhook:".length) || "webhook"
  try {
    const parsed = new URL(target)
    return parsed.host.replace(/^www\./, "")
  } catch {
    return target.length > 22 ? `${target.slice(0, 22)}…` : target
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
  const shortDesc = getRoutineShortDescription(routine)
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
        const meta = routine as RoutineViewWithMeta
        const channelTitle = routine.channelId ? (channelTitleById.get(routine.channelId) ?? "") : ""
        const hay = `${routine.name} ${meta.description ?? ""} ${routine.prompt} ${channelTitle} ${routine.watchTarget ?? ""}`.toLowerCase()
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

  const handleOpenChannel = (targetChannelId: string) => {
    if (targetChannelId === MAIN_THREAD_ID) {
      void navigate({ to: "/" })
    } else {
      void navigate({ to: "/t/$id", params: { id: targetChannelId } })
    }
  }

  const handleToggleEnabled = (routine: RoutineView, enabled: boolean) => {
    const meta = routine as RoutineViewWithMeta
    const payload: RoutineUpsertWithMeta = {
      id: routine.id,
      name: routine.name,
      ...(meta.description !== undefined ? { description: meta.description } : {}),
      ...(meta.triggerKind !== undefined ? { triggerKind: meta.triggerKind } : {}),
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
    }
    void upsertRoutine
      .mutateAsync({ routine: payload })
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

            {/* Filter menu */}
            <Menu>
              <MenuTrigger
                aria-label="Filter routines"
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-footnote outline-none transition-colors duration-fast ease-out",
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
              </MenuTrigger>
              <MenuContent align="end" width="default">
                <MenuGroup>
                  <MenuGroupLabel>Status</MenuGroupLabel>
                  <MenuRadioGroup
                    value={statusFilter}
                    onValueChange={(value) => setStatusFilter(value as StatusFilter)}
                  >
                    {STATUS_FILTER_OPTIONS.map((opt) => (
                      <MenuRadioItem
                        key={opt.value}
                        value={opt.value}
                        className={cn(
                          menuItemClass,
                          "justify-between",
                          statusFilter !== opt.value && "text-secondary",
                        )}
                      >
                        <span>{opt.label}</span>
                        {statusFilter === opt.value ? (
                          <Check className="size-3.5 shrink-0 text-primary" />
                        ) : null}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>

                <MenuSeparator />

                <MenuGroup>
                  <MenuGroupLabel>Trigger</MenuGroupLabel>
                  <MenuRadioGroup
                    value={triggerFilter}
                    onValueChange={(value) => setTriggerFilter(value as TriggerFilter)}
                  >
                    {TRIGGER_FILTER_OPTIONS.map((opt) => (
                      <MenuRadioItem
                        key={opt.value}
                        value={opt.value}
                        className={cn(
                          menuItemClass,
                          "justify-between",
                          triggerFilter !== opt.value && "text-secondary",
                        )}
                      >
                        <span>{opt.label}</span>
                        {triggerFilter === opt.value ? (
                          <Check className="size-3.5 shrink-0 text-primary" />
                        ) : null}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>

                {activeFilterCount > 0 ? (
                  <>
                    <MenuSeparator />
                    <MenuItem
                      onClick={() => {
                        setStatusFilter("all")
                        setTriggerFilter("all")
                      }}
                      className="text-secondary"
                    >
                      <span>Reset filters</span>
                    </MenuItem>
                  </>
                ) : null}
              </MenuContent>
            </Menu>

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
