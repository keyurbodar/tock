import type { JSX } from "@solidjs/web"
import { children, Show } from "solid-js"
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
      class="pointer-events-none absolute top-full left-1/2 z-(--z-sticky) flex h-control-sm -translate-x-1/2 items-center gap-2 rounded-full material-over px-3 text-xs text-foreground transition-[opacity,translate] duration-(--duration-move) ease-out-quint data-[state=off]:-translate-y-2 data-[state=off]:opacity-0 data-[state=ok]:text-success"
    >
      <Icon name={props.icon} size="chip" />
      {props.children}
    </div>
  )
}

const alertSurface = { default: "", glass: "alert-glass" } as const
const alertVariant = {
  default: "bg-transparent dark:bg-input/32 [&_svg]:text-muted-foreground",
  sidebar:
    "rounded-lg border-sidebar-border bg-sidebar-control-surface px-2 py-1.5 text-[11px] leading-4 [&_[data-slot=alert-description]]:block [&_[data-slot=alert-description]]:text-sidebar-muted-foreground",
  error: "border-error/32 bg-error-surface text-error-foreground [&_[data-slot=alert-description]]:text-error-foreground/80 [&_svg]:text-error",
  info: "border-info/32 bg-info/4 [&_svg]:text-info",
  success: "border-success/32 bg-success/4 [&_svg]:text-success",
  warning: "border-warning/32 bg-warning-surface text-warning-foreground [&_[data-slot=alert-description]]:text-warning-foreground/80 [&_svg]:text-warning",
} as const

const slotOf = (node: unknown) => (node instanceof HTMLElement ? node.dataset.slot : undefined)

/**
 * t3code:apps/web/src/components/ui/alert.tsx. Children sort into icon, content (title, description) and action by
 * their data-slot, as t3code's Alert does by component type.
 */
export function Alert(props: { variant?: keyof typeof alertVariant; surface?: keyof typeof alertSurface; controlAlignment?: "center" | "first-line"; class?: string; children: JSX.Element }) {
  const resolved = children(() => props.children)
  const nodes = () => resolved.toArray()
  const icon = () => nodes().filter((node) => slotOf(node) !== "alert-action" && slotOf(node) !== "alert-title" && slotOf(node) !== "alert-description" && node instanceof Element)
  const content = () => nodes().filter((node) => slotOf(node) === "alert-title" || slotOf(node) === "alert-description" || !(node instanceof Element))
  const action = () => nodes().filter((node) => slotOf(node) === "alert-action")
  const firstLine = () => (props.controlAlignment ?? "center") === "first-line"
  return (
    <div
      class={"relative rounded-xl border px-3.5 py-3 text-card-foreground text-sm " + alertSurface[props.surface ?? "default"] + " " + alertVariant[props.variant ?? "default"] + (props.class ? " " + props.class : "")}
      data-slot="alert"
      data-variant={props.variant ?? "default"}
      role="alert"
    >
      <div class={"flex gap-2 " + (firstLine() ? "items-start" : "items-center") + (firstLine() && action().length > 0 ? " min-h-7 pt-1 sm:min-h-6 sm:pt-0.5" : "")}>
        <Show when={icon().length > 0}>
          <div class={"flex shrink-0 items-center justify-center " + (firstLine() ? "h-lh w-4 [&>svg]:size-4" : "size-4 [&>svg]:size-full")}>{icon()}</div>
        </Show>
        <Show when={content().length > 0}>
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">{content()}</div>
        </Show>
        <Show when={action().length > 0}>
          <div class={"flex shrink-0 items-center " + (firstLine() ? "h-lh self-start" : "self-center")}>{action()}</div>
        </Show>
      </div>
    </div>
  )
}

export function AlertTitle(props: { class?: string; children: JSX.Element }) {
  return <div class={"font-medium" + (props.class ? " " + props.class : "")} data-slot="alert-title">{props.children}</div>
}

export function AlertDescription(props: { class?: string; children: JSX.Element }) {
  return <div class={"flex flex-col gap-2.5 text-muted-foreground" + (props.class ? " " + props.class : "")} data-slot="alert-description">{props.children}</div>
}

export function AlertAction(props: { class?: string; children: JSX.Element }) {
  return <div class={"flex gap-1" + (props.class ? " " + props.class : "")} data-slot="alert-action">{props.children}</div>
}
