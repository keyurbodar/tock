import { useNavigate, useSearch } from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Mail,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  TrendingUp,
  Users,
} from "lucide-react"
import { type ReactElement, useState } from "react"
import {
  Badge,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Skeleton,
  Switch,
  toast,
} from "~/components/ui"
import { MoreDotsIcon } from "~/components/ui/huge-icon"
import { cn } from "~/lib/utils"
import {
  EXPLORE_PAGE_INNER_CLASS,
  EXPLORE_PAGE_SHELL_CLASS,
  ICON_BUTTON_CLASS,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  formatRelativeTime,
} from "~/pages/explore/explore-shared"
import {
  type RoutineView,
  useRoutineDeleteMutation,
  useRoutineRunNowMutation,
  useRoutineRunsQuery,
  useRoutineUpsertMutation,
  useRoutinesQuery,
} from "~/state/queries"
import {
  type ScheduleFrequency,
  type ScheduledTaskDraft,
  ScheduledTaskModal,
} from "./ScheduledTaskModal"

interface RoutineTemplate {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly scheduleLabel: string
  readonly peekTitle: string
  readonly peekVariant: "checklist" | "dots" | "avatars" | "ring"
  readonly icon: "sun" | "mail" | "trending" | "users" | "file" | "activity"
  readonly draft: ScheduledTaskDraft
}

const STARTER_TEMPLATES: readonly RoutineTemplate[] = [
  {
    id: "daily-briefing",
    name: "Daily briefing",
    description: "What needs your attention today across calendar, email, and messages.",
    scheduleLabel: "Weekdays at 8:00 AM",
    peekTitle: "Today's brief",
    peekVariant: "checklist",
    icon: "sun",
    draft: {
      name: "Daily briefing",
      prompt:
        "Review my upcoming meetings, unread high-priority messages, and open tasks. Deliver a concise morning brief with the top 3 items needing my attention today.",
      frequency: "weekdays",
      time: "08:00",
    },
  },
  {
    id: "inbox-triage",
    name: "Inbox digest",
    description: "Group important threads, flag replies waiting on you, and summarize noise.",
    scheduleLabel: "Weekdays at 9:30 AM",
    peekTitle: "Needs reply",
    peekVariant: "dots",
    icon: "mail",
    draft: {
      name: "Inbox digest",
      prompt:
        "Scan my recent messages and emails, highlight threads waiting on a reply from me, and summarize low-priority updates into a short digest.",
      frequency: "weekdays",
      time: "09:30",
    },
  },
  {
    id: "weekly-recap",
    name: "Weekly team recap",
    description: "Compile shipped work, blockers, and next week's priorities for your team.",
    scheduleLabel: "Fridays at 4:00 PM",
    peekTitle: "Week in review",
    peekVariant: "avatars",
    icon: "users",
    draft: {
      name: "Weekly team recap",
      prompt:
        "Summarize what shipped this week across connected tools, call out any open blockers, and draft a crisp update I can share with the team.",
      frequency: "weekly",
      weekday: "FR",
      time: "16:00",
    },
  },
  {
    id: "metrics-pulse",
    name: "Metrics pulse",
    description: "Check key product and revenue metrics and alert only on notable shifts.",
    scheduleLabel: "Daily at 9:00 AM",
    peekTitle: "KPI snapshot",
    peekVariant: "ring",
    icon: "trending",
    draft: {
      name: "Metrics pulse",
      prompt:
        "Check our core product and growth metrics for the last 24 hours. Highlight any anomalies or meaningful changes compared to the 7-day baseline.",
      frequency: "daily",
      time: "09:00",
      quietIfUnchanged: true,
    },
  },
  {
    id: "release-watch",
    name: "Dependency & release watch",
    description: "Monitor key repositories and changelogs for breaking updates.",
    scheduleLabel: "Mondays at 10:00 AM",
    peekTitle: "New releases",
    peekVariant: "dots",
    icon: "activity",
    draft: {
      name: "Dependency & release watch",
      prompt:
        "Check recent releases and changelogs for our core dependencies and summarize any security fixes or breaking changes.",
      frequency: "weekly",
      weekday: "MO",
      time: "10:00",
    },
  },
  {
    id: "meeting-prep",
    name: "Meeting prep notes",
    description: "Pull context, past notes, and open action items before your day starts.",
    scheduleLabel: "Weekdays at 7:45 AM",
    peekTitle: "Prep dossier",
    peekVariant: "checklist",
    icon: "file",
    draft: {
      name: "Meeting prep notes",
      prompt:
        "For each meeting on my calendar today, gather relevant context, recent threads, and open action items into a compact prep sheet.",
      frequency: "weekdays",
      time: "07:45",
    },
  },
]

function renderTemplateIcon(icon: RoutineTemplate["icon"]): ReactElement {
  const cls = "size-[17px]"
  switch (icon) {
    case "sun":
      return <Sun className={cls} />
    case "mail":
      return <Mail className={cls} />
    case "trending":
      return <TrendingUp className={cls} />
    case "users":
      return <Users className={cls} />
    case "file":
      return <FileText className={cls} />
    case "activity":
      return <Activity className={cls} />
  }
}

function formatScheduleSummary(scheduleType: string, schedule: string): string {
  if (scheduleType === "daily") return `Daily at ${schedule}`
  if (scheduleType === "interval") {
    const sec = Number(schedule)
    if (!Number.isFinite(sec) || sec <= 0) return `Every ${schedule}s`
    if (sec >= 3600) {
      const hrs = Number((sec / 3600).toFixed(2))
      return `Every ${hrs}h`
    }
    if (sec >= 60) {
      const mins = Number((sec / 60).toFixed(1))
      return `Every ${mins}m`
    }
    return `Every ${Math.round(sec)}s`
  }
  if (scheduleType === "delayed") {
    const sec = Number(schedule)
    if (!Number.isFinite(sec) || sec <= 0) return `Once (${schedule})`
    if (sec >= 3600) {
      const hrs = Number((sec / 3600).toFixed(2))
      return `Once in ${hrs}h`
    }
    if (sec >= 60) {
      const mins = Number((sec / 60).toFixed(1))
      return `Once in ${mins}m`
    }
    return `Once in ${Math.round(sec)}s`
  }
  if (scheduleType === "rrule") {
    const upper = schedule.toUpperCase()
    const hourMatch = /BYHOUR=(\d+)/.exec(upper)
    const minMatch = /BYMINUTE=(\d+)/.exec(upper)
    const timeStr = hourMatch
      ? `${hourMatch[1]!.padStart(2, "0")}:${(minMatch?.[1] ?? "00").padStart(2, "0")}`
      : ""
    if (upper.includes("BYDAY=MO,TU,WE,TH,FR")) {
      return timeStr ? `Weekdays at ${timeStr}` : "Weekdays"
    }
    const dayMatch = /BYDAY=([A-Z,]+)/.exec(upper)
    if (dayMatch) {
      return timeStr ? `Weekly (${dayMatch[1]}) at ${timeStr}` : `Weekly (${dayMatch[1]})`
    }
    return schedule
  }
  if (scheduleType === "cron") return `Cron · ${schedule}`
  return schedule
}

function routineToDraft(routine: RoutineView): ScheduledTaskDraft {
  let frequency: ScheduleFrequency = "cron"
  let time = "08:00"
  let weekday = "MO"
  let intervalHours = "3"
  let delaySeconds = "300"
  let cronExpr = routine.schedule

  if (routine.scheduleType === "daily") {
    frequency = "daily"
    time = routine.schedule
  } else if (routine.scheduleType === "interval") {
    frequency = "interval"
    const sec = Number(routine.schedule)
    intervalHours =
      Number.isFinite(sec) && sec > 0 ? String(Number((sec / 3600).toFixed(4))) : "3"
  } else if (routine.scheduleType === "delayed") {
    frequency = "delayed"
    delaySeconds = routine.schedule
  } else if (routine.scheduleType === "rrule") {
    const upper = routine.schedule.toUpperCase()
    const h = /BYHOUR=(\d+)/.exec(upper)?.[1]
    const m = /BYMINUTE=(\d+)/.exec(upper)?.[1]
    if (h) time = `${h.padStart(2, "0")}:${(m ?? "00").padStart(2, "0")}`
    if (upper.includes("BYDAY=MO,TU,WE,TH,FR")) {
      frequency = "weekdays"
    } else {
      frequency = "weekly"
      const d = /BYDAY=([A-Z]{2})/.exec(upper)?.[1]
      if (d) weekday = d
    }
  } else {
    frequency = "cron"
    cronExpr = routine.schedule
  }

  return {
    id: routine.id,
    name: routine.name,
    prompt: routine.prompt,
    frequency,
    time,
    weekday,
    intervalHours,
    delaySeconds,
    cronExpr,
    rawSchedule: routine.schedule,
    rawScheduleType: routine.scheduleType,
    quietIfUnchanged: routine.quietIfUnchanged,
    channelId: routine.channelId ?? null,
    checkScript: routine.checkScript ?? null,
    enabled: routine.enabled,
    watchKind: routine.watchKind ?? null,
    watchTarget: routine.watchTarget ?? null,
    autoDeleteOnMatch: routine.autoDeleteOnMatch,
    surfaceId: routine.surfaceId ?? null,
  }
}

function RoutineRunsDrawer({ routineId }: { readonly routineId: string }): ReactElement {
  const navigate = useNavigate()
  const { data: runs = [], isLoading } = useRoutineRunsQuery(routineId)

  if (isLoading) {
    return (
      <div className="mt-2 pl-7 text-caption text-secondary">Loading recent runs…</div>
    )
  }

  if (runs.length === 0) {
    return (
      <div className="mt-2 pl-7 text-caption text-muted">No runs recorded yet.</div>
    )
  }

  return (
    <div className="mt-2.5 space-y-1.5 pl-7">
      {runs.slice(0, 5).map((run, idx) => {
        const content = (
          <>
            <div className="flex min-w-0 items-center gap-2">
              <Badge
                variant={
                  run.status === "done"
                    ? "success"
                    : run.status === "failed"
                      ? "danger"
                      : "secondary"
                }
              >
                {run.status}
              </Badge>
              <span className="truncate text-secondary">
                {run.summary || run.error || "Completed"}
              </span>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-muted">
              <span>{formatRelativeTime(run.endedAt ?? run.startedAt)}</span>
              {run.sessionId ? <ArrowUpRight className="size-3.5" /> : null}
            </span>
          </>
        )

        if (run.sessionId) {
          const targetSessionId = run.sessionId
          const href =
            targetSessionId === MAIN_THREAD_ID
              ? "/"
              : `/t/${encodeURIComponent(targetSessionId)}`
          return (
            <a
              key={run.id ?? idx}
              href={href}
              onClick={(e) => {
                e.preventDefault()
                if (targetSessionId === MAIN_THREAD_ID) {
                  void navigate({ to: "/" })
                } else {
                  void navigate({ to: "/t/$id", params: { id: targetSessionId } })
                }
              }}
              className="flex items-center justify-between gap-3 rounded-[8px] bg-fill-ghost-hover px-3 py-1.5 text-caption no-underline outline-hidden transition-colors duration-fast ease-out hover:bg-fill-ghost-selected focus-visible:shadow-focus"
            >
              {content}
            </a>
          )
        }

        return (
          <div
            key={run.id ?? idx}
            className="flex items-center justify-between gap-3 rounded-[8px] bg-fill-ghost-hover px-3 py-1.5 text-caption"
          >
            {content}
          </div>
        )
      })}
    </div>
  )
}

function TemplateCard({
  template,
  onSelect,
}: {
  readonly template: RoutineTemplate
  readonly onSelect: (draft: ScheduledTaskDraft) => void
}): ReactElement {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(template.draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          onSelect(template.draft)
        }
      }}
      className="group relative flex min-h-[100px] cursor-pointer gap-4 overflow-hidden rounded-[10px] p-2 pb-[9px] transition-colors duration-fast ease-out hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-none"
    >
      <span className="relative grid size-[34px] shrink-0 place-items-center rounded-[9px] bg-fill-ghost-hover text-secondary transition-colors duration-fast ease-out group-hover:bg-fill-ghost-selected">
        <span className="absolute inset-0 grid place-items-center transition-opacity duration-fast ease-out group-hover:opacity-0">
          {renderTemplateIcon(template.icon)}
        </span>
        <span className="absolute inset-0 grid place-items-center text-primary opacity-0 transition-opacity duration-fast ease-out group-hover:opacity-100">
          <Plus className="size-[17px]" />
        </span>
      </span>

      <div className="min-w-0 flex-1 pr-1">
        <div className="text-body text-primary">{template.name}</div>
        <div className="mt-0.5 text-footnote text-secondary">{template.description}</div>
        <div className="mt-1.5 flex items-center gap-2 text-footnote text-secondary">
          <Clock className="size-[15px] shrink-0" />
          <span>{template.scheduleLabel}</span>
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
              <span className="block h-[5px] flex-1 rounded-[3px] bg-fill-secondary-hover" />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="size-1.5 shrink-0 rounded-full bg-fill-warning" />
              <span className="block h-[5px] flex-1 rounded-[3px] bg-fill-secondary" />
            </div>
          </>
        ) : template.peekVariant === "avatars" ? (
          <div className="flex items-center gap-2">
            <div className="flex">
              <span className="-mr-1 size-3.5 rounded-full bg-tint-blue shadow-card-ring" />
              <span className="-mr-1 size-3.5 rounded-full bg-tint-orange shadow-card-ring" />
              <span className="size-3.5 rounded-full bg-tint-aqua shadow-card-ring" />
            </div>
            <span className="block h-[5px] flex-1 rounded-[3px] bg-fill-secondary-hover" />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="size-3 shrink-0 rounded-full border-2 border-fill-success" />
            <span className="block h-[5px] flex-1 rounded-[3px] bg-fill-secondary-hover" />
          </div>
        )}
      </div>
    </div>
  )
}

export function ScheduledTasksPage(): ReactElement {
  const search = useSearch({ strict: false }) as { readonly tab?: string }
  const [activeTab, setActiveTab] = useState<"yours" | "templates">(
    search.tab === "templates" ? "templates" : "yours",
  )
  const [modalOpen, setModalOpen] = useState(false)
  const [modalDraft, setModalDraft] = useState<ScheduledTaskDraft | null>(null)
  const [expandedRuns, setExpandedRuns] = useState<ReadonlySet<string>>(() => new Set())
  const [runningId, setRunningId] = useState<string | null>(null)

  const routinesQuery = useRoutinesQuery()
  const upsertRoutine = useRoutineUpsertMutation()
  const deleteRoutine = useRoutineDeleteMutation()
  const runNow = useRoutineRunNowMutation()

  const routines = routinesQuery.data ?? []

  const openNewModal = (draft: ScheduledTaskDraft | null = null) => {
    setModalDraft(draft)
    setModalOpen(true)
  }

  const handleRunNow = async (routineId: string, routineName: string) => {
    setRunningId(routineId)
    try {
      await runNow.mutateAsync({ routineId })
      toast.success(`Started "${routineName}"`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to run "${routineName}"`)
    } finally {
      setRunningId(null)
    }
  }

  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <h1 className="mt-1.5 mb-[22px] font-title text-display font-normal tracking-tight text-primary">
          Scheduled tasks
        </h1>

        <div className="-mt-2 mb-4 flex items-end justify-between border-b border-hairline">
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
            <button
              type="button"
              onClick={() => void routinesQuery.refetch()}
              disabled={routinesQuery.isFetching}
              title="Refresh scheduled tasks"
              aria-label="Refresh scheduled tasks"
              className={ICON_BUTTON_CLASS}
            >
              <RefreshCw
                className={cn("size-4", routinesQuery.isFetching && "animate-spin")}
              />
            </button>
            <button
              type="button"
              onClick={() => openNewModal(null)}
              className={cn(PRIMARY_PILL_BUTTON_CLASS, "ml-1.5")}
            >
              <Plus className="size-3.5" />
              <span>New task</span>
            </button>
          </div>
        </div>

        {activeTab === "templates" ? (
          <div className="-mx-2 grid grid-cols-1 gap-x-[30px] gap-y-3 pt-7 md:grid-cols-2">
            {STARTER_TEMPLATES.map((tpl) => (
              <TemplateCard key={tpl.id} template={tpl} onSelect={openNewModal} />
            ))}
          </div>
        ) : routinesQuery.isLoading ? (
          <div className="mt-6 space-y-3">
            {Array.from({ length: 3 }).map((_, idx) => (
              <Skeleton key={idx} className="h-[72px] rounded-[12px]" />
            ))}
          </div>
        ) : routinesQuery.isError ? (
          <div className="mt-8 flex flex-col items-center rounded-[12px] bg-fill-ghost-hover px-6 py-10 text-center">
            <div className="text-body text-primary">Couldn’t load scheduled tasks.</div>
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
        ) : routines.length === 0 ? (
          <>
            <div className="flex flex-col items-center pt-[58px]">
              <svg
                className="h-[76px] w-[68px] text-primary"
                viewBox="0 0 80 88"
                aria-hidden="true"
              >
                <path
                  d="M30 4h20v7H30z"
                  fill="var(--cds-fill-control)"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinejoin="round"
                />
                <path d="M40 11v6" stroke="currentColor" strokeWidth="2.6" />
                <circle
                  cx="40"
                  cy="51"
                  r="34"
                  fill="var(--cds-fill-control)"
                  stroke="currentColor"
                  strokeWidth="2.6"
                />
                <path
                  d="M40 30v22l13-7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <div className="mt-[26px] mb-[22px] text-body text-secondary">
                No scheduled tasks yet.
              </div>
              <button
                type="button"
                onClick={() => openNewModal(null)}
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                Set up manually
              </button>
            </div>

            <svg
              className="my-12 block h-[5px] w-full text-muted opacity-40"
              viewBox="0 0 811 8"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path
                d="M0 2 L8 6 L16 2 L24 6 L32 2 L40 6 L48 2 L56 6 L64 2 L72 6 L80 2 L88 6 L96 2 L104 6 L112 2 L120 6 L128 2 L136 6 L144 2 L152 6 L160 2 L168 6 L176 2 L184 6 L192 2 L200 6 L208 2 L216 6 L224 2 L232 6 L240 2 L248 6 L256 2 L264 6 L272 2 L280 6 L288 2 L296 6 L304 2 L312 6 L320 2 L328 6 L336 2 L344 6 L352 2 L360 6 L368 2 L376 6 L384 2 L392 6 L400 2 L408 6 L416 2 L424 6 L432 2 L440 6 L448 2 L456 6 L464 2 L472 6 L480 2 L488 6 L496 2 L504 6 L512 2 L520 6 L528 2 L536 6 L544 2 L552 6 L560 2 L568 6 L576 2 L584 6 L592 2 L600 6 L608 2 L616 6 L624 2 L632 6 L640 2 L648 6 L656 2 L664 6 L672 2 L680 6 L688 2 L696 6 L704 2 L712 6 L720 6 L728 6 L736 2 L744 6 L752 2 L760 6 L768 2 L776 6 L784 2 L792 6 L800 2 L808 6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
              />
            </svg>

            <div className="-mx-2 grid grid-cols-1 gap-x-[30px] gap-y-3 md:grid-cols-2">
              {STARTER_TEMPLATES.slice(0, 4).map((tpl) => (
                <TemplateCard key={tpl.id} template={tpl} onSelect={openNewModal} />
              ))}
            </div>
          </>
        ) : (
          <div className="mt-5 divide-y divide-hairline">
            {routines.map((routine) => {
              const isRunsOpen = expandedRuns.has(routine.id)
              const isBuiltin = routine.id.startsWith("builtin:")
              return (
                <div key={routine.id} className="py-3.5">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      aria-expanded={isRunsOpen}
                      onClick={() =>
                        setExpandedRuns((prev) => {
                          const next = new Set(prev)
                          if (next.has(routine.id)) next.delete(routine.id)
                          else next.add(routine.id)
                          return next
                        })
                      }
                      aria-label={`Toggle recent runs for ${routine.name}`}
                      className={ICON_BUTTON_CLASS}
                    >
                      {isRunsOpen ? (
                        <ChevronDown className="size-4" />
                      ) : (
                        <ChevronRight className="size-4" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-body text-primary">{routine.name}</span>
                        {isBuiltin ? <Badge variant="secondary">Built-in</Badge> : null}
                        {!routine.enabled ? (
                          <Badge variant="secondary">Paused</Badge>
                        ) : (
                          <Badge variant="success">Active</Badge>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-footnote text-secondary">
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="size-3.5" />
                          <span>
                            {formatScheduleSummary(routine.scheduleType, routine.schedule)}
                          </span>
                        </span>
                        {isBuiltin ? (
                          <span className="text-muted">Manage in Settings</span>
                        ) : null}
                        {routine.enabled && routine.nextRunAt ? (
                          <span className="text-muted">
                            Next: {formatRelativeTime(routine.nextRunAt)}
                          </span>
                        ) : null}
                        {routine.lastRunAt ? (
                          <span className="text-muted">
                            Last: {formatRelativeTime(routine.lastRunAt)}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={runningId === routine.id}
                        onClick={() => void handleRunNow(routine.id, routine.name)}
                        className={SECONDARY_PILL_BUTTON_CLASS}
                      >
                        <Play className="size-3.5" />
                        <span>{runningId === routine.id ? "Running…" : "Run now"}</span>
                      </button>

                      <Switch
                        checked={routine.enabled}
                        label={`Toggle ${routine.name}`}
                        onCheckedChange={(checked) =>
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
                              toast.error(
                                err instanceof Error
                                  ? err.message
                                  : `Failed to update "${routine.name}"`,
                              )
                            })
                        }
                      />

                      <Menu>
                        <MenuTrigger
                          className={ICON_BUTTON_CLASS}
                          aria-label={`Actions for ${routine.name}`}
                        >
                          <MoreDotsIcon size={17} />
                        </MenuTrigger>
                        <MenuContent align="end" width="content">
                          <MenuItem
                            disabled={isBuiltin}
                            onClick={() => {
                              if (isBuiltin) return
                              openNewModal(routineToDraft(routine))
                            }}
                          >
                            <Pencil className="size-4" />
                            <span>{isBuiltin ? "Edit in Settings" : "Edit task"}</span>
                          </MenuItem>
                          <MenuItem
                            onClick={() => void handleRunNow(routine.id, routine.name)}
                          >
                            <Play className="size-4" />
                            <span>Run now</span>
                          </MenuItem>
                          <MenuSeparator />
                          <MenuItem
                            variant="danger"
                            disabled={isBuiltin}
                            onClick={() => {
                              if (isBuiltin) return
                              void deleteRoutine
                                .mutateAsync({ routineId: routine.id })
                                .then(() => toast.success(`Deleted "${routine.name}"`))
                                .catch((err) => {
                                  toast.error(
                                    err instanceof Error
                                      ? err.message
                                      : `Failed to delete "${routine.name}"`,
                                  )
                                })
                            }}
                          >
                            <Trash2 className="size-4" />
                            <span>{isBuiltin ? "Managed in Settings" : "Delete"}</span>
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    </div>
                  </div>

                  {isRunsOpen ? <RoutineRunsDrawer routineId={routine.id} /> : null}
                </div>
              )
            })}
          </div>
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
