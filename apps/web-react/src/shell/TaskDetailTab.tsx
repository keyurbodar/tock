import {
  CheckCircle2,
  Clock,
  FileCode2,
  Hash,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react"
import { dirOf } from "~/lib/dir"
import { cn } from "~/lib/utils"
import { openThread, pushAppToast, titleOf, useSessions } from "~/state/app-store"
import { useArtifactsQuery, useDecideTaskMutation, useTasksQuery } from "~/state/queries"
import { useWorkspaceStore } from "~/state/workspace-store"
import type { TaskStatus } from "~/state/workspace-source"

export interface TaskDetailTabProps {
  readonly taskId: string
  readonly onNavigateThread?: (id: string) => void
}

const STATUS_BADGE: Readonly<Record<TaskStatus, { readonly label: string; readonly cls: string }>> = {
  working: { label: "Working", cls: "bg-accent text-accent" },
  "needs-input": { label: "Needs input", cls: "bg-warning text-warning" },
  ready: { label: "Ready", cls: "bg-success text-success" },
  idle: { label: "To do", cls: "bg-fill-control text-secondary" },
  done: { label: "Done", cls: "bg-success text-success" },
}

const PRIORITY_BADGE: Readonly<Record<string, { readonly label: string; readonly cls: string }>> = {
  urgent: { label: "Urgent", cls: "bg-danger text-danger" },
  high: { label: "High", cls: "bg-warning text-warning" },
  medium: { label: "Medium", cls: "bg-fill-control text-secondary" },
  low: { label: "Low", cls: "bg-fill-control text-muted" },
}

export function TaskDetailTab({ taskId, onNavigateThread }: TaskDetailTabProps) {
  const { data: tasks = [], isPending } = useTasksQuery()
  const { data: artifacts = [] } = useArtifactsQuery()
  const sessions = useSessions()
  const decideTask = useDecideTaskMutation()
  const openArtifactTab = useWorkspaceStore((s) => s.openArtifactTab)

  const task = tasks.find((t) => t.id === taskId)

  if (isPending && !task) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <div className="h-5 w-2/3 animate-skeleton rounded bg-fill-control" />
        <div className="h-4 w-1/3 animate-skeleton rounded bg-fill-control" />
        <div className="h-24 w-full animate-skeleton rounded-lg bg-fill-control" />
      </div>
    )
  }

  if (!task) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <p className="text-footnote font-medium text-primary">Task not found</p>
        <p className="text-caption text-muted">
          This task may have been completed or removed.
        </p>
      </div>
    )
  }

  const statusMeta = STATUS_BADGE[task.status]
  const priorityMeta = task.priority ? PRIORITY_BADGE[task.priority] : undefined
  const linkedSession = task.channelId
    ? sessions.find((s) => s.id === task.channelId)
    : undefined
  const linkedArtifact = task.artifactId
    ? artifacts.find((a) => a.id === task.artifactId)
    : undefined

  const handleDecision = (status: "completed" | "dismissed" | "to_do") => {
    decideTask.mutate(
      { taskId: task.id, status },
      {
        onSuccess: () => {
          const msg =
            status === "completed"
              ? "Task marked complete"
              : status === "dismissed"
                ? "Task dismissed"
                : "Task reopened"
          pushAppToast({ type: "success", title: msg })
        },
        onError: (err) => {
          pushAppToast({
            type: "error",
            title: "Couldn’t update task",
            description: err instanceof Error ? err.message : String(err),
          })
        },
      },
    )
  }

  const handleJumpChannel = () => {
    if (!task.channelId) return
    openThread(task.channelId)
    onNavigateThread?.(task.channelId)
  }

  const handleJumpArtifact = () => {
    if (!task.artifactId) return
    openArtifactTab(
      task.artifactId,
      linkedArtifact?.title ?? "Artifact",
      linkedArtifact?.kind,
    )
  }

  return (
    <div className="tk-scroll flex h-full flex-col overflow-y-auto p-4">
      {/* Title + badges */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium",
              statusMeta.cls,
            )}
          >
            {task.status === "working" && <Sparkles className="size-2.5 animate-pulse" />}
            {statusMeta.label}
          </span>
          {priorityMeta && (
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2 py-0.5 text-2xs font-medium",
                priorityMeta.cls,
              )}
            >
              {priorityMeta.label}
            </span>
          )}
          {task.dueAt ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-fill-control px-2 py-0.5 text-2xs text-secondary">
              <Clock className="size-2.5" />
              Due {new Date(task.dueAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            </span>
          ) : (
            <span className="text-2xs text-muted">Updated {task.age}</span>
          )}
        </div>

        <h2
          dir={dirOf(task.title)}
          className={cn(
            "text-heading font-semibold text-primary",
            task.resolved && "text-muted line-through",
          )}
        >
          {task.title}
        </h2>
      </div>

      {/* Note / description */}
      {task.note ? (
        <div className="mt-4 rounded-xl border border-hairline bg-surface-1 p-3.5 text-footnote leading-relaxed whitespace-pre-wrap text-secondary">
          {task.note}
        </div>
      ) : (
        <div className="mt-4 rounded-xl border border-hairline bg-surface-1 p-3.5 text-caption text-muted">
          No additional notes for this task.
        </div>
      )}

      {/* Status actions */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {task.resolved ? (
          <button
            type="button"
            disabled={decideTask.isPending}
            onClick={() => handleDecision("to_do")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-fill-secondary px-3 text-footnote font-medium text-primary transition-colors hover:bg-fill-secondary-hover disabled:opacity-disabled"
          >
            <RotateCcw className="size-3.5" />
            <span>Reopen</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={decideTask.isPending}
              onClick={() => handleDecision("completed")}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-fill-primary px-3 text-footnote font-medium text-on-primary transition-colors hover:bg-fill-primary-hover disabled:opacity-disabled"
            >
              <CheckCircle2 className="size-3.5" />
              <span>Complete</span>
            </button>
            <button
              type="button"
              disabled={decideTask.isPending}
              onClick={() => handleDecision("dismissed")}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-fill-secondary px-3 text-footnote font-medium text-secondary transition-colors hover:bg-fill-secondary-hover hover:text-primary disabled:opacity-disabled"
            >
              <XCircle className="size-3.5" />
              <span>Dismiss</span>
            </button>
          </>
        )}
      </div>

      {/* Linked context jumps */}
      {(task.channelId || task.artifactId) && (
        <div className="mt-6 flex flex-col gap-2 border-t border-hairline pt-4">
          <span className="text-2xs font-medium uppercase text-muted">Linked context</span>

          {task.channelId && (
            <button
              type="button"
              onClick={handleJumpChannel}
              className="flex items-center justify-between gap-2 rounded-xl border border-hairline bg-surface-1 px-3 py-2 text-start transition-colors hover:bg-fill-ghost-hover"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Hash className="size-3.5 shrink-0 text-secondary" />
                <span className="truncate text-footnote font-medium text-primary">
                  {linkedSession ? titleOf(linkedSession) : task.channelId}
                </span>
              </span>
              <span className="shrink-0 text-2xs text-muted">Open channel</span>
            </button>
          )}

          {task.artifactId && (
            <button
              type="button"
              onClick={handleJumpArtifact}
              className="flex items-center justify-between gap-2 rounded-xl border border-hairline bg-surface-1 px-3 py-2 text-start transition-colors hover:bg-fill-ghost-hover"
            >
              <span className="flex min-w-0 items-center gap-2">
                <FileCode2 className="size-3.5 shrink-0 text-accent" />
                <span className="truncate text-footnote font-medium text-primary">
                  {linkedArtifact?.title ?? "Linked artifact"}
                </span>
              </span>
              <span className="shrink-0 text-2xs text-muted">Open artifact</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}
