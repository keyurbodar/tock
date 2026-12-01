import { cn } from "~/lib/utils"
import { Icon } from "~/components/ui/icon"
export type OrbStatus = "working" | "thinking" | "needs" | "failed" | "done"
export type OrbSize = "row" | "corner"

/**
 * A chat's status mark, t3code's sidebar TopStatusIcon (t3code:apps/web/src/components/sidebar/SidebarThreadRow.tsx
 * TOP_STATUS_ICONS and topStatus): working is a dashed circle in info, waiting on you (t3code's "input") a question
 * bubble in indigo, failed an alert circle in error, done a check circle in success. Thinking is a working run, so it
 * takes working's mark. Phosphor glyphs stand in for t3code's lucide ones; the dashed circle is drawn, as Tock's set
 * has none. `corner` sits the mark on a small tile.
 */
export const ORB: Record<OrbStatus, { label: string; class: string }> = {
  working: { label: "Working", class: "text-info-foreground" },
  thinking: { label: "Working", class: "text-info-foreground" },
  needs: { label: "Input", class: "text-indigo-600 dark:text-indigo-300" },
  failed: { label: "Failed", class: "text-error-foreground" },
  done: { label: "Done", class: "text-success-foreground" },
}

export function Orb(props: { status: OrbStatus; size?: OrbSize; label?: string; class?: string }) {
  return (
    <span
      class={cn("pointer-events-none grid shrink-0 place-items-center select-none", props.size === "corner" ? "size-4 rounded-[5px] bg-sidebar p-0.5" : "size-3", ORB[props.status].class, props.class)}
      data-status={props.status}
      data-size={props.size ?? "row"}
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      {props.status === "working" || props.status === "thinking" ? (
        <svg viewBox="0 0 24 24" class="size-full fill-none stroke-current stroke-2 [stroke-linecap:round]">
          <circle cx="12" cy="12" r="10" stroke-dasharray="3.9 3.95" />
        </svg>
      ) : (
        <Icon class="size-full" name={props.status === "needs" ? "chat-circle" : props.status === "failed" ? "warning-circle" : "check-circle"} />
      )}
    </span>
  )
}
