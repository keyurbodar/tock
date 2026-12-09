import { useNavigate, useSearch } from "@tanstack/react-router"
import {
  ArrowUpDown,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Filter,
  Mail,
  PenLine,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  TrendingUp,
  X,
} from "lucide-react"
import { type ReactElement, useMemo, useRef, useState } from "react"
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Skeleton,
  Switch,
  toast,
} from "~/components/ui"
import { cn } from "~/lib/utils"
import {
  EXPLORE_PAGE_INNER_CLASS,
  EXPLORE_PAGE_SHELL_CLASS,
  ICON_BUTTON_CLASS,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
} from "~/pages/explore/explore-shared"
import {
  type RoutineView,
  useRoutineUpsertMutation,
  useRoutinesQuery,
} from "~/state/queries"
import {
  DEFAULT_YUKI_SETUP_PROMPT,
  type ScheduledTaskDraft,
  ScheduledTaskModal,
  formatScheduleSummary,
  startYukiRoutineSetup,
} from "./ScheduledTaskModal"

type StatusFilter = "all" | "active" | "paused" | "failed"
type SortBy = "name" | "nextRun"

interface RoutineTemplate {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly scheduleLabel: string
  readonly peekTitle: string
  readonly peekSubtitle?: string
  readonly peekVariant: "checklist" | "dots" | "avatars" | "ring" | "lines"
  readonly icon: "sun" | "mail" | "calendar" | "trending" | "pen" | "radar"
  readonly setupPrompt: string
}

const ROUTINE_TEMPLATES: readonly RoutineTemplate[] = [
  {
    id: "daily-briefing",
    name: "Daily briefing",
    description: "What needs your attention today across calendar, email, and messages.",
    scheduleLabel: "Weekdays at 8:00 AM",
    peekTitle: "Today’s brief",
    peekVariant: "checklist",
    icon: "sun",
    setupPrompt:
      "Set up a Daily briefing routine for me (weekdays at 8:00 AM) that summarizes what needs my attention today across calendar, email, and messages. Ask me 1–2 quick clarifying questions if needed, then create the routine.",
  },
  {
    id: "inbox-triage",
    name: "Inbox triage",
    description: "Categorize your inbox and draft replies to anything urgent.",
    scheduleLabel: "Weekdays at 8:00 AM",
    peekTitle: "High priority",
    peekVariant: "dots",
    icon: "mail",
    setupPrompt:
      "Set up an Inbox triage routine for me (weekdays at 8:00 AM) that categorizes my inbox, flags urgent threads waiting on a reply, and drafts responses. Ask me 1–2 quick clarifying questions if needed, then create the routine.",
  },
  {
    id: "meeting-prep",
    name: "Meeting prep",
    description:
      "A short brief before each meeting on your calendar, covering attendees, context, and agenda.",
    scheduleLabel: "Weekdays at 8:00 AM",
    peekTitle: "Product review",
    peekSubtitle: "11:00 AM",
    peekVariant: "avatars",
    icon: "calendar",
    setupPrompt:
      "Set up a Meeting prep routine for me (weekdays at 8:00 AM) that prepares a short brief before each meeting on my calendar covering attendees, context, and agenda. Ask me 1–2 quick clarifying questions if needed, then create the routine.",
  },
  {
    id: "weekly-review",
    name: "Weekly review",
    description: "A Friday summary of what happened this week.",
    scheduleLabel: "Every Friday at 4:00 PM",
    peekTitle: "5 completed",
    peekVariant: "ring",
    icon: "trending",
    setupPrompt:
      "Set up a Weekly review routine for me (every Friday at 4:00 PM) that summarizes what shipped and happened this week along with open blockers and next week’s priorities. Ask me 1–2 quick clarifying questions if needed, then create the routine.",
  },
  {
    id: "content-ideas",
    name: "Content ideas",
    description: "Draft a few post ideas each week from the latest news in your industry.",
    scheduleLabel: "Every Monday at 9:00 AM",
    peekTitle: "3 post ideas",
    peekVariant: "lines",
    icon: "pen",
    setupPrompt:
      "Set up a Content ideas routine for me (every Monday at 9:00 AM) that drafts post ideas each week from the latest news in my industry. Ask me what industry, topics, and channels to target, then create the routine.",
  },
  {
    id: "monitor-topic",
    name: "Monitor a topic",
    description: "Watch for news or mentions of a topic, competitor, or keyword.",
    scheduleLabel: "Daily at 9:00 AM",
    peekTitle: "Mentioned on a podcast",
    peekVariant: "lines",
    icon: "radar",
    setupPrompt:
      "Set up a Monitor a topic routine for me (daily at 9:00 AM) that watches for news or mentions of a topic, competitor, or keyword and stays quiet if nothing notable changed. Ask me what to monitor, then create the routine.",
  },
]

const STATUS_FILTER_OPTIONS: readonly { readonly value: StatusFilter; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "failed", label: "Failed" },
]

const SORT_OPTIONS: readonly { readonly value: SortBy; readonly label: string }[] = [
  { value: "nextRun", label: "Next run" },
  { value: "name", label: "Name" },
]

function renderTemplateIcon(icon: RoutineTemplate["icon"]): ReactElement {
  const cls = "size-[17px]"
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

function formatNextRunShort(ts: number): string {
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

  if (dayDiff === 0) return `today, ${timePart}`
  if (dayDiff === 1) return `tomorrow, ${timePart}`
  return target.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })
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
      className="group relative flex min-h-[116px] w-full cursor-pointer gap-3.5 overflow-hidden rounded-[10px] p-2.5 pb-3 text-left transition-colors duration-fast ease-out hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-none"
    >
      <span className="relative grid size-[34px] shrink-0 place-items-center rounded-[9px] bg-surface-card text-secondary transition-colors duration-fast ease-out group-hover:bg-fill-ghost-selected">
        <span className="absolute inset-0 grid place-items-center transition-opacity duration-fast ease-out group-hover:opacity-0">
          {renderTemplateIcon(template.icon)}
        </span>
        <span className="absolute inset-0 grid place-items-center text-primary opacity-0 transition-opacity duration-fast ease-out group-hover:opacity-100">
          <Plus className="size-[17px]" />
        </span>
      </span>

      <div className="min-w-0 flex-1 pr-1">
        <div className="text-body text-primary">{template.name}</div>
        <div className="mt-0.5 line-clamp-2 text-footnote text-secondary">
          {template.description}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-caption text-secondary">
          <Clock className="size-3.5 shrink-0 text-muted" />
          <span className="truncate">{template.scheduleLabel}</span>
        </div>
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 -bottom-[34px] h-[72px] w-[132px] translate-y-[18px] rotate-2 rounded-[9px] bg-surface-2 px-2.5 py-2 opacity-0 shadow-panel transition-[transform,opacity] duration-base ease-out group-hover:translate-y-0 group-hover:opacity-100"
      >
        <div className="mb-1.5 truncate text-2xs text-primary">{template.peekTitle}</div>
        {template.peekVariant === "checklist" ? (
          <>
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="grid size-2.5 shrink-0 place-items-center rounded-[3px] bg-tint-blue text-tint-blue">
                <Check className="size-2" />
              </span>
              <span className="block h-[5px] flex-1 rounded-[3px] bg-fill-secondary-hover" />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="size-2.5 shrink-0 rounded-[3px] shadow-card-ring" />
              <span className="block h-[5px] flex-1 rounded-[3px] bg-fill-secondary" />
            </div>
          </>
        ) : template.peekVariant === "dots" ? (
          <>
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="size-1.5 shrink-0 rounded-full bg-fill-danger" />
              <span className="block h-[5px] w-3/5 rounded-[3px] bg-fill-secondary-hover" />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="size-1.5 shrink-0 rounded-full bg-fill-success" />
              <span className="block h-[5px] flex-1 rounded-[3px] bg-fill-secondary" />
            </div>
          </>
        ) : template.peekVariant === "avatars" ? (
          <div className="space-y-1.5">
            {template.peekSubtitle ? (
              <div className="text-3xs text-muted">{template.peekSubtitle}</div>
            ) : null}
            <div className="flex items-center gap-2">
              <div className="flex">
                <span className="-mr-1 size-3.5 rounded-full bg-tint-blue shadow-card-ring" />
                <span className="-mr-1 size-3.5 rounded-full bg-tint-orange shadow-card-ring" />
                <span className="size-3.5 rounded-full bg-tint-aqua shadow-card-ring" />
              </div>
              <span className="block h-[5px] flex-1 rounded-[3px] bg-fill-secondary-hover" />
            </div>
          </div>
        ) : template.peekVariant === "ring" ? (
          <div className="flex items-center gap-2">
            <span className="size-3 shrink-0 rounded-full border-2 border-fill-success" />
            <span className="block h-[5px] w-1/2 rounded-[3px] bg-fill-secondary-hover" />
          </div>
        ) : (
          <>
            <div className="mb-1.5">
              <span className="block h-[5px] w-full rounded-[3px] bg-fill-secondary-hover" />
            </div>
            <div>
              <span className="block h-[5px] w-3/5 rounded-[3px] bg-fill-secondary" />
            </div>
          </>
        )}
      </div>
    </button>
  )
}

function RoutineRow({
  routine,
  onOpen,
  onToggleEnabled,
}: {
  readonly routine: RoutineView
  readonly onOpen: () => void
  readonly onToggleEnabled: (checked: boolean) => void
}): ReactElement {
  const runCount = routine.runCount ?? 0
  const hasActiveRun = Boolean(routine.hasActiveRun)
  const lastFailed = routine.lastRunStatus === "failed"

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          onOpen()
        }
      }}
      className="group -mx-2 flex cursor-pointer items-center gap-3.5 rounded-[10px] px-2 py-2.5 transition-colors duration-fast ease-out hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-none"
    >
      <span className="grid size-[34px] shrink-0 place-items-center rounded-[9px] bg-surface-card text-secondary">
        <Clock className="size-[17px]" />
      </span>

      <div className="min-w-0 flex-1">
        <div className="truncate text-body text-primary">{routine.name}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-footnote text-secondary">
          <span>{formatScheduleSummary(routine.scheduleType, routine.schedule)}</span>
          {runCount > 0 ? (
            <>
              <span className="text-muted" aria-hidden="true">
                ·
              </span>
              <span>
                {runCount} {runCount === 1 ? "run" : "runs"}
              </span>
            </>
          ) : null}
          {hasActiveRun ? (
            <>
              <span className="text-muted" aria-hidden="true">
                ·
              </span>
              <span className="text-primary">Running now</span>
            </>
          ) : !routine.enabled ? (
            <>
              <span className="text-muted" aria-hidden="true">
                ·
              </span>
              <span className="text-muted">Paused</span>
            </>
          ) : lastFailed ? (
            <>
              <span className="text-muted" aria-hidden="true">
                ·
              </span>
              <span className="text-danger">Last run failed</span>
            </>
          ) : routine.nextRunAt ? (
            <>
              <span className="text-muted" aria-hidden="true">
                ·
              </span>
              <span>Next {formatNextRunShort(routine.nextRunAt)}</span>
            </>
          ) : null}
        </div>
      </div>

      <span className="hidden shrink-0 text-caption text-muted sm:inline">Auto</span>

      <div
        className="shrink-0"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Switch
          checked={routine.enabled}
          label={`Toggle ${routine.name}`}
          onCheckedChange={onToggleEnabled}
        />
      </div>

      <ChevronRight className="size-4 shrink-0 text-muted transition-colors duration-fast ease-out group-hover:text-secondary" />
    </div>
  )
}

export function ScheduledTasksPage(): ReactElement {
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as { readonly tab?: string }
  const [activeTab, setActiveTab] = useState<"yours" | "templates">(
    search.tab === "templates" ? "templates" : "yours",
  )
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [sortBy, setSortBy] = useState<SortBy>("nextRun")
  const [modalOpen, setModalOpen] = useState(false)
  const [modalDraft, setModalDraft] = useState<ScheduledTaskDraft | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const routinesQuery = useRoutinesQuery()
  const upsertRoutine = useRoutineUpsertMutation()

  const routines = routinesQuery.data ?? []

  const filteredRoutines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const filtered = routines.filter((routine) => {
      if (statusFilter === "active" && !routine.enabled) return false
      if (statusFilter === "paused" && routine.enabled) return false
      if (statusFilter === "failed" && routine.lastRunStatus !== "failed") return false
      if (q) {
        const hay = `${routine.name} ${routine.prompt}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    return [...filtered].sort((a, b) => {
      if (sortBy === "name") {
        return a.name.localeCompare(b.name)
      }
      const aNext = a.enabled && a.nextRunAt ? a.nextRunAt : Number.MAX_SAFE_INTEGER
      const bNext = b.enabled && b.nextRunAt ? b.nextRunAt : Number.MAX_SAFE_INTEGER
      if (aNext !== bNext) return aNext - bNext
      return a.name.localeCompare(b.name)
    })
  }, [routines, searchQuery, statusFilter, sortBy])

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return ROUTINE_TEMPLATES
    return ROUTINE_TEMPLATES.filter((t) =>
      `${t.name} ${t.description} ${t.scheduleLabel}`.toLowerCase().includes(q),
    )
  }, [searchQuery])

  const openNewModal = (draft: ScheduledTaskDraft | null = null) => {
    setModalDraft(draft)
    setModalOpen(true)
  }

  const handleTemplateSelect = (template: RoutineTemplate) => {
    startYukiRoutineSetup(navigate, template.setupPrompt, template.name)
  }

  const handleToggleEnabled = (routine: RoutineView, checked: boolean) => {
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
          enabled: checked,
          channelId: routine.channelId ?? null,
          watchKind: routine.watchKind ?? null,
          watchTarget: routine.watchTarget ?? null,
          autoDeleteOnMatch: routine.autoDeleteOnMatch,
          surfaceId: routine.surfaceId ?? null,
        },
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : `Failed to update "${routine.name}"`)
      })
  }

  const hasActiveFilters = statusFilter !== "all" || searchQuery.trim().length > 0

  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <h1 className="mt-1.5 mb-[22px] font-title text-display font-normal tracking-tight text-primary">
          Routines
        </h1>

        <div className="-mt-2 mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-hairline">
          <div role="tablist" className="flex gap-6 text-body">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "yours"}
              onClick={() => setActiveTab("yours")}
              className={cn(
                "-mb-px cursor-pointer border-b-2 pb-1.5 transition-colors duration-fast ease-out",
                activeTab === "yours"
                  ? "border-ink text-primary"
                  : "border-transparent text-secondary hover:text-primary",
              )}
            >
              Yours
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "templates"}
              onClick={() => setActiveTab("templates")}
              className={cn(
                "-mb-px cursor-pointer border-b-2 pb-1.5 transition-colors duration-fast ease-out",
                activeTab === "templates"
                  ? "border-ink text-primary"
                  : "border-transparent text-secondary hover:text-primary",
              )}
            >
              Templates
            </button>
          </div>

          <div className="mb-2 flex items-center gap-1">
            {searchOpen ? (
              <div className="mr-1 flex h-7 items-center gap-1.5 rounded-[8px] bg-fill-ghost-hover px-2">
                <Search className="size-3.5 shrink-0 text-muted" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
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
                  className="grid size-4 cursor-pointer place-items-center rounded text-muted hover:text-primary"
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
                className={ICON_BUTTON_CLASS}
              >
                <Search className="size-4" />
              </button>
            )}

            <Menu>
              <MenuTrigger
                className={cn(
                  ICON_BUTTON_CLASS,
                  "relative",
                  statusFilter !== "all" && "bg-fill-ghost-selected text-primary",
                )}
                aria-label="Filter routines"
                title="Filter routines"
              >
                <Filter className="size-4" />
                {statusFilter !== "all" ? (
                  <span className="absolute top-1 right-1 size-1.5 rounded-full bg-fill-accent" />
                ) : null}
              </MenuTrigger>
              <MenuContent align="end" width="content">
                {STATUS_FILTER_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} onClick={() => setStatusFilter(opt.value)}>
                    <span className="flex-1">{opt.label}</span>
                    {statusFilter === opt.value ? <Check className="size-3.5" /> : null}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>

            <Menu>
              <MenuTrigger
                className={ICON_BUTTON_CLASS}
                aria-label="Sort routines"
                title="Sort routines"
              >
                <ArrowUpDown className="size-4" />
              </MenuTrigger>
              <MenuContent align="end" width="content">
                {SORT_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} onClick={() => setSortBy(opt.value)}>
                    <span className="flex-1">{opt.label}</span>
                    {sortBy === opt.value ? <Check className="size-3.5" /> : null}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>

            <Menu>
              <MenuTrigger className={cn(PRIMARY_PILL_BUTTON_CLASS, "ml-1.5")}>
                <span>New routine</span>
                <ChevronDown className="size-3.5" />
              </MenuTrigger>
              <MenuContent align="end" width="content">
                <MenuItem
                  onClick={() =>
                    startYukiRoutineSetup(navigate, DEFAULT_YUKI_SETUP_PROMPT, "New routine")
                  }
                >
                  <Sparkles className="size-4" />
                  <span>Set up with Yuki</span>
                </MenuItem>
                <MenuItem onClick={() => openNewModal(null)}>
                  <Plus className="size-4" />
                  <span>Create manually</span>
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </div>

        {activeTab === "templates" ? (
          <div className="-mx-2.5 grid grid-cols-1 gap-x-5 gap-y-3 pt-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredTemplates.length === 0 ? (
              <div className="col-span-full py-12 text-center text-footnote text-secondary">
                No templates match “{searchQuery}”.
              </div>
            ) : (
              filteredTemplates.map((tpl) => (
                <TemplateCard key={tpl.id} template={tpl} onSelect={handleTemplateSelect} />
              ))
            )}
          </div>
        ) : routinesQuery.isLoading ? (
          <div className="mt-5 space-y-2.5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <Skeleton key={idx} className="h-[54px] rounded-[10px]" />
            ))}
          </div>
        ) : routinesQuery.isError ? (
          <div className="mt-8 flex flex-col items-center rounded-[12px] bg-surface-card px-6 py-10 text-center">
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
              className={cn(SECONDARY_PILL_BUTTON_CLASS, "mt-4")}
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
              <div className="flex flex-col items-center pt-10 pb-2 text-center">
                <span className="grid size-12 place-items-center rounded-[12px] bg-surface-card text-secondary">
                  <Clock className="size-6" />
                </span>
                <div className="mt-4 text-body text-primary">No routines yet</div>
                <div className="mt-1 max-w-sm text-footnote text-secondary">
                  Automate recurring briefs, inbox triage, or monitoring on your schedule.
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      startYukiRoutineSetup(navigate, DEFAULT_YUKI_SETUP_PROMPT, "New routine")
                    }
                    className={PRIMARY_PILL_BUTTON_CLASS}
                  >
                    <Sparkles className="size-3.5" />
                    <span>Set up with Yuki</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewModal(null)}
                    className={SECONDARY_PILL_BUTTON_CLASS}
                  >
                    Create manually
                  </button>
                </div>
              </div>
            ) : filteredRoutines.length === 0 ? (
              <div className="mt-5 flex flex-col items-center rounded-[12px] bg-surface-card px-6 py-8 text-center">
                <div className="text-body text-primary">No matching routines</div>
                <div className="mt-1 text-footnote text-secondary">
                  Try clearing your search or status filter.
                </div>
                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter("all")
                      setSearchQuery("")
                    }}
                    className={cn(SECONDARY_PILL_BUTTON_CLASS, "mt-3")}
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="mt-4 space-y-0.5">
                {filteredRoutines.map((routine) => (
                  <RoutineRow
                    key={routine.id}
                    routine={routine}
                    onOpen={() => {
                      void navigate({
                        to: "/routines/$id",
                        params: { id: routine.id },
                      })
                    }}
                    onToggleEnabled={(checked) => handleToggleEnabled(routine, checked)}
                  />
                ))}
              </div>
            )}

            <section className="mt-10">
              <div className="mb-3.5 flex items-center justify-between">
                <h2 className="font-title text-heading font-normal text-primary">
                  Start from a template
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab("templates")}
                  className="cursor-pointer text-footnote text-secondary transition-colors duration-fast ease-out hover:text-primary"
                >
                  See all
                </button>
              </div>
              <div className="-mx-2.5 grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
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
      />
    </div>
  )
}
