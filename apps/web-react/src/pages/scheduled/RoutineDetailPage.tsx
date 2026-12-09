import { useNavigate, useParams } from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  Eye,
  FastForward,
  Loader2,
  Minus,
  Pencil,
  Play,
  RotateCw,
  Trash2,
  X,
} from "lucide-react"
import { type ReactElement, useEffect, useMemo, useState } from "react"
import {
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
} from "~/pages/explore/explore-shared"
import {
  type RoutineRunRecord,
  type RoutineView,
  useRoutineDeleteMutation,
  useRoutineRunNowMutation,
  useRoutineRunsQuery,
  useRoutineStopRunMutation,
  useRoutineUpsertMutation,
  useRoutinesQuery,
} from "~/state/queries"
import {
  type ScheduledTaskDraft,
  type ScheduledTaskFocusSection,
  ScheduledTaskModal,
  formatScheduleSummary,
  routineToDraft,
} from "./ScheduledTaskModal"

type HistoryFilter = "all" | "failed"
type RunLogTab = "steps" | "raw"

function formatNextRunHeader(ts: number): string {
  const d = new Date(ts)
  const datePart = d.toLocaleDateString([], { month: "short", day: "numeric" })
  const timePart = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  return `${datePart} at ${timePart}`
}

function formatRunDate(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `Today, ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
  }
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })
}

function formatShortMonthDay(ts: number): string {
  return new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" })
}

function formatRunLogTimestamp(ts: number): string {
  const d = new Date(ts)
  const datePart = d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })
  const timePart = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  return `${datePart}, ${timePart}`
}

function formatRunStatusLabel(status: RoutineRunRecord["status"]): string {
  switch (status) {
    case "done":
      return "Done"
    case "failed":
      return "Failed"
    case "skipped":
      return "Skipped"
    case "running":
      return "Running"
  }
}

function formatDuration(startedAt: number, endedAt: number | null): string {
  if (!endedAt || endedAt < startedAt) return "—"
  const totalSec = Math.max(0, Math.round((endedAt - startedAt) / 1000))
  if (totalSec < 60) return `${totalSec}s`
  const totalMin = Math.floor(totalSec / 60)
  const remSec = totalSec % 60
  if (totalMin < 60) return remSec > 0 ? `${totalMin}m ${remSec}s` : `${totalMin}m`
  const hrs = Math.floor(totalMin / 60)
  const remMin = totalMin % 60
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`
}

interface TimelineStep {
  readonly id: string
  readonly time: string
  readonly title: string
  readonly detail?: string
  readonly tone?: "default" | "danger" | "running"
  readonly threadId?: string
}

function buildRunTimelineSteps(run: RoutineRunRecord): readonly TimelineStep[] {
  const targetThreadId = run.threadId ?? run.sessionId ?? undefined
  const steps: TimelineStep[] = [
    {
      id: "started",
      time: "0:00",
      title: "Started",
      detail: "Scheduled or manual run triggered",
    },
  ]

  if (!run.changed && run.status === "skipped") {
    steps.push({
      id: "watch-check",
      time: "—",
      title: "Watch check",
      detail: "No change detected (skipped)",
    })
  }

  if (run.wokeModel) {
    steps.push({
      id: "woke-model",
      time: "—",
      title: "Ran instructions with Yuki",
      detail: targetThreadId ? "Executed in conversation thread" : "Model invoked for routine instructions",
      threadId: targetThreadId,
    })
  }

  const endTime = run.endedAt ? formatDuration(run.startedAt, run.endedAt) : "…"
  if (run.status === "done") {
    steps.push({
      id: "done",
      time: endTime,
      title: "Completed",
      detail: run.summary || "Routine finished successfully.",
    })
  } else if (run.status === "failed") {
    steps.push({
      id: "failed",
      time: endTime,
      title: "Failed",
      detail: run.error || run.summary || "Run failed.",
      tone: "danger",
    })
  } else if (run.status === "skipped") {
    steps.push({
      id: "skipped",
      time: endTime,
      title: "Skipped",
      detail: run.summary || "No action taken.",
    })
  } else {
    steps.push({
      id: "running",
      time: "…",
      title: "Running",
      detail: run.summary || "Executing routine…",
      tone: "running",
    })
  }

  return steps
}

function RunRow({
  run,
  selected,
  onSelect,
}: {
  readonly run: RoutineRunRecord
  readonly selected: boolean
  readonly onSelect: () => void
}): ReactElement {
  const isFailed = run.status === "failed"
  const isSkipped = run.status === "skipped"
  const detailText = isFailed
    ? run.error || run.summary || "Unknown error"
    : run.summary || (isSkipped ? "Skipped (unchanged)" : "Completed")

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex h-10 w-[calc(100%+1.5rem)] -mx-3 cursor-pointer items-center gap-3 border-b border-hairline px-3 text-left text-footnote transition-colors duration-fast ease-out last:border-b-0 hover:rounded-lg hover:bg-fill-ghost-hover",
        selected && "rounded-lg bg-fill-ghost-hover",
      )}
    >
      <span className="grid size-4 shrink-0 place-items-center">
        {isFailed ? (
          <AlertTriangle className="size-4 text-danger" />
        ) : isSkipped ? (
          <Minus className="size-4 text-muted" />
        ) : (
          <Check className="size-4 text-muted" />
        )}
      </span>

      <span className="w-28 shrink-0 text-primary tabular-nums">{formatRunDate(run.startedAt)}</span>

      <span className="min-w-0 flex-1 truncate text-secondary">
        {isFailed ? (
          <>
            <span className="text-danger">Failed</span>
            <span className="px-1.5 text-muted" aria-hidden="true">
              ·
            </span>
            <span>{detailText}</span>
          </>
        ) : (
          detailText
        )}
      </span>

      <span className="w-14 shrink-0 text-right text-caption text-muted tabular-nums">
        {formatDuration(run.startedAt, run.endedAt)}
      </span>

      <ChevronRight className="size-3.5 shrink-0 text-muted" />
    </button>
  )
}

function RunLogDrawer({
  run,
  tab,
  retrying,
  onTabChange,
  onClose,
  onOpenThread,
  onRunAgain,
}: {
  readonly run: RoutineRunRecord
  readonly tab: RunLogTab
  readonly retrying: boolean
  readonly onTabChange: (tab: RunLogTab) => void
  readonly onClose: () => void
  readonly onOpenThread: (threadId: string) => void
  readonly onRunAgain: () => void
}): ReactElement {
  const targetThreadId = run.threadId ?? run.sessionId ?? null
  const steps = useMemo(() => buildRunTimelineSteps(run), [run])
  const rawJson = useMemo(() => JSON.stringify(run, null, 2), [run])
  const durationLabel = formatDuration(run.startedAt, run.endedAt)
  const statusSnippet =
    run.status === "failed"
      ? run.error || run.summary
      : run.summary || (run.status === "skipped" ? "No change detected" : null)

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(rawJson)
      toast.success("Copied run JSON")
    } catch {
      toast.error("Failed to copy JSON")
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-black/35"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Run log"
        className="fixed top-2 right-2 bottom-2 z-50 flex w-[calc(100%-1rem)] max-w-[440px] flex-col overflow-hidden rounded-2xl border border-hairline bg-surface-modal shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0">
            <div className="text-caption text-secondary">Run log</div>
            <div className="mt-0.5 text-base font-medium text-primary">
              {formatRunLogTimestamp(run.startedAt)}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-secondary">
              <span
                className={cn(
                  "inline-flex items-center gap-1",
                  run.status === "failed"
                    ? "text-danger"
                    : run.status === "done" || run.status === "running"
                      ? "text-primary"
                      : "text-secondary",
                )}
              >
                {run.status === "failed" ? (
                  <AlertTriangle className="size-3.5" />
                ) : run.status === "running" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : run.status === "skipped" ? (
                  <Minus className="size-3.5" />
                ) : (
                  <Check className="size-3.5" />
                )}
                <span>{formatRunStatusLabel(run.status)}</span>
              </span>
              {run.endedAt ? (
                <>
                  <span className="text-muted" aria-hidden="true">
                    ·
                  </span>
                  <span className="tabular-nums">{durationLabel}</span>
                </>
              ) : null}
              {statusSnippet ? (
                <>
                  <span className="text-muted" aria-hidden="true">
                    ·
                  </span>
                  <span className="truncate">{statusSnippet}</span>
                </>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close run log"
            className={cn(ICON_BUTTON_CLASS, "shrink-0")}
          >
            <X className="size-4" />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Run log view"
          className="flex gap-5 border-b border-hairline px-5 text-footnote"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "steps"}
            onClick={() => onTabChange("steps")}
            className={cn(
              "-mb-px cursor-pointer border-b-2 py-2 transition-colors duration-fast ease-out",
              tab === "steps"
                ? "border-ink text-primary"
                : "border-transparent text-secondary hover:text-primary",
            )}
          >
            Steps
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "raw"}
            onClick={() => onTabChange("raw")}
            className={cn(
              "-mb-px cursor-pointer border-b-2 py-2 transition-colors duration-fast ease-out",
              tab === "raw"
                ? "border-ink text-primary"
                : "border-transparent text-secondary hover:text-primary",
            )}
          >
            Raw
          </button>
        </div>

        {tab === "steps" ? (
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {steps.map((step, index) => {
              const isLast = index === steps.length - 1
              return (
                <div
                  key={step.id}
                  className={cn(
                    "relative grid grid-cols-[44px_14px_minmax(0,1fr)] gap-x-2.5",
                    !isLast && "pb-5",
                  )}
                >
                  {!isLast ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-3.5 bottom-0 left-[60px] w-px bg-hairline"
                    />
                  ) : null}
                  <span className="pt-0.5 text-right text-caption text-muted tabular-nums">
                    {step.time}
                  </span>
                  <span className="flex justify-center pt-1.5">
                    <span
                      className={cn(
                        "size-2 rounded-full",
                        step.tone === "danger"
                          ? "bg-fill-danger"
                          : step.tone === "running"
                            ? "bg-fill-accent animate-pulse"
                            : "bg-ink-muted",
                      )}
                    />
                  </span>
                  <div className="min-w-0">
                    <div className="text-footnote font-medium text-primary">{step.title}</div>
                    {step.detail ? (
                      <p
                        className={cn(
                          "mt-0.5 mb-0 whitespace-pre-wrap break-words text-caption",
                          step.tone === "danger" ? "text-danger" : "text-secondary",
                        )}
                      >
                        {step.detail}
                      </p>
                    ) : null}
                    {step.threadId ? (
                      <button
                        type="button"
                        onClick={() => onOpenThread(step.threadId!)}
                        className="mt-1.5 inline-flex cursor-pointer items-center gap-1 text-caption text-primary underline underline-offset-2 hover:opacity-80"
                      >
                        <span>View thread</span>
                        <ArrowUpRight className="size-3" />
                      </button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-end border-b border-hairline px-5 py-2">
              <button
                type="button"
                onClick={() => void handleCopyJson()}
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                <Copy className="size-3.5" />
                <span>Copy JSON</span>
              </button>
            </div>
            <pre className="m-0 flex-1 overflow-auto px-5 py-4 font-mono text-caption text-secondary whitespace-pre-wrap break-all">
              {rawJson}
            </pre>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-t border-hairline px-5 py-3">
          <div>
            {targetThreadId ? (
              <button
                type="button"
                onClick={() => onOpenThread(targetThreadId)}
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                <span>Open thread</span>
                <ArrowUpRight className="size-3.5" />
              </button>
            ) : null}
          </div>

          <button
            type="button"
            disabled={retrying}
            onClick={onRunAgain}
            className={PRIMARY_PILL_BUTTON_CLASS}
          >
            <RotateCw className={cn("size-3.5", retrying && "animate-spin")} />
            <span>{retrying ? "Starting…" : "Run again"}</span>
          </button>
        </div>
      </aside>
    </>
  )
}

export function RoutineDetailPage(): ReactElement {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { readonly id?: string }
  const routineId = params.id ? decodeURIComponent(params.id) : ""

  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all")
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [logTab, setLogTab] = useState<RunLogTab>("steps")
  const [editOpen, setEditOpen] = useState(false)
  const [editDraft, setEditDraft] = useState<ScheduledTaskDraft | null>(null)
  const [editFocus, setEditFocus] = useState<ScheduledTaskFocusSection | undefined>(undefined)

  const routinesQuery = useRoutinesQuery()
  const runsQuery = useRoutineRunsQuery(routineId || undefined)
  const upsertRoutine = useRoutineUpsertMutation()
  const deleteRoutine = useRoutineDeleteMutation()
  const runNow = useRoutineRunNowMutation()
  const stopRun = useRoutineStopRunMutation()

  const routine: RoutineView | undefined = useMemo(
    () => (routinesQuery.data ?? []).find((r) => r.id === routineId),
    [routinesQuery.data, routineId],
  )

  const runs = runsQuery.data ?? []

  const selectedRun = useMemo(
    () => (selectedRunId ? (runs.find((r) => r.id === selectedRunId) ?? null) : null),
    [runs, selectedRunId],
  )

  useEffect(() => {
    if (!selectedRun) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedRunId(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [selectedRun])

  const openRunLog = (runId: string) => {
    setLogTab("steps")
    setSelectedRunId(runId)
  }

  const pulseRuns = useMemo(() => runs.slice(0, 40).reverse(), [runs])

  const activeRunningRecord = useMemo(
    () => runs.find((r) => r.status === "running") ?? null,
    [runs],
  )
  const isRunning = Boolean(routine?.hasActiveRun || activeRunningRecord)

  const pastRuns = useMemo(() => runs.filter((r) => r.status !== "running"), [runs])

  const stats = useMemo(() => {
    let done = 0
    let failed = 0
    let skipped = 0
    for (const r of pastRuns) {
      if (r.status === "done") done++
      else if (r.status === "failed") failed++
      else if (r.status === "skipped") skipped++
    }
    return { total: pastRuns.length, done, failed, skipped }
  }, [pastRuns])

  const latestFailedRun = useMemo(
    () => pastRuns.find((r) => r.status === "failed") ?? null,
    [pastRuns],
  )

  const showFailedAlert =
    routine?.lastRunStatus === "failed" || (pastRuns[0]?.status === "failed")

  const visiblePastRuns = useMemo(
    () => (historyFilter === "failed" ? pastRuns.filter((r) => r.status === "failed") : pastRuns),
    [pastRuns, historyFilter],
  )

  const isBuiltin = Boolean(routine?.id.startsWith("builtin:"))

  const openEdit = (focus?: ScheduledTaskFocusSection) => {
    if (!routine || isBuiltin) return
    setEditDraft(routineToDraft(routine))
    setEditFocus(focus)
    setEditOpen(true)
  }

  const handleToggleEnabled = (checked: boolean) => {
    if (!routine) return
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

  const handleRunNow = async () => {
    if (!routine) return
    try {
      await runNow.mutateAsync({ routineId: routine.id })
      toast.success(`Started "${routine.name}"`)
      void runsQuery.refetch()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to run "${routine.name}"`)
    }
  }

  const handleStopRun = async () => {
    if (!routine) return
    try {
      await stopRun.mutateAsync({ routineId: routine.id })
      toast.success(`Stopped "${routine.name}"`)
      void runsQuery.refetch()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to stop "${routine.name}"`)
    }
  }

  const handleDuplicate = async () => {
    if (!routine) return
    try {
      const created = await upsertRoutine.mutateAsync({
        routine: {
          name: `${routine.name} (copy)`,
          schedule: routine.schedule,
          scheduleType: routine.scheduleType,
          prompt: routine.prompt,
          checkScript: routine.checkScript ?? null,
          quietIfUnchanged: routine.quietIfUnchanged,
          enabled: false,
          channelId: routine.channelId ?? null,
          watchKind: routine.watchKind ?? null,
          watchTarget: routine.watchTarget ?? null,
          autoDeleteOnMatch: routine.autoDeleteOnMatch,
          surfaceId: routine.surfaceId ?? null,
        },
      })
      toast.success(`Duplicated "${routine.name}"`)
      if (created?.id) {
        void navigate({ to: "/routines/$id", params: { id: created.id } })
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to duplicate "${routine.name}"`)
    }
  }

  const handleDelete = async () => {
    if (!routine || isBuiltin) return
    try {
      await deleteRoutine.mutateAsync({ routineId: routine.id })
      toast.success(`Deleted "${routine.name}"`)
      void navigate({ to: "/routines" })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to delete "${routine.name}"`)
    }
  }

  const handleOpenThread = (threadId: string) => {
    setSelectedRunId(null)
    if (threadId === MAIN_THREAD_ID) {
      void navigate({ to: "/" })
    } else {
      void navigate({ to: "/t/$id", params: { id: threadId } })
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-hairline px-4 text-footnote">
        <button
          type="button"
          onClick={() => void navigate({ to: "/routines" })}
          className="cursor-pointer text-secondary transition-colors duration-fast ease-out hover:text-primary"
        >
          Routines
        </button>
        <span className="text-muted" aria-hidden="true">
          /
        </span>
        <span className="min-w-0 truncate text-primary">
          {routine?.name ?? (routinesQuery.isLoading ? "Loading…" : "Not found")}
        </span>

        {routine ? (
          <Menu>
            <MenuTrigger
              className={cn(ICON_BUTTON_CLASS, "ml-auto")}
              aria-label={`Actions for ${routine.name}`}
            >
              <MoreDotsIcon size={17} />
            </MenuTrigger>
            <MenuContent align="end" width="content">
              <MenuItem disabled={isBuiltin} onClick={() => openEdit()}>
                <Pencil className="size-4" />
                <span>Edit routine</span>
              </MenuItem>
              <MenuItem onClick={() => void handleDuplicate()}>
                <Copy className="size-4" />
                <span>Duplicate</span>
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="danger"
                disabled={isBuiltin}
                onClick={() => void handleDelete()}
              >
                <Trash2 className="size-4" />
                <span>Delete routine</span>
              </MenuItem>
            </MenuContent>
          </Menu>
        ) : null}
      </div>

      <div className={cn(EXPLORE_PAGE_SHELL_CLASS, "flex-1")}>
        <div className={EXPLORE_PAGE_INNER_CLASS}>
          {routinesQuery.isLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-9 w-64 rounded-lg" />
              <Skeleton className="h-5 w-44 rounded-lg" />
              <Skeleton className="mt-6 h-48 w-full rounded-xl" />
            </div>
          ) : !routine ? (
            <div className="mt-10 flex flex-col items-center rounded-xl bg-surface-card px-6 py-12 text-center">
              <div className="text-body text-primary">Routine not found</div>
              <div className="mt-1 text-footnote text-secondary">
                This routine may have been deleted or moved.
              </div>
              <button
                type="button"
                onClick={() => void navigate({ to: "/routines" })}
                className={cn(SECONDARY_PILL_BUTTON_CLASS, "mt-4")}
              >
                Back to routines
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h1 className="font-title text-heading font-normal text-primary">
                    {routine.name}
                  </h1>
                  <div className="mt-2 text-footnote text-secondary">
                    {routine.enabled
                      ? routine.nextRunAt
                        ? `Next run: ${formatNextRunHeader(routine.nextRunAt)}`
                        : "Active"
                      : "Paused"}
                  </div>
                  {showFailedAlert ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-footnote text-danger">
                      <AlertTriangle className="size-3.5 shrink-0" />
                      <span>
                        Last run failed
                        {latestFailedRun
                          ? ` on ${formatShortMonthDay(latestFailedRun.startedAt)}`
                          : ""}
                      </span>
                      {latestFailedRun ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => openRunLog(latestFailedRun.id)}
                            className="cursor-pointer underline underline-offset-2 hover:opacity-80"
                          >
                            See what happened
                          </button>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-3 pt-0.5">
                  <button
                    type="button"
                    disabled={isRunning || runNow.isPending}
                    onClick={() => void handleRunNow()}
                    className={PRIMARY_PILL_BUTTON_CLASS}
                  >
                    <Play className="size-3.5" />
                    <span>{isRunning || runNow.isPending ? "Running…" : "Run now"}</span>
                  </button>
                  <span className="text-footnote text-secondary">
                    {routine.enabled ? "Active" : "Paused"}
                  </span>
                  <Switch
                    checked={routine.enabled}
                    label={`Toggle ${routine.name}`}
                    onCheckedChange={handleToggleEnabled}
                  />
                </div>
              </div>

              <div className="my-6 border-b border-hairline" />

              <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_248px]">
                <section className="min-w-0">
                  <h2 className="mb-3 text-heading font-medium text-primary">History</h2>

                  {stats.total > 0 ? (
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-caption text-secondary">
                      <div className="flex flex-wrap items-center gap-x-1.5">
                        <span>
                          <strong className="font-medium text-primary">{stats.total}</strong>{" "}
                          {stats.total === 1 ? "run" : "runs"}
                        </span>
                        <span className="text-muted" aria-hidden="true">
                          ·
                        </span>
                        <span>
                          <strong className="font-medium text-primary">{stats.done}</strong> done
                        </span>
                        {stats.failed > 0 ? (
                          <>
                            <span className="text-muted" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-danger">
                              <strong className="font-medium">{stats.failed}</strong> failed
                            </span>
                          </>
                        ) : null}
                        {stats.skipped > 0 ? (
                          <>
                            <span className="text-muted" aria-hidden="true">
                              ·
                            </span>
                            <span>
                              <strong className="font-medium text-primary">{stats.skipped}</strong>{" "}
                              skipped
                            </span>
                          </>
                        ) : null}
                      </div>

                      <div
                        role="tablist"
                        aria-label="Filter run history"
                        className="inline-flex h-6 items-center rounded-lg bg-fill-ghost-hover p-0.5 text-caption"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={historyFilter === "all"}
                          onClick={() => setHistoryFilter("all")}
                          className={cn(
                            "h-full cursor-pointer rounded-[6px] px-2.5 transition-colors duration-fast ease-out",
                            historyFilter === "all"
                              ? "bg-fill-ghost-selected text-primary shadow-card-ring"
                              : "text-secondary hover:text-primary",
                          )}
                        >
                          All
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={historyFilter === "failed"}
                          onClick={() => setHistoryFilter("failed")}
                          className={cn(
                            "h-full cursor-pointer rounded-[6px] px-2.5 transition-colors duration-fast ease-out",
                            historyFilter === "failed"
                              ? "bg-fill-ghost-selected text-primary shadow-card-ring"
                              : "text-secondary hover:text-primary",
                          )}
                        >
                          Failed
                          {stats.failed > 0 ? (
                            <span className="ml-1 text-danger">{stats.failed}</span>
                          ) : null}
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {pulseRuns.length > 1 ? (
                    <div
                      role="group"
                      aria-label="Recent run status"
                      className="mb-3 flex h-6 items-stretch gap-0.5"
                    >
                      {pulseRuns.map((run) => {
                        const label = `${formatRunLogTimestamp(run.startedAt)} · ${formatRunStatusLabel(run.status)}`
                        return (
                          <button
                            key={run.id}
                            type="button"
                            title={label}
                            aria-label={label}
                            onClick={() => openRunLog(run.id)}
                            className={cn(
                              "min-w-0 flex-1 cursor-pointer rounded-[2px] transition-colors duration-fast ease-out",
                              run.status === "failed"
                                ? "bg-fill-danger hover:bg-fill-danger-hover"
                                : run.status === "running"
                                  ? "bg-fill-accent animate-pulse"
                                  : run.status === "skipped"
                                    ? "border border-hairline bg-transparent hover:bg-fill-ghost-hover"
                                    : "bg-fill-ghost-selected hover:bg-ink-muted",
                              selectedRunId === run.id && "ring-1 ring-ink",
                            )}
                          />
                        )
                      })}
                    </div>
                  ) : null}

                  {runsQuery.isLoading ? (
                    <Skeleton className="h-24 w-full rounded-xl" />
                  ) : !isRunning && visiblePastRuns.length === 0 ? (
                    <div className="flex h-[52px] items-center justify-center rounded-xl bg-surface-card text-footnote text-secondary">
                      {historyFilter === "failed" ? "No failed runs" : "No runs yet"}
                    </div>
                  ) : (
                    <div>
                      {isRunning ? (
                        <div
                          onClick={
                            activeRunningRecord
                              ? () => openRunLog(activeRunningRecord.id)
                              : undefined
                          }
                          className={cn(
                            "flex h-10 items-center gap-3 -mx-3 border-b border-hairline px-3 text-footnote last:border-b-0",
                            activeRunningRecord &&
                              "cursor-pointer transition-colors duration-fast ease-out hover:rounded-lg hover:bg-fill-ghost-hover",
                          )}
                        >
                          <span className="grid size-4 shrink-0 place-items-center">
                            <Loader2 className="size-4 animate-spin text-primary" />
                          </span>
                          <span className="w-28 shrink-0 text-primary">Today, now</span>
                          <span className="min-w-0 flex-1 truncate text-secondary">
                            Running
                            <span className="px-1.5 text-muted" aria-hidden="true">
                              ·
                            </span>
                            {activeRunningRecord?.summary || "executing routine"}
                          </span>
                          <button
                            type="button"
                            disabled={stopRun.isPending}
                            onClick={(e) => {
                              e.stopPropagation()
                              void handleStopRun()
                            }}
                            className="shrink-0 cursor-pointer text-caption text-danger hover:underline disabled:opacity-disabled"
                          >
                            {stopRun.isPending ? "Stopping…" : "Stop"}
                          </button>
                        </div>
                      ) : null}

                      {visiblePastRuns.map((run) => (
                        <RunRow
                          key={run.id}
                          run={run}
                          selected={selectedRunId === run.id}
                          onSelect={() => openRunLog(run.id)}
                        />
                      ))}
                    </div>
                  )}
                </section>

                <aside className="self-start lg:sticky lg:top-16">
                  <button
                    type="button"
                    disabled={isBuiltin}
                    onClick={() => openEdit("instructions")}
                    className={cn(
                      "group mb-4 block w-full border-b border-hairline pb-4 text-left",
                      !isBuiltin && "cursor-pointer",
                    )}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-body font-medium text-primary">Instructions</span>
                      {!isBuiltin ? (
                        <span className="inline-flex items-center gap-1 text-caption text-secondary opacity-0 transition-opacity duration-fast ease-out group-hover:opacity-100">
                          <Pencil className="size-3" />
                          Edit
                        </span>
                      ) : null}
                    </div>
                    <p className="m-0 line-clamp-3 text-footnote text-secondary transition-colors duration-fast ease-out group-hover:text-primary">
                      {routine.prompt}
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={isBuiltin}
                    onClick={() => openEdit("trigger")}
                    className={cn(
                      "group mb-4 block w-full border-b border-hairline pb-4 text-left",
                      !isBuiltin && "cursor-pointer",
                    )}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-body font-medium text-primary">Repeats</span>
                      {!isBuiltin ? (
                        <span className="inline-flex items-center gap-1 text-caption text-secondary opacity-0 transition-opacity duration-fast ease-out group-hover:opacity-100">
                          <Pencil className="size-3" />
                          Edit
                        </span>
                      ) : null}
                    </div>
                    <div className="text-footnote text-primary">
                      {formatScheduleSummary(routine.scheduleType, routine.schedule)}
                    </div>
                  </button>

                  <div
                    className={cn(
                      "mb-4 pb-4",
                      (routine.watchKind || routine.checkScript) && "border-b border-hairline",
                    )}
                  >
                    <div className="mb-2 text-body font-medium text-primary">Permissions</div>
                    <button
                      type="button"
                      disabled={isBuiltin}
                      onClick={() => openEdit("permissions")}
                      className={cn(
                        "flex w-[calc(100%+1rem)] -mx-2 items-start gap-2.5 rounded-lg p-2 text-left transition-colors duration-fast ease-out",
                        !isBuiltin && "cursor-pointer hover:bg-fill-ghost-hover",
                      )}
                    >
                      <FastForward className="mt-0.5 size-4 shrink-0 text-secondary" />
                      <div className="min-w-0">
                        <div className="text-footnote text-primary">Auto</div>
                        <div className="text-caption text-secondary">Runs without asking.</div>
                      </div>
                    </button>
                  </div>

                  {routine.watchKind || routine.checkScript ? (
                    <button
                      type="button"
                      disabled={isBuiltin}
                      onClick={() => openEdit("advanced")}
                      className={cn("group block w-full text-left", !isBuiltin && "cursor-pointer")}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="text-body font-medium text-primary">Watch</span>
                        {!isBuiltin ? (
                          <span className="inline-flex items-center gap-1 text-caption text-secondary opacity-0 transition-opacity duration-fast ease-out group-hover:opacity-100">
                            <Pencil className="size-3" />
                            Edit
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2 text-footnote text-secondary transition-colors duration-fast ease-out group-hover:text-primary">
                        <Eye className="size-3.5 shrink-0 text-muted" />
                        <span className="truncate">
                          Zero-token pre-check · {routine.watchKind ?? "script"}
                        </span>
                      </div>
                    </button>
                  ) : null}
                </aside>
              </div>
            </>
          )}
        </div>
      </div>

      {selectedRun ? (
        <RunLogDrawer
          run={selectedRun}
          tab={logTab}
          retrying={runNow.isPending}
          onTabChange={setLogTab}
          onClose={() => setSelectedRunId(null)}
          onOpenThread={handleOpenThread}
          onRunAgain={() => {
            setSelectedRunId(null)
            void handleRunNow()
          }}
        />
      ) : null}

      <ScheduledTaskModal
        open={editOpen}
        onOpenChange={setEditOpen}
        initialDraft={editDraft}
        initialFocus={editFocus}
      />
    </div>
  )
}
