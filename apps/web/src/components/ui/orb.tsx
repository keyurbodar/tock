import { cn } from "~/lib/utils"
import { Icon } from "~/components/ui/icon"
export type OrbStatus = "working" | "thinking" | "needs" | "approval" | "failed" | "done"
export type OrbSize = "row" | "corner"

/**
 * A chat's status mark, t3code's sidebar TopStatusIcon (t3code:apps/web/src/components/sidebar/SidebarThreadRow.tsx
 * TOP_STATUS_ICONS and topStatus): working is a dashed circle in info, waiting on you (t3code's "input") a question
 * bubble in indigo, waiting on your approval a shield in warning, failed an alert circle in error, done a check circle in success. Thinking is a working run, so it
 * takes working's mark. Phosphor glyphs stand in for t3code's lucide ones (CircleDashed, MessageCircleQuestion,
 * CircleAlert, CircleCheck). `corner` sits the mark on a small tile.
 */
export const ORB: Record<OrbStatus, { label: string; class: string }> = {
  working: { label: "Working", class: "text-accent" },
  thinking: { label: "Working", class: "text-accent" },
  needs: { label: "Input", class: "text-tint-violet dark:text-tint-violet" },
  approval: { label: "Approval", class: "text-warning" },
  failed: { label: "Failed", class: "text-danger" },
  done: { label: "Done", class: "text-success" },
}

export function Orb(props: { status: OrbStatus; size?: OrbSize; label?: string; class?: string }) {
  return (
    <span
      class={cn("pointer-events-none grid shrink-0 place-items-center select-none", props.size === "corner" ? "size-4 rounded-[5px] bg-page p-0.5" : "size-3", ORB[props.status].class, props.class)}
      data-status={props.status}
      data-size={props.size ?? "row"}
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      <Icon class="size-full" name={props.status === "working" || props.status === "thinking" ? "circle-dashed" : props.status === "needs" ? "chat-circle" : props.status === "approval" ? "shield" : props.status === "failed" ? "warning-circle" : "check-circle"} />
    </span>
  )
}
