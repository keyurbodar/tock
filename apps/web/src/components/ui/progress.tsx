import * as P from "@ui-sdk/solid/progress"
import { cn } from "~/lib/utils"

/**
 * A progress bar on ui-sdk Progress, which owns the progressbar role, the value's range and what screen readers hear.
 * `value` is the fraction done, 0 to 1; null is a task under way whose progress is unknown, drawn as a full bar that
 * pulses. The fill takes the surface's accent, or the success or danger colour once the task is done or has failed.
 */
export function ProgressBar(props: { value: number | null; label: string; tone?: "active" | "done" | "failed"; class?: string }) {
  return (
    <P.Progress value={props.value} min={0} max={1} format={{ style: "percent" }} aria-label={props.label} class={props.class}>
      <P.ProgressTrack class="h-1.5 w-full overflow-hidden rounded-full bg-fill-ghost-hover">
        <P.ProgressIndicator
          class={cn(
            "h-full rounded-full transition-[width] duration-snap ease-out data-indeterminate:w-full data-indeterminate:animate-pulse",
            props.tone === "done" ? "bg-success" : props.tone === "failed" ? "bg-danger" : "bg-(--surface-accent,var(--cds-fill-accent))",
          )}
        />
      </P.ProgressTrack>
    </P.Progress>
  )
}
