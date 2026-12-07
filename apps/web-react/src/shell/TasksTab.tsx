import { Switch } from "@base-ui/react/switch"
import { Tabs } from "@base-ui/react/tabs"
import {
  CalendarClock,
  Check,
  Clock,
  Hash,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react"
import { useState, type FormEvent } from "react"
import { dirOf } from "~/lib/dir"
import { cn } from "~/lib/utils"
import {
  openThread,
  pushAppToast,
  sendMessage,
  titleOf,
  useActiveThreadId,
  useSessions,
} from "~/state/app-store"
import {
  useCreateScheduleMutation,
  useDecideTaskMutation,
  useDeleteScheduleMutation,
  useSchedulesQuery,
  useTasksQuery,
  useToggleScheduleMutation,
} from "~/state/queries"
import type { ScheduleEntry, Task } from "~/state/workspace-source"
import { useWorkspaceStore, type TaskTab } from "~/state/workspace-store"

export interface TasksTabProps {
  readonly onNavigateThread?: (id: string) => void
}

const TASK_TABS: readonly { readonly value: TaskTab; readonly label: string }[] = [
  { value: "today", label: "Today" },
  { value: "upcoming", label: "Upcoming" },
  { value: "all", label: "All" },
  { value: "scheduled", label: "Scheduled" },
]

function isTaskTab(value: unknown): value is TaskTab {
  return value === "today" || value === "upcoming" || value === "all" || value === "scheduled"
}

function endOfTodayMs(): number {
  const d = new Date()
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}

function formatDue(ts: number): string {
  const now = new Date()
  const due = new Date(ts)
  if (due.toDateString() === now.toDateString()) return "Today"
  return due.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

function formatNextRun(ts: number | null): string {
  if (!ts) return "Not scheduled"
  const diff = ts - Date.now()
  if (diff <= 0) return "Due soon"
  const mins = Math.round(diff / 60_000)
  if (mins < 60) return `In ${Math.max(1, mins)}m`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `In ${hrs}h`
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

function TaskRow({
  task,
  channelName,
  onToggle,
  onOpen,
  pending,
}: {
  readonly task: Task
  readonly channelName?: string
  readonly onToggle: () => void
  readonly onOpen: () => void
  readonly pending: boolean
}) {
  const resolved = Boolean(task.resolved || task.status === "done")
  const working = task.status === "working"
  const needsInput = task.status === "needs-input"

  return (
    <div
      className={cn(
        "group flex items-start gap-2.5 rounded-xl border border-transparent px-2.5 py-2 transition-colors duration-fast hover:border-hairline hover:bg-fill-ghost-hover",
        resolved && "opacity-70",
      )}
    >
      <button
        type="button"
        disabled={pending}
        onClick={(e) => {
          e.stopPropagation()
          onToggle()
        }}
        aria-label={resolved ? `Reopen ${task.title}` : `Complete ${task.title}`}
        aria-pressed={resolved}
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-checkbox border transition-colors duration-fast",
          resolved
            ? "border-fill-success bg-fill-success text-on-success"
            : "border-strong bg-surface-1 text-transparent hover:border-accent",
        )}
      >
        <Check className="size-3 stroke-[2.5]" />
      </button>

      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 flex-col gap-0.5 text-start outline-none"
      >
        <div className="flex items-center gap-1.5">
          <span
            dir={dirOf(task.title)}
            className={cn(
              "min-w-0 flex-1 truncate text-footnote font-medium text-primary",
              resolved && "text-muted line-through",
            )}
          >
            {task.title}
          </span>
          {working && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-1.5 py-0.5 text-3xs font-medium text-accent">
              <Sparkles className="size-2.5 animate-pulse" />
              Working
            </span>
          )}
          {needsInput && (
            <span className="shrink-0 rounded-full bg-warning px-1.5 py-0.5 text-3xs font-medium text-warning">
              Needs input
            </span>
          )}
        </div>

        {task.note && (
          <p className="line-clamp-2 text-caption text-secondary">{task.note}</p>
        )}

        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-2xs text-muted">
          {task.dueAt ? (
            <span className="inline-flex items-center gap-1">
              <Clock className="size-2.5" />
              {formatDue(task.dueAt)}
            </span>
          ) : (
            <span>{task.age}</span>
          )}
          {task.priority && (task.priority === "high" || task.priority === "urgent") && (
            <span
              className={cn(
                "font-medium capitalize",
                task.priority === "urgent" ? "text-danger" : "text-warning",
              )}
            >
              {task.priority}
            </span>
          )}
          {channelName && (
            <span className="inline-flex items-center gap-0.5 truncate">
              <Hash className="size-2.5" />
              {channelName}
            </span>
          )}
        </div>
      </button>
    </div>
  )
}

function ScheduleRow({
  entry,
  channelName,
  onToggle,
  onDelete,
  onJumpChannel,
  busy,
}: {
  readonly entry: ScheduleEntry
  readonly channelName?: string
  readonly onToggle: (next: boolean) => void
  readonly onDelete: () => void
  readonly onJumpChannel?: () => void
  readonly busy: boolean
}) {
  return (
    <div className="group flex flex-col gap-1.5 rounded-xl border border-hairline bg-surface-1 p-3 transition-colors hover:border-line">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <CalendarClock className="size-3.5 shrink-0 text-accent" />
            <span className="truncate text-footnote font-medium text-primary">
              {entry.name}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-2xs text-muted">
            <span>{entry.humanSchedule}</span>
            <span>·</span>
            <span>{formatNextRun(entry.nextRunAt)}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Switch.Root
            checked={entry.enabled}
            disabled={busy}
            onCheckedChange={(checked) => onToggle(checked)}
            aria-label={entry.enabled ? `Disable ${entry.name}` : `Enable ${entry.name}`}
            className={cn(
              "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent p-0.5 transition-colors duration-fast outline-none focus-visible:shadow-focus",
              entry.enabled ? "bg-fill-accent" : "bg-switch-track",
            )}
          >
            <Switch.Thumb
              className={cn(
                "block size-4 rounded-full bg-white shadow-sm transition-transform duration-fast",
                entry.enabled ? "translate-x-4" : "translate-x-0",
              )}
            />
          </Switch.Root>

          <button
            type="button"
            disabled={busy}
            onClick={onDelete}
            title="Delete schedule"
            aria-label={`Delete ${entry.name}`}
            className="flex size-6 items-center justify-center rounded-md text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-danger hover:text-danger focus-visible:opacity-100"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>

      {entry.prompt && (
        <p className="line-clamp-2 text-caption text-secondary">{entry.prompt}</p>
      )}

      {channelName && onJumpChannel && (
        <button
          type="button"
          onClick={onJumpChannel}
          className="inline-flex w-fit items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary"
        >
          <Hash className="size-2.5" />
          <span>{channelName}</span>
        </button>
      )}
    </div>
  )
}

export function TasksTab({ onNavigateThread }: TasksTabProps) {
  const activeThreadId = useActiveThreadId()
  const sessions = useSessions()
  const taskTab = useWorkspaceStore((s) => s.taskTab)
  const setTaskTab = useWorkspaceStore((s) => s.setTaskTab)
  const openTaskTab = useWorkspaceStore((s) => s.openTaskTab)

  const tasksQuery = useTasksQuery()
  const schedulesQuery = useSchedulesQuery()
  const decideTask = useDecideTaskMutation()
  const toggleSchedule = useToggleScheduleMutation()
  const createSchedule = useCreateScheduleMutation()
  const deleteSchedule = useDeleteScheduleMutation()

  const [quickTask, setQuickTask] = useState("")
  const [creatingSchedule, setCreatingSchedule] = useState(false)
  const [schedName, setSchedName] = useState("")
  const [schedType, setSchedType] = useState<"daily" | "cron" | "interval">("daily")
  const [schedExpr, setSchedExpr] = useState("09:00")
  const [schedPrompt, setSchedPrompt] = useState("")

  const tasks = tasksQuery.data ?? []
  const schedules = schedulesQuery.data?.entries ?? []

  const channelNameById = new Map<string, string>()
  for (const s of sessions) {
    channelNameById.set(s.id, titleOf(s))
  }

  const endToday = endOfTodayMs()
  const filteredTasks = tasks.filter((task) => {
    const resolved = Boolean(task.resolved || task.status === "done")
    if (taskTab === "today") {
      if (resolved) return false
      if (!task.dueAt) return true
      return task.dueAt <= endToday
    }
    if (taskTab === "upcoming") {
      if (resolved) return false
      return Boolean(task.dueAt && task.dueAt > endToday)
    }
    return true
  })

  const sortedTasks = [...filteredTasks].sort((a, b) => {
    const aDone = a.resolved || a.status === "done" ? 1 : 0
    const bDone = b.resolved || b.status === "done" ? 1 : 0
    if (aDone !== bDone) return aDone - bDone
    return 0
  })

  const handleQuickAdd = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = quickTask.trim()
    if (!trimmed) return
    setQuickTask("")
    void sendMessage(activeThreadId, `Create a task: ${trimmed}`)
    pushAppToast({
      type: "info",
      title: "Task sent to channel",
      description: trimmed,
    })
  }

  const handleCreateSchedule = (e: FormEvent) => {
    e.preventDefault()
    const name = schedName.trim()
    const schedule = schedExpr.trim()
    const prompt = schedPrompt.trim()
    if (!name || !schedule || !prompt) return

    createSchedule.mutate(
      {
        name,
        schedule,
        scheduleType: schedType,
        prompt,
        channelId: activeThreadId,
      },
      {
        onSuccess: () => {
          setSchedName("")
          setSchedPrompt("")
          setSchedExpr(schedType === "daily" ? "09:00" : schedType === "interval" ? "3600" : "0 9 * * *")
          setCreatingSchedule(false)
          pushAppToast({ type: "success", title: `Scheduled "${name}"` })
        },
        onError: (err) => {
          pushAppToast({
            type: "error",
            title: "Couldn’t create schedule",
            description: err instanceof Error ? err.message : String(err),
          })
        },
      },
    )
  }

  const handleScheduleTypeChange = (next: "daily" | "cron" | "interval") => {
    setSchedType(next)
    if (next === "daily") setSchedExpr("09:00")
    else if (next === "interval") setSchedExpr("3600")
    else setSchedExpr("0 9 * * 1-5")
  }

  const unresolvedCount = tasks.filter((t) => !t.resolved && t.status !== "done").length

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <Tabs.Root
        value={taskTab}
        onValueChange={(value) => {
          if (isTaskTab(value)) setTaskTab(value)
        }}
        className="flex h-full flex-col overflow-hidden"
      >
        {/* Filter tabs */}
        <div className="shrink-0 border-b border-hairline px-3 py-2">
          <Tabs.List className="grid grid-cols-4 gap-1 rounded-lg bg-fill-control p-0.5">
            {TASK_TABS.map((item) => (
              <Tabs.Tab
                key={item.value}
                value={item.value}
                className={cn(
                  "flex h-7 cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 text-caption font-medium transition-colors duration-fast outline-none",
                  taskTab === item.value
                    ? "bg-surface-1 text-primary shadow-sm"
                    : "text-secondary hover:text-primary",
                )}
              >
                <span className="truncate">{item.label}</span>
                {item.value === "scheduled" && schedules.length > 0 && (
                  <span className="text-3xs text-muted tabular-nums">{schedules.length}</span>
                )}
                {item.value === "today" && unresolvedCount > 0 && (
                  <span className="text-3xs text-muted tabular-nums">{unresolvedCount}</span>
                )}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </div>

        {/* Tasks view (today / upcoming / all) */}
        {taskTab !== "scheduled" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Quick Add task */}
            <form
              onSubmit={handleQuickAdd}
              className="shrink-0 border-b border-hairline px-3 py-2"
            >
              <div className="flex h-8 items-center gap-2 rounded-lg bg-fill-field px-2.5 shadow-field-ring transition-shadow focus-within:shadow-focus">
                <Plus className="size-3.5 shrink-0 text-muted" />
                <input
                  value={quickTask}
                  onChange={(e) => setQuickTask(e.target.value)}
                  placeholder="Add a task…"
                  aria-label="Add a task"
                  className="min-w-0 flex-1 bg-transparent text-footnote text-primary placeholder:text-muted outline-none"
                />
                {quickTask.trim() && (
                  <button
                    type="submit"
                    className="rounded-md bg-fill-primary px-2 py-0.5 text-2xs font-medium text-on-primary transition-colors hover:bg-fill-primary-hover"
                  >
                    Add
                  </button>
                )}
              </div>
            </form>

            {/* Task list */}
            <div className="tk-scroll flex-1 overflow-y-auto px-2 py-2">
              {tasksQuery.isPending && tasks.length === 0 ? (
                <div className="flex flex-col gap-2 px-1">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-12 animate-skeleton rounded-xl bg-fill-control" />
                  ))}
                </div>
              ) : sortedTasks.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center">
                  <p className="text-footnote font-medium text-primary">
                    {taskTab === "upcoming" ? "No upcoming tasks" : "All clear"}
                  </p>
                  <p className="text-caption text-muted">
                    {taskTab === "upcoming"
                      ? "Tasks with future due dates will appear here."
                      : "Add a task above or ask Tock to track something for you."}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {sortedTasks.map((task) => {
                    const resolved = Boolean(task.resolved || task.status === "done")
                    return (
                      <TaskRow
                        key={task.id}
                        task={task}
                        channelName={task.channelId ? channelNameById.get(task.channelId) : undefined}
                        pending={decideTask.isPending}
                        onToggle={() =>
                          decideTask.mutate({
                            taskId: task.id,
                            status: resolved ? "to_do" : "completed",
                          })
                        }
                        onOpen={() => openTaskTab(task.id, task.title)}
                      />
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Schedules view */
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="shrink-0 border-b border-hairline px-3 py-2">
              {creatingSchedule ? (
                <form
                  onSubmit={handleCreateSchedule}
                  className="flex flex-col gap-2 rounded-xl border border-hairline bg-surface-1 p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-caption font-medium text-primary">New schedule</span>
                    <button
                      type="button"
                      onClick={() => setCreatingSchedule(false)}
                      aria-label="Close schedule form"
                      className="flex size-5 items-center justify-center rounded text-muted hover:bg-fill-ghost-hover hover:text-primary"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>

                  <input
                    value={schedName}
                    onChange={(e) => setSchedName(e.target.value)}
                    placeholder="Schedule name (e.g. Morning briefing)"
                    required
                    className="h-8 rounded-lg bg-fill-field px-2.5 text-footnote text-primary shadow-field-ring placeholder:text-muted outline-none focus:shadow-focus"
                  />

                  <div className="flex items-center gap-1.5">
                    {(["daily", "interval", "cron"] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => handleScheduleTypeChange(kind)}
                        className={cn(
                          "flex-1 rounded-md border py-1 text-2xs font-medium capitalize transition-colors",
                          schedType === kind
                            ? "border-accent bg-fill-ghost-selected text-primary"
                            : "border-hairline bg-surface-0 text-secondary hover:text-primary",
                        )}
                      >
                        {kind}
                      </button>
                    ))}
                  </div>

                  <input
                    value={schedExpr}
                    onChange={(e) => setSchedExpr(e.target.value)}
                    placeholder={
                      schedType === "daily"
                        ? "HH:MM (e.g. 09:00)"
                        : schedType === "interval"
                          ? "Seconds (e.g. 3600)"
                          : "Cron (e.g. 0 9 * * 1-5)"
                    }
                    required
                    className="h-8 rounded-lg bg-fill-field px-2.5 font-mono text-caption text-primary shadow-field-ring placeholder:text-muted outline-none focus:shadow-focus"
                  />

                  <textarea
                    value={schedPrompt}
                    onChange={(e) => setSchedPrompt(e.target.value)}
                    placeholder="What should Tock do when this runs?"
                    rows={2}
                    required
                    className="resize-none rounded-lg bg-fill-field p-2.5 text-footnote text-primary shadow-field-ring placeholder:text-muted outline-none focus:shadow-focus"
                  />

                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCreatingSchedule(false)}
                      className="h-7 rounded-lg px-2.5 text-caption text-secondary hover:bg-fill-ghost-hover hover:text-primary"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={createSchedule.isPending}
                      className="h-7 rounded-lg bg-fill-primary px-3 text-caption font-medium text-on-primary transition-colors hover:bg-fill-primary-hover disabled:opacity-disabled"
                    >
                      {createSchedule.isPending ? "Saving…" : "Create"}
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setCreatingSchedule(true)}
                  className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-hairline bg-surface-1 text-footnote font-medium text-primary transition-colors hover:bg-fill-ghost-hover"
                >
                  <Plus className="size-3.5" />
                  <span>New schedule</span>
                </button>
              )}
            </div>

            <div className="tk-scroll flex-1 overflow-y-auto px-3 py-2.5">
              {schedulesQuery.isPending && schedules.length === 0 ? (
                <div className="flex flex-col gap-2">
                  {[0, 1].map((i) => (
                    <div key={i} className="h-20 animate-skeleton rounded-xl bg-fill-control" />
                  ))}
                </div>
              ) : schedules.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center">
                  <CalendarClock className="size-6 text-muted" />
                  <p className="text-footnote font-medium text-primary">No scheduled routines</p>
                  <p className="text-caption text-muted">
                    Automate recurring check-ins, summaries, or watches.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {schedules.map((entry) => (
                    <ScheduleRow
                      key={entry.id}
                      entry={entry}
                      channelName={entry.channelId ? channelNameById.get(entry.channelId) : undefined}
                      busy={toggleSchedule.isPending || deleteSchedule.isPending}
                      onToggle={(enabled) =>
                        toggleSchedule.mutate(
                          { id: entry.id, enabled },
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
                        deleteSchedule.mutate(entry.id, {
                          onSuccess: () =>
                            pushAppToast({ type: "info", title: `Deleted "${entry.name}"` }),
                          onError: (err) =>
                            pushAppToast({
                              type: "error",
                              title: "Couldn’t delete schedule",
                              description: err instanceof Error ? err.message : String(err),
                            }),
                        })
                      }
                      onJumpChannel={
                        entry.channelId
                          ? () => {
                              openThread(entry.channelId!)
                              onNavigateThread?.(entry.channelId!)
                            }
                          : undefined
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Tabs.Root>
    </div>
  )
}
