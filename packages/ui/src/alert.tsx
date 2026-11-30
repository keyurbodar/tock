import type { JSX } from "@solidjs/web"
import { Icon, type IconName } from "./icon"

/**
 * A status banner (CDS Panels & data · Alerts; t3code's banner lane): one 12px line on the popover ground with its mark,
 * sliding in under the header while the connection drops and turning to "Back online" for a beat.
 */
export function Banner(props: { state: "off" | "on" | "ok"; icon: IconName; children: JSX.Element }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-hidden={props.state === "off" ? "true" : undefined}
      data-state={props.state}
      class="pointer-events-none absolute top-full left-1/2 z-(--z-sticky) flex h-control-sm -translate-x-1/2 items-center gap-2 rounded-full bg-popover px-3 text-xs text-foreground shadow-sheet transition-[opacity,translate] duration-(--duration-move) ease-out-quint data-[state=off]:-translate-y-2 data-[state=off]:opacity-0 data-[state=ok]:text-success"
    >
      <Icon name={props.icon} size="chip" />
      {props.children}
    </div>
  )
}
