/**
 * Port of coworkers' RoutineCard (coworkers:src/components/routine-card.tsx @05d315f)
 * styled with Tock's semantic tokens (surface step, zero borders, tabular cadence).
 */
import { Show } from "solid-js"
import { Icon } from "~/components/ui/icon"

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

export function RoutineCard(props: {
  name: string
  scheduleType: string
  schedule: string
  prompt: string
  enabled?: boolean
}) {
  return (
    <section class="flex w-full max-w-190 min-w-0 flex-col gap-2 overflow-x-clip rounded-12 bg-surface-raised p-3.5 shadow-low">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <Icon name="clock" class="size-4 shrink-0 text-fg-muted" />
          <span class="truncate text-sm font-medium text-fg-strong">{props.name || "Routine"}</span>
        </div>
        <div class="flex shrink-0 items-center gap-1.5">
          <span class="rounded-6 bg-surface-sunken px-2 py-0.5 font-mono text-xs text-fg-muted tabular-nums">
            {formatSchedule(props.scheduleType, props.schedule)}
          </span>
          <span
            class={
              props.enabled === false
                ? "rounded-6 bg-wash px-1.5 py-0.5 text-xs text-fg-muted"
                : "rounded-6 bg-success-tint px-1.5 py-0.5 text-xs font-medium text-success"
            }
          >
            {props.enabled === false ? "Paused" : "Active"}
          </span>
        </div>
      </div>
      <Show when={props.prompt}>
        <p class="line-clamp-2 text-xs text-fg-muted">{props.prompt}</p>
      </Show>
    </section>
  )
}
