import { useNavigate, useParams } from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  Loader2,
  MinusCircle,
  Pencil,
  Play,
  RotateCw,
  Trash2,
  Zap,
} from "lucide-react"
import { type ReactElement, useMemo, useState } from "react"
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
  ScheduledTaskModal,
  formatScheduleSummary,
  routineToDraft,
} from "./ScheduledTaskModal"

type HistoryFilter = "all" | "failed"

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

function RunRow({
  run,
  expanded,
  retrying,
  onToggle,
  onOpenThread,
  onRetry,
}: {
  readonly run: RoutineRunRecord
  readonly expanded: boolean
  readonly retrying: boolean
  readonly onToggle: () => void
  readonly onOpenThread: (threadId: string) => void
  readonly onRetry: () => void
}): ReactElement {
  const targetThreadId = run.threadId ?? run.sessionId ?? null
  const isFailed = run.status === "failed"
  const isSkipped = run.status === "skipped"
  const detailText = isFailed
    ? run.error || run.summary || "Run failed"
    : run.summary || (isSkipped ? "Skipped (unchanged)" : "Completed")

  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left text-footnote transition-colors duration-fast ease-out hover:bg-fill-ghost-hover"
      >
        <span className="grid size-4 shrink-0 place-items-center">
          {isFailed ? (
            <AlertTriangle className="size-4 text-danger" />
          ) : isSkipped ? (
            <MinusCircle className="size-4 text-muted" />
          ) : (
            <CheckCircle2 className="size-4 text-muted" />
          )}
        </span>

        <span className="w-24 shrink-0 text-primary tabular-nums">
          {formatRunDate(run.startedAt)}
        </span>

        <span className="min-w-0 flex-1 truncate text-secondary">
          {isFailed ? (
            <>
              <span className="text-danger">Failed</span>
              <span className="px-1.5 text-muted" aria-hidden="true">
                ·
              </span>
              <span>{run.error || run.summary || "Unknown error"}</span>
            </>
          ) : (
            detailText
          )}
        </span>

        <span className="w-14 shrink-0 text-right text-caption text-muted tabular-nums">
          {formatDuration(run.startedAt, run.endedAt)}
        </span>

        <span className="shrink-0 text-muted">
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </span>
      </button>

      {expanded ? (
        <div className="border-t border-hairline bg-fill-ghost-hover px-3.5 py-3 pl-10">
          <p
            className={cn(
              "m-0 whitespace-pre-wrap break-words text-footnote",
              isFailed ? "text-danger" : "text-secondary",
            )}
          >
            {detailText}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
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
            {isFailed ? (
              <button
                type="button"
                disabled={retrying}
                onClick={onRetry}
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                <RotateCw className={cn("size-3.5", retrying && "animate-spin")} />
                <span>{retrying ? "Retrying…" : "Retry"}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export function RoutineDetailPage(): ReactElement {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { readonly id?: string }
  const routineId = params.id ? decodeURIComponent(params.id) : ""

  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all")
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [editDraft, setEditDraft] = useState<ScheduledTaskDraft | null>(null)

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

  const openEditModal = () => {
    if (!routine || isBuiltin) return
    setEditDraft(routineToDraft(routine))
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
              <MenuItem disabled={isBuiltin} onClick={openEditModal}>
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
                            onClick={() => {
                              setHistoryFilter("all")
                              setExpandedRunId(latestFailedRun.id)
                            }}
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
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-body font-medium text-primary">History</h2>
                      {stats.total > 0 ? (
                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-caption text-secondary">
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
                              <span className="text-danger">{stats.failed} failed</span>
                            </>
                          ) : null}
                          {stats.skipped > 0 ? (
                            <>
                              <span className="text-muted" aria-hidden="true">
                                ·
                              </span>
                              <span>{stats.skipped} skipped</span>
                            </>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    {stats.total > 0 ? (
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
                    ) : null}
                  </div>

                  {runsQuery.isLoading ? (
                    <Skeleton className="h-24 w-full rounded-xl" />
                  ) : !isRunning && visiblePastRuns.length === 0 ? (
                    <div className="flex h-[52px] items-center justify-center rounded-xl bg-surface-card text-footnote text-secondary">
                      {historyFilter === "failed" ? "No failed runs" : "No runs yet"}
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-xl bg-surface-card divide-y divide-hairline">
                      {isRunning ? (
                        <div className="flex items-center gap-3 px-3.5 py-2.5 text-footnote">
                          <span className="grid size-4 shrink-0 place-items-center">
                            <Loader2 className="size-4 animate-spin text-primary" />
                          </span>
                          <span className="w-24 shrink-0 text-primary">Today, now</span>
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
                            onClick={() => void handleStopRun()}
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
                          expanded={expandedRunId === run.id}
                          retrying={runNow.isPending}
                          onToggle={() =>
                            setExpandedRunId((prev) => (prev === run.id ? null : run.id))
                          }
                          onOpenThread={handleOpenThread}
                          onRetry={() => void handleRunNow()}
                        />
                      ))}
                    </div>
                  )}
                </section>

                <aside className="space-y-5 lg:sticky lg:top-6 lg:self-start">
                  <button
                    type="button"
                    disabled={isBuiltin}
                    onClick={openEditModal}
                    className={cn(
                      "block w-full rounded-[10px] p-2 -mx-2 text-left transition-colors duration-fast ease-out",
                      !isBuiltin && "cursor-pointer hover:bg-fill-ghost-hover",
                    )}
                  >
                    <div className="text-body font-medium text-primary">Instructions</div>
                    <p className="mt-1.5 mb-0 line-clamp-3 text-footnote text-secondary">
                      {routine.prompt}
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={isBuiltin}
                    onClick={openEditModal}
                    className={cn(
                      "block w-full rounded-[10px] p-2 -mx-2 text-left transition-colors duration-fast ease-out",
                      !isBuiltin && "cursor-pointer hover:bg-fill-ghost-hover",
                    )}
                  >
                    <div className="text-body font-medium text-primary">Repeats</div>
                    <div className="mt-1.5 text-footnote text-secondary">
                      {formatScheduleSummary(routine.scheduleType, routine.schedule)}
                    </div>
                  </button>

                  <div className="-mx-2 rounded-[10px] p-2">
                    <div className="text-body font-medium text-primary">Permissions</div>
                    <div className="mt-2 flex items-start gap-2.5">
                      <Zap className="mt-0.5 size-4 shrink-0 text-secondary" />
                      <div className="min-w-0">
                        <div className="text-footnote font-medium text-primary">Auto</div>
                        <div className="text-caption text-secondary">Runs without asking.</div>
                      </div>
                    </div>
                  </div>

                  {routine.watchKind || routine.checkScript ? (
                    <button
                      type="button"
                      disabled={isBuiltin}
                      onClick={openEditModal}
                      className={cn(
                        "block w-full rounded-[10px] p-2 -mx-2 text-left transition-colors duration-fast ease-out",
                        !isBuiltin && "cursor-pointer hover:bg-fill-ghost-hover",
                      )}
                    >
                      <div className="text-body font-medium text-primary">Watch</div>
                      <div className="mt-1.5 flex items-center gap-2 text-footnote text-secondary">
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

      <ScheduledTaskModal
        open={editOpen}
        onOpenChange={setEditOpen}
        initialDraft={editDraft}
      />
    </div>
  )
}
