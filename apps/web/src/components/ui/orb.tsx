import { cn } from "~/lib/utils"
export type OrbStatus = "working" | "thinking" | "needs" | "failed" | "done"
export type OrbSize = "row" | "corner"

/**
 * A chat's or a step's status as a CDS status mark: an arc that turns while it works (blue) or thinks (violet), an
 * amber ring holding a dot while it waits on you, a red disc with a cross when it failed and a green disc with a check
 * when it finished. `corner` sits the mark on a small tile. Decorative unless `label` names it.
 */
/** t3code's sidebar status tones (Sidebar.logic.ts): working sky, needs-you amber, failed red, done emerald; thinking takes its violet. */
const TONE: Record<OrbStatus, string> = {
  working: "text-sky-600 dark:text-sky-300/80",
  thinking: "text-violet-600 dark:text-violet-300/90",
  needs: "text-amber-600 dark:text-amber-300/90",
  failed: "text-red-600 dark:text-red-300/90",
  done: "text-emerald-600 dark:text-emerald-300/90",
}

export function Orb(props: { status: OrbStatus; size?: OrbSize; label?: string; class?: string }) {
  return (
    <span
      class={cn(
        "pointer-events-none grid flex-none place-items-center select-none",
        props.size === "corner" ? "size-4 rounded-[5px] bg-sidebar p-0.5" : "size-3",
        TONE[props.status],
        props.class,
      )}
      data-status={props.status}
      data-size={props.size ?? "row"}
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      <svg viewBox="0 0 12 12" class="size-full overflow-visible fill-none stroke-current stroke-[1.5] [stroke-linecap:round] [stroke-linejoin:round]">
        {props.status === "working" || props.status === "thinking" ? (
          <>
            <circle class="opacity-25" cx="6" cy="6" r="4.5" />
            <path class="origin-center [transform-box:view-box] motion-safe:animate-spin" d="M6 1.5a4.5 4.5 0 0 1 4.5 4.5" />
          </>
        ) : props.status === "needs" ? (
          <>
            <circle cx="6" cy="6" r="4.5" />
            <circle class="fill-current stroke-none" cx="6" cy="6" r="1.75" />
          </>
        ) : (
          <>
            <circle class="fill-current stroke-none" cx="6" cy="6" r="5.5" />
            <path class="stroke-background stroke-[1.4]" d={props.status === "failed" ? "M4 4l4 4M8 4l-4 4" : "M3.6 6.2l1.6 1.6 3.2-3.4"} />
          </>
        )}
      </svg>
    </span>
  )
}
