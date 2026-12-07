import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox"
import { Tabs as BaseTabs } from "@base-ui/react/tabs"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  AlertCircle,
  ArrowUp,
  Calendar,
  ChartBar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Hash,
  ListChecks,
  MoreHorizontal,
  Palette,
  Plus,
  Presentation,
  RefreshCw,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react"
import { useMemo, useState, type FormEvent } from "react"
import { Button, buttonClass } from "~/components/ui/button"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { Input, Switch as ToggleSwitch, Textarea } from "~/components/ui/controls"
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { ScrollArea } from "~/components/ui/scroll-area"
import { dirOf } from "~/lib/dir"
import { glyphOf } from "~/lib/glyph"
import { cn } from "~/lib/utils"
import {
  pushAppToast,
  sendMessage,
  titleOf,
  useActiveThreadId,
  useSessions,
  type Session,
} from "~/state/app-store"
import {
  useArtifactsQuery,
  useCreateScheduleMutation,
  useDecideTaskMutation,
  useDeleteScheduleMutation,
  useSchedulesQuery,
  useTasksQuery,
  useToggleScheduleMutation,
} from "~/state/queries"
import type { ArtifactSummary, ScheduleEntry, Task } from "~/state/workspace-source"
import { useWorkspaceStore, type TaskTab } from "~/state/workspace-store"

export interface TasksTabProps {
  readonly onNavigateThread?: (id: string) => void
}

const STATUS_META: Readonly<Record<Task["status"], { readonly label: string; readonly ink: string }>> = {
  working: { label: "Working", ink: "text-accent" },
  "needs-input": { label: "Needs input", ink: "text-warning" },
  ready: { label: "Ready for review", ink: "text-success" },
  idle: { label: "Idle", ink: "text-secondary" },
  done: { label: "Done", ink: "text-secondary" },
}

const CADENCE_PRESETS = [
  { label: "Daily 9am", cron: "0 9 * * *" },
  { label: "Weekdays 9am", cron: "0 9 * * 1-5" },
  { label: "Every hour", cron: "0 * * * *" },
  { label: "Weekly Mon", cron: "0 9 * * 1" },
] as const

function isTaskTab(value: unknown): value is TaskTab {
  return value === "today" || value === "upcoming" || value === "all" || value === "scheduled"
}

export function TaskMark({
  status,
  className,
}: {
  readonly status: Task["status"]
  readonly className?: string
}) {
  if (status === "working") {
    return (
      <span
        className={cn(
          "size-4 animate-spin rounded-full border-[1.5px] border-line border-t-fill-accent",
          className,
        )}
      />
    )
  }
  if (status === "needs-input") {
    return (
      <svg viewBox="0 0 16 16" className={cn("size-4 text-warning", className)} aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 1.75a6.25 6.25 0 0 1 0 12.5Z" fill="currentColor" />
      </svg>
    )
  }
  if (status === "ready") {
    return (
      <svg viewBox="0 0 16 16" className={cn("size-4 text-success", className)} aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="2.25" fill="currentColor" />
      </svg>
    )
  }
  if (status === "done") {
    return (
      <span
        className={cn(
          "grid size-4 place-items-center rounded-full bg-fill-success text-on-success",
          className,
        )}
        aria-hidden="true"
      >
        <Check className="size-2.5" />
      </span>
    )
  }
  return (
    <svg viewBox="0 0 16 16" className={cn("size-4 text-secondary", className)} aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r="6.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray="2.2 2.6"
      />
    </svg>
  )
}

function formatDueBadge(task: Task): string | null {
  const raw = task.dueAt
  if (raw === undefined || raw === null || !Number.isFinite(raw)) return null
  const date = new Date(raw)
  const now = new Date()
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const dayDiff = Math.round((startTarget - startToday) / 86_400_000)
  if (dayDiff === 0) return "Today"
  if (dayDiff === 1) return "Tomorrow"
  if (dayDiff === -1) return "Yesterday"
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

function isUpcomingTask(task: Task): boolean {
  if (task.resolved || task.status === "done") return false
  if (typeof task.dueAt === "number" && Number.isFinite(task.dueAt)) {
    const now = new Date()
    const endToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      23,
      59,
      59,
      999,
    ).getTime()
    return task.dueAt > endToday
  }
  return false
}

function normalizePriority(task: Task): { readonly label: string; readonly ink: string } | null {
  switch (task.priority) {
    case "urgent":
      return { label: "Urgent", ink: "text-danger" }
    case "high":
      return { label: "High", ink: "text-warning" }
    case "medium":
      return { label: "Medium", ink: "text-accent" }
    case "low":
      return { label: "Low", ink: "text-secondary" }
    default:
      return null
  }
}

function artifactVisualMeta(kind: string | undefined): {
  readonly Icon: LucideIcon
  readonly chip: string
  readonly ink: string
  readonly label: string
} {
  switch ((kind ?? "").toLowerCase()) {
    case "dashboard":
    case "data":
      return { Icon: ChartBar, chip: "bg-kind-violet", ink: "text-tint-violet", label: "Dashboard" }
    case "webpage":
    case "web page":
      return { Icon: Globe, chip: "bg-kind-orange", ink: "text-tint-orange", label: "Page" }
    case "design":
      return { Icon: Palette, chip: "bg-kind-violet", ink: "text-tint-violet", label: "Design" }
    case "presentation":
      return { Icon: Presentation, chip: "bg-kind-yellow", ink: "text-tint-yellow", label: "Slides" }
    default:
      return { Icon: FileText, chip: "bg-kind-blue", ink: "text-tint-blue", label: "Document" }
  }
}

function formatHumanSchedule(item: ScheduleEntry): string {
  if (item.humanSchedule) return item.humanSchedule
  const raw = item.cron.trim()
  if (raw === "0 9 * * *") return "Every day at 9:00 AM"
  if (raw === "0 9 * * 1-5") return "Weekdays at 9:00 AM"
  if (raw === "0 9 * * 1") return "Mondays at 9:00 AM"
  if (raw === "0 * * * *") return "Every hour"
  return raw || "Scheduled"
}

function formatNextRun(item: ScheduleEntry): string | null {
  if (!item.nextRunAt || !Number.isFinite(item.nextRunAt)) return null
  const diff = item.nextRunAt - Date.now()
  if (diff <= 0) return "Due now"
  const mins = Math.round(diff / 60_000)
  if (mins < 60) return `in ${mins}m`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `in ${hours}h`
  return new Date(item.nextRunAt).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  })
}

function LinkedArtifactCard({ artifact }: { readonly artifact: ArtifactSummary }) {
  const openRightTab = useWorkspaceStore((s) => s.openRightTab)
  const meta = artifactVisualMeta(artifact.kind)
  const ArtIcon = meta.Icon

  return (
    <div className="relative ms-7 mt-1 mb-1 ps-3 before:pointer-events-none before:absolute before:start-0 before:-top-1 before:h-5 before:w-2.5 before:rounded-es-md before:border-s before:border-b before:border-line">
      <button
        type="button"
        onClick={() =>
          openRightTab({
            id: `artifact:${artifact.id}`,
            kind: "artifact",
            title: artifact.title,
            subtitle: meta.label,
            artifactId: artifact.id,
          })
        }
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-start shadow-card-ring outline-hidden transition-[background-color] duration-fast hover:bg-fill-card-hover focus-visible:shadow-focus"
      >
        <span className={cn("grid size-7 shrink-0 place-items-center rounded-md", meta.chip)}>
          <ArtIcon className={cn("size-3.5", meta.ink)} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-footnote font-control text-primary">
            {artifact.title}
          </span>
          <span className="text-caption text-secondary">{meta.label}</span>
        </span>
        <ExternalLink className="size-3.5 shrink-0 text-muted" />
      </button>
    </div>
  )
}

function TaskRow({
  task,
  doneStyle,
  session,
  channelLabel,
  linkedArtifact,
  pending,
  onToggle,
  onOpen,
}: {
  readonly task: Task
  readonly doneStyle?: boolean
  readonly session?: Session
  readonly channelLabel: string
  readonly linkedArtifact?: ArtifactSummary
  readonly pending: boolean
  readonly onToggle: (checked: boolean) => void
  readonly onOpen: () => void
}) {
  const isDone = Boolean(doneStyle || task.status === "done" || task.resolved)
  const glyph = session ? glyphOf(session) : null
  const GlyphIcon = glyph?.Icon
  const dueBadge = formatDueBadge(task)
  const priority = normalizePriority(task)

  const handleCopyTitle = () => {
    void navigator.clipboard?.writeText(task.title).then(
      () => pushAppToast({ type: "success", title: "Task title copied" }),
      () => undefined,
    )
  }

  return (
    <li className="rounded-xl" data-row-id={task.id}>
      <div className="group/task relative isolate flex items-start overflow-hidden rounded-xl transition-[background-color] duration-fast hover:bg-fill-ghost-hover has-[[aria-expanded=true]]:bg-fill-ghost-hover">
        <BaseCheckbox.Root
          data-part="task-state-tick"
          checked={isDone}
          disabled={pending}
          onCheckedChange={(checked) => onToggle(checked)}
          aria-label={isDone ? `Mark as to do, ${task.title}` : `Mark as done, ${task.title}`}
          className="absolute start-1 top-1.5 z-1 grid size-7 cursor-pointer place-items-center rounded-lg outline-hidden hover:bg-fill-ghost-hover focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-disabled"
        >
          {isDone ? (
            <span className="grid size-5 place-items-center" data-size="sm">
              <span className="grid size-(--cds-checkbox) place-items-center rounded-(--cds-checkbox-radius) bg-fill-primary text-on-primary">
                <Check className="size-3" />
              </span>
            </span>
          ) : (
            <span className="grid size-5 *:col-start-1 *:row-start-1" data-size="sm">
              <span className="grid place-items-center transition-opacity duration-fast group-hover/task:opacity-0 group-has-[:focus-visible]/task:opacity-0">
                <TaskMark status={task.status} />
              </span>
              <span className="grid place-items-center opacity-0 transition-opacity duration-fast group-hover/task:opacity-100 group-has-[:focus-visible]/task:opacity-100">
                <span className="size-(--cds-checkbox) rounded-(--cds-checkbox-radius) border border-strong" />
              </span>
            </span>
          )}
        </BaseCheckbox.Root>

        <button
          type="button"
          className="flex w-full min-w-0 flex-1 cursor-pointer items-start gap-sm rounded-xl p-sm text-start outline-hidden focus-visible:shadow-focus"
          onClick={onOpen}
          aria-label={`${task.title}, ${STATUS_META[task.status].label}`}
        >
          <span className="flex h-6 shrink-0 items-center self-start">
            <span className="size-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              dir={dirOf(task.title)}
              className={cn(
                "block min-w-0 truncate pe-7 text-body font-control",
                isDone ? "text-muted line-through" : "text-primary",
              )}
            >
              {task.title}
            </span>
            <span className="flex items-baseline gap-1 text-footnote">
              <span className={cn("shrink-0", STATUS_META[task.status].ink)}>
                {STATUS_META[task.status].label}
                {task.note ? " ·" : ""}
              </span>
              {task.note && (
                <span className="min-w-0 truncate pe-4 text-secondary">{task.note}</span>
              )}
            </span>
            {!isDone && (
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-caption text-secondary">
                <span className="inline-flex min-w-0 items-center gap-1">
                  {GlyphIcon && glyph ? (
                    <GlyphIcon className={cn("size-3 shrink-0", glyph.hue)} />
                  ) : (
                    <Hash className="size-3 shrink-0 text-muted" />
                  )}
                  <span className="max-w-28 truncate">{channelLabel}</span>
                </span>
                {dueBadge && (
                  <span className="inline-flex items-center gap-1 rounded-sm bg-neutral px-1.5 py-0.5 text-2xs text-secondary tabular-nums">
                    <Calendar className="size-2.5 text-muted" />
                    {dueBadge}
                  </span>
                )}
                {priority && (
                  <span className={cn("inline-flex items-center gap-1 text-2xs font-medium", priority.ink)}>
                    <AlertCircle className="size-2.5" />
                    {priority.label}
                  </span>
                )}
              </span>
            )}
          </span>
          <span className="shrink-0 self-start pt-0.5 text-footnote text-muted tabular-nums transition-opacity duration-fast group-hover/task:opacity-0 group-focus-within/task:opacity-0 group-has-[[aria-expanded=true]]/task:opacity-0">
            {task.age}
          </span>
        </button>

        <span className="absolute end-1.5 top-1.5 z-1">
          <span className="opacity-0 transition-opacity duration-fast group-hover/task:opacity-100 group-focus-within/task:opacity-100 group-has-[[aria-expanded=true]]/task:opacity-100 pointer-coarse:opacity-100">
            <Menu>
              <MenuTrigger
                aria-label={`More for ${task.title}`}
                className={buttonClass("ghost", "icon-xs")}
              >
                <MoreHorizontal className="size-4" />
              </MenuTrigger>
              <MenuContent align="end" width="content">
                <MenuItem onClick={onOpen}>
                  <ExternalLink className="size-4" />
                  Open in tab
                </MenuItem>
                <MenuItem onClick={() => onToggle(!isDone)}>
                  <Check className="size-4" />
                  {isDone ? "Mark as to do" : "Mark as done"}
                </MenuItem>
                <MenuSeparator />
                <MenuItem onClick={handleCopyTitle}>
                  <Copy className="size-4" />
                  Copy title
                </MenuItem>
              </MenuContent>
            </Menu>
          </span>
        </span>
      </div>

      {linkedArtifact && <LinkedArtifactCard artifact={linkedArtifact} />}
    </li>
  )
}

function NewScheduleDialog({
  open,
  onOpenChange,
  channelId,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly channelId: string | null
}) {
  const createSchedule = useCreateScheduleMutation()
  const [name, setName] = useState("")
  const [cron, setCron] = useState("0 9 * * 1-5")
  const [prompt, setPrompt] = useState("")

  const resetAndClose = () => {
    setName("")
    setCron("0 9 * * 1-5")
    setPrompt("")
    onOpenChange(false)
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    const trimmedName = name.trim()
    const trimmedCron = cron.trim()
    const trimmedPrompt = prompt.trim()
    if (!trimmedName || !trimmedCron || !trimmedPrompt || createSchedule.isPending) return

    createSchedule.mutate(
      {
        name: trimmedName,
        cron: trimmedCron,
        scheduleType: "cron",
        prompt: trimmedPrompt,
        channelId,
      },
      {
        onSuccess: () => {
          pushAppToast({ type: "success", title: "Schedule created" })
          resetAndClose()
        },
        onError: () => {
          pushAppToast({ type: "error", title: "Couldn’t create schedule" })
        },
      },
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true)
        else resetAndClose()
      }}
    >
      <DialogPopup className="max-w-110" showCloseButton={false}>
        <form className="flex flex-col" onSubmit={handleSubmit}>
          <div className="flex items-start gap-xs ps-6 pe-4.5 pt-4.5">
            <DialogTitle className="min-w-0 flex-1 text-title font-header text-primary">
              New schedule
            </DialogTitle>
            <DialogClose aria-label="Close" className={buttonClass("ghost", "icon-sm")}>
              <X className="size-5" />
            </DialogClose>
          </div>
          <div className="flex flex-col gap-md px-6 pt-1 pb-6">
            <DialogDescription>
              Run a recurring prompt automatically on a cadence.
            </DialogDescription>
            <label className="flex flex-col gap-1.5">
              <span className="text-footnote font-control text-primary">Name</span>
              <Input
                autoFocus
                placeholder="Morning briefing"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="flex flex-col gap-1.5">
              <label className="flex flex-col gap-1.5">
                <span className="text-footnote font-control text-primary">Cron or cadence</span>
                <Input
                  placeholder="0 9 * * 1-5"
                  value={cron}
                  onChange={(e) => setCron(e.target.value)}
                />
              </label>
              <div className="mt-0.5 flex flex-wrap gap-1.5">
                {CADENCE_PRESETS.map((preset) => (
                  <Button
                    key={preset.cron}
                    type="button"
                    size="xs"
                    variant={cron === preset.cron ? "secondary" : "ghost-muted"}
                    onClick={() => setCron(preset.cron)}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="text-footnote font-control text-primary">Prompt</span>
              <Textarea
                rows={3}
                placeholder="Summarize yesterday’s updates and list open tasks..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
            </label>
          </div>
          <div className="flex justify-end gap-xs px-6 pb-6">
            <DialogClose className={buttonClass("secondary", "sm")}>Cancel</DialogClose>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={!name.trim() || !cron.trim() || !prompt.trim() || createSchedule.isPending}
            >
              Create schedule
            </Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  )
}

function ScheduleRow({
  item,
  session,
  channelLabel,
  busy,
  onToggle,
  onDelete,
}: {
  readonly item: ScheduleEntry
  readonly session?: Session
  readonly channelLabel: string
  readonly busy: boolean
  readonly onToggle: (checked: boolean) => void
  readonly onDelete: () => void
}) {
  const glyph = session ? glyphOf(session) : null
  const GlyphIcon = glyph?.Icon
  const nextRun = formatNextRun(item)

  return (
    <li className="group/sched flex items-center gap-3 rounded-xl px-sm py-2.5 transition-[background-color] duration-fast hover:bg-fill-ghost-hover">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-neutral text-secondary">
        <RefreshCw className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn(
            "truncate text-body font-control",
            item.enabled ? "text-primary" : "text-secondary",
          )}
        >
          {item.name}
        </span>
        <span className="truncate text-footnote text-secondary">
          {formatHumanSchedule(item)}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-caption text-muted">
          <span className="inline-flex min-w-0 items-center gap-1">
            {GlyphIcon && glyph ? (
              <GlyphIcon className={cn("size-3 shrink-0", glyph.hue)} />
            ) : (
              <Hash className="size-3 shrink-0" />
            )}
            <span className="max-w-28 truncate">{channelLabel}</span>
          </span>
          {nextRun && (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="size-3" />
              {nextRun}
            </span>
          )}
        </span>
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={onDelete}
          aria-label={`Delete ${item.name}`}
          className="grid size-6 cursor-pointer place-items-center rounded-md text-muted opacity-0 transition-opacity duration-fast hover:bg-danger hover:text-danger group-hover/sched:opacity-100 focus-visible:opacity-100 focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-disabled"
        >
          <Trash2 className="size-3.5" />
        </button>
        <ToggleSwitch
          checked={item.enabled}
          disabled={busy}
          label={`Toggle ${item.name}`}
          onCheckedChange={(checked) => onToggle(checked)}
        />
      </div>
    </li>
  )
}

export function TasksTab({ onNavigateThread: _onNavigateThread }: TasksTabProps) {
  const activeThreadId = useActiveThreadId()
  const sessions = useSessions()
  const taskTab = useWorkspaceStore((s) => s.taskTab)
  const setTaskTab = useWorkspaceStore((s) => s.setTaskTab)
  const openTaskTab = useWorkspaceStore((s) => s.openTaskTab)

  const tasksQuery = useTasksQuery()
  const schedulesQuery = useSchedulesQuery()
  const artifactsQuery = useArtifactsQuery()
  const decideTask = useDecideTaskMutation()
  const toggleSchedule = useToggleScheduleMutation()
  const deleteSchedule = useDeleteScheduleMutation()

  const [channelFilter, setChannelFilter] = useState<string>("all")
  const [draft, setDraft] = useState("")
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false)

  const tasks = tasksQuery.data ?? []
  const schedules = schedulesQuery.data?.entries ?? []
  const artifacts = artifactsQuery.data ?? []

  const sessionById = useMemo(() => {
    const map = new Map<string, Session>()
    for (const s of sessions) {
      map.set(s.id, s)
    }
    return map
  }, [sessions])

  const artifactById = useMemo(() => {
    const map = new Map<string, ArtifactSummary>()
    for (const a of artifacts) {
      map.set(a.id, a)
    }
    return map
  }, [artifacts])

  const resolveSession = (channelId: string | null | undefined): Session | undefined => {
    const id = channelId || activeThreadId || MAIN_THREAD_ID
    return sessionById.get(id)
  }

  const channelNameFor = (channelId: string | null | undefined): string => {
    const id = channelId || activeThreadId || MAIN_THREAD_ID
    if (id === MAIN_THREAD_ID) return "Everything"
    const session = sessionById.get(id)
    return session ? titleOf(session) : "channel"
  }

  const currentChannelId = activeThreadId || MAIN_THREAD_ID
  const currentChannelLabel = channelNameFor(currentChannelId)

  const channelOptions = useMemo(() => {
    const list: Array<{ readonly id: string; readonly label: string }> = [
      { id: MAIN_THREAD_ID, label: "Everything" },
    ]
    const seen = new Set<string>([MAIN_THREAD_ID])
    for (const s of sessions) {
      if (!s.id || seen.has(s.id)) continue
      seen.add(s.id)
      list.push({ id: s.id, label: titleOf(s) })
    }
    return list
  }, [sessions])

  const filterLabel =
    channelFilter === "all"
      ? "All channels"
      : channelFilter === MAIN_THREAD_ID
        ? "Everything"
        : `#${channelNameFor(channelFilter)}`

  const filteredTasks = useMemo(() => {
    if (channelFilter === "all") return tasks
    if (channelFilter === MAIN_THREAD_ID) {
      return tasks.filter((t) => !t.channelId || t.channelId === MAIN_THREAD_ID)
    }
    return tasks.filter((t) => t.channelId === channelFilter)
  }, [tasks, channelFilter])

  const todayActive = useMemo(
    () => filteredTasks.filter((t) => !t.resolved && t.status !== "done" && !isUpcomingTask(t)),
    [filteredTasks],
  )
  const upcomingTasks = useMemo(
    () => filteredTasks.filter(isUpcomingTask),
    [filteredTasks],
  )
  const doneToday = useMemo(
    () => filteredTasks.filter((t) => Boolean(t.resolved || t.status === "done")),
    [filteredTasks],
  )
  const allActive = useMemo(
    () => filteredTasks.filter((t) => !t.resolved && t.status !== "done"),
    [filteredTasks],
  )

  const filteredSchedules = useMemo(() => {
    if (channelFilter === "all") return schedules
    if (channelFilter === MAIN_THREAD_ID) {
      return schedules.filter((s) => !s.channelId || s.channelId === MAIN_THREAD_ID)
    }
    return schedules.filter((s) => s.channelId === channelFilter)
  }, [schedules, channelFilter])

  const submitTask = () => {
    const text = draft.trim()
    if (!text) return
    setDraft("")
    void sendMessage(currentChannelId, `Create a task: ${text}`)
    pushAppToast({
      type: "info",
      title: "Task sent to channel",
      description: text,
    })
  }

  const renderTaskRow = (task: Task, doneStyle?: boolean) => (
    <TaskRow
      key={task.id}
      task={task}
      doneStyle={doneStyle}
      session={resolveSession(task.channelId)}
      channelLabel={channelNameFor(task.channelId)}
      linkedArtifact={task.artifactId ? artifactById.get(task.artifactId) : undefined}
      pending={decideTask.isPending}
      onToggle={(checked) =>
        decideTask.mutate({
          taskId: task.id,
          status: checked ? "completed" : "to_do",
        })
      }
      onOpen={() => openTaskTab(task.id, task.title)}
    />
  )

  const pillTabClass =
    "inline-flex cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-body font-control text-secondary outline-none transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus data-active:bg-fill-ghost-selected data-active:text-primary"

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-w-0 flex-none flex-wrap items-center justify-between gap-1.5 px-md pt-sm pb-sm">
        <BaseTabs.Root
          value={taskTab}
          onValueChange={(value) => {
            if (isTaskTab(value)) setTaskTab(value)
          }}
        >
          <BaseTabs.List
            aria-label="Which tasks to show"
            data-size="sm"
            className="flex flex-wrap items-center gap-0.5 font-sans"
          >
            <BaseTabs.Tab value="today" className={pillTabClass}>
              <span>Today</span>
              {todayActive.length > 0 && (
                <span className="text-caption text-secondary tabular-nums">
                  {todayActive.length}
                </span>
              )}
            </BaseTabs.Tab>
            <BaseTabs.Tab value="upcoming" className={pillTabClass}>
              <span>Upcoming</span>
              {upcomingTasks.length > 0 && (
                <span className="text-caption text-secondary tabular-nums">
                  {upcomingTasks.length}
                </span>
              )}
            </BaseTabs.Tab>
            <BaseTabs.Tab value="all" className={pillTabClass}>
              All
            </BaseTabs.Tab>
            <BaseTabs.Tab value="scheduled" className={pillTabClass}>
              Scheduled
            </BaseTabs.Tab>
          </BaseTabs.List>
        </BaseTabs.Root>

        <Menu>
          <MenuTrigger
            aria-label="Filter tasks by channel"
            className={buttonClass("ghost-muted", "xs", "shrink-0 gap-1")}
          >
            <span className="max-w-28 truncate">{filterLabel}</span>
            <ChevronDown className="size-3.5 text-secondary" />
          </MenuTrigger>
          <MenuContent align="end" width="content">
            <MenuItem onClick={() => setChannelFilter("all")}>
              <span className="flex-1">All channels</span>
              {channelFilter === "all" && <Check className="size-3.5 text-accent" />}
            </MenuItem>
            {channelOptions.map((opt) => (
              <MenuItem key={opt.id} onClick={() => setChannelFilter(opt.id)}>
                <span className="flex-1 truncate">
                  {opt.id === MAIN_THREAD_ID ? opt.label : `#${opt.label}`}
                </span>
                {channelFilter === opt.id && <Check className="size-3.5 text-accent" />}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="px-sm pt-1 pb-4">
          {taskTab === "today" && (
            <>
              {tasksQuery.isPending && tasks.length === 0 ? (
                <div className="flex flex-col gap-2 px-1">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-12 animate-skeleton rounded-xl bg-fill-control" />
                  ))}
                </div>
              ) : todayActive.length === 0 ? (
                <div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
                  <ListChecks className="size-6 text-muted" />
                  <p className="m-0 text-body font-control text-secondary">
                    All clear for today
                  </p>
                  <p className="m-0 text-footnote text-muted">
                    Add a task below to hand work off.
                  </p>
                </div>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                  {todayActive.map((task) => renderTaskRow(task))}
                </ul>
              )}

              {upcomingTasks.length > 0 && (
                <Collapsible className="mt-4">
                  <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-lg px-sm py-1.5 text-footnote font-control text-secondary outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus">
                    <ChevronRight className="size-3.5 text-muted transition-transform duration-snap group-data-panel-open:rotate-90" />
                    <span className="tabular-nums">{upcomingTasks.length} coming up</span>
                  </CollapsibleTrigger>
                  <CollapsiblePanel>
                    <ul className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
                      {upcomingTasks.map((task) => renderTaskRow(task))}
                    </ul>
                  </CollapsiblePanel>
                </Collapsible>
              )}

              {doneToday.length > 0 && (
                <Collapsible className="mt-3">
                  <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-lg px-sm py-1.5 text-footnote font-control text-secondary outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus">
                    <ChevronRight className="size-3.5 text-muted transition-transform duration-snap group-data-panel-open:rotate-90" />
                    <span>Done today</span>
                    <span className="text-caption text-muted tabular-nums">
                      {doneToday.length}
                    </span>
                  </CollapsibleTrigger>
                  <CollapsiblePanel>
                    <ul className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
                      {doneToday.map((task) => renderTaskRow(task, true))}
                    </ul>
                  </CollapsiblePanel>
                </Collapsible>
              )}
            </>
          )}

          {taskTab === "upcoming" &&
            (upcomingTasks.length === 0 ? (
              <div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
                <Calendar className="size-6 text-muted" />
                <p className="m-0 text-body font-control text-secondary">No upcoming tasks</p>
                <p className="m-0 text-footnote text-muted">
                  Tasks scheduled for later appear here.
                </p>
              </div>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                {upcomingTasks.map((task) => renderTaskRow(task))}
              </ul>
            ))}

          {taskTab === "all" &&
            (allActive.length === 0 && doneToday.length === 0 ? (
              <div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
                <ListChecks className="size-6 text-muted" />
                <p className="m-0 text-body font-control text-secondary">No tasks yet</p>
              </div>
            ) : (
              <>
                {allActive.length > 0 && (
                  <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                    {allActive.map((task) => renderTaskRow(task))}
                  </ul>
                )}
                {doneToday.length > 0 && (
                  <Collapsible className="mt-3" defaultOpen={allActive.length === 0}>
                    <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-lg px-sm py-1.5 text-footnote font-control text-secondary outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus">
                      <ChevronRight className="size-3.5 text-muted transition-transform duration-snap group-data-panel-open:rotate-90" />
                      <span>Completed</span>
                      <span className="text-caption text-muted tabular-nums">
                        {doneToday.length}
                      </span>
                    </CollapsibleTrigger>
                    <CollapsiblePanel>
                      <ul className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
                        {doneToday.map((task) => renderTaskRow(task, true))}
                      </ul>
                    </CollapsiblePanel>
                  </Collapsible>
                )}
              </>
            ))}

          {taskTab === "scheduled" &&
            (schedulesQuery.isPending && schedules.length === 0 ? (
              <div className="flex flex-col gap-2 px-1">
                {[0, 1].map((i) => (
                  <div key={i} className="h-16 animate-skeleton rounded-xl bg-fill-control" />
                ))}
              </div>
            ) : filteredSchedules.length === 0 ? (
              <div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
                <RefreshCw className="size-6 text-muted" />
                <p className="m-0 text-body font-control text-secondary">
                  No scheduled runs yet
                </p>
                <p className="m-0 text-footnote text-muted">
                  Automate recurring check-ins, briefs, and digests.
                </p>
              </div>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                {filteredSchedules.map((item) => (
                  <ScheduleRow
                    key={item.id}
                    item={item}
                    session={resolveSession(item.channelId)}
                    channelLabel={channelNameFor(item.channelId)}
                    busy={toggleSchedule.isPending || deleteSchedule.isPending}
                    onToggle={(enabled) =>
                      toggleSchedule.mutate(
                        { id: item.id, enabled },
                        {
                          onError: (err) => {
                            pushAppToast({
                              type: "error",
                              title: "Couldn’t update schedule",
                              description: err instanceof Error ? err.message : String(err),
                            })
                          },
                        },
                      )
                    }
                    onDelete={() =>
                      deleteSchedule.mutate(item.id, {
                        onSuccess: () =>
                          pushAppToast({ type: "info", title: `Deleted "${item.name}"` }),
                        onError: (err) =>
                          pushAppToast({
                            type: "error",
                            title: "Couldn’t delete schedule",
                            description: err instanceof Error ? err.message : String(err),
                          }),
                      })
                    }
                  />
                ))}
              </ul>
            ))}
        </div>
      </ScrollArea>

      {taskTab === "scheduled" ? (
        <div className="flex-none border-t border-hairline p-3">
          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            onClick={() => setScheduleDialogOpen(true)}
          >
            <Plus className="size-4" />
            New schedule
          </Button>
          <NewScheduleDialog
            open={scheduleDialogOpen}
            onOpenChange={setScheduleDialogOpen}
            channelId={activeThreadId ?? null}
          />
        </div>
      ) : (
        <div className="relative flex-none p-3">
          <input
            aria-label={`Add a task to #${currentChannelLabel}`}
            placeholder={`Add a task to #${currentChannelLabel}...`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                submitTask()
              }
            }}
            className="h-10 w-full rounded-full border border-hairline bg-fill-field px-4 pe-11 text-base text-primary outline-none placeholder:text-muted focus:border-fill-accent focus:shadow-focus pointer-fine:text-body"
          />
          {draft.trim() && (
            <button
              type="button"
              aria-label="Add task"
              onClick={submitTask}
              className="absolute end-5 top-4.5 grid size-6.5 cursor-pointer animate-pop place-items-center rounded-full bg-fill-primary text-on-primary transition-colors duration-fast hover:bg-fill-primary-hover focus-visible:shadow-focus"
            >
              <ArrowUp className="size-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
