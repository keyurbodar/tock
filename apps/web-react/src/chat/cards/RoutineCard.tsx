import { memo } from "react"
import { Clock } from "lucide-react"

function formatSchedule(scheduleType: string, schedule: string): string {
  if (scheduleType === "interval") {
    const sec = Number(schedule)
    if (Number.isFinite(sec) && sec > 0) {
      const mins = Math.max(1, Math.round(sec / 60))
      if (mins < 60) return `Every ${mins}m`
      const hours = Math.round(sec / 3600)
      if (hours < 24) return `Every ${hours}h`
      return `Every ${Math.round(sec / 86400)}d`
    }
  }
  return schedule || scheduleType
}

export interface RoutineCardProps {
  readonly name: string
  readonly scheduleType: string
  readonly schedule: string
  readonly prompt: string
  readonly enabled?: boolean
}

/**
 * 1:1 React port of `apps/web/src/chat/cards/routine-card.tsx`.
 */
export const RoutineCard = memo(function RoutineCard({
  name,
  scheduleType,
  schedule,
  prompt,
  enabled,
}: RoutineCardProps) {
  return (
    <section className="flex w-full max-w-190 min-w-0 flex-col gap-2 overflow-x-clip rounded-xl bg-surface-panel p-3.5 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Clock className="size-4 shrink-0 text-secondary" aria-hidden="true" />
          <span className="truncate text-body font-medium text-primary">{name || "Routine"}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-md bg-neutral px-2 py-0.5 font-mono text-caption text-secondary tabular-nums">
            {formatSchedule(scheduleType, schedule)}
          </span>
          <span
            className={
              enabled === false
                ? "rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-caption text-secondary"
                : "rounded-md bg-tint-green px-1.5 py-0.5 text-caption font-medium text-success"
            }
          >
            {enabled === false ? "Paused" : "Active"}
          </span>
        </div>
      </div>
      {prompt ? <p className="line-clamp-2 text-caption text-secondary">{prompt}</p> : null}
    </section>
  )
})
