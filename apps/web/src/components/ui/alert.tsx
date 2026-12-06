import type { JSX } from "@solidjs/web"
import { children, Show } from "solid-js"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "~/lib/utils"

const alertVariants = cva("relative rounded-xl px-3.5 py-3 text-primary text-body", {
  defaultVariants: { surface: "default", variant: "default" },
  variants: {
    surface: { default: "", glass: "glass" },
    variant: {
      default: "bg-transparent dark:bg-fill-ghost-hover [&_svg]:text-secondary",
      error: "bg-tint-red text-danger [&_[data-slot=alert-description]]:text-danger [&_svg]:text-danger",
    },
  },
})

const slotOf = (node: unknown) => (node instanceof HTMLElement ? node.dataset.slot : undefined)

/**
 * t3code:apps/web/src/components/ui/alert.tsx, with the variants Tock uses (default, error). Children sort into icon, content (title, description) and action by
 * their data-slot, as t3code's Alert does by component type.
 */
export function Alert(props: VariantProps<typeof alertVariants> & { controlAlignment?: "center" | "first-line"; class?: string; children: JSX.Element }) {
  const resolved = children(() => props.children)
  const nodes = () => resolved.toArray()
  const icon = () => nodes().filter((node) => slotOf(node) !== "alert-action" && slotOf(node) !== "alert-title" && slotOf(node) !== "alert-description" && node instanceof Element)
  const content = () => nodes().filter((node) => slotOf(node) === "alert-title" || slotOf(node) === "alert-description" || !(node instanceof Element))
  const action = () => nodes().filter((node) => slotOf(node) === "alert-action")
  const firstLine = () => (props.controlAlignment ?? "center") === "first-line"
  return (
    <div
      class={cn(alertVariants({ surface: props.surface, variant: props.variant }), props.class)}
      data-slot="alert"
      data-variant={props.variant ?? "default"}
      role="alert"
    >
      <div class={cn("flex gap-2", firstLine() ? "items-start" : "items-center", firstLine() && action().length > 0 && "min-h-7 pt-1 sm:min-h-6 sm:pt-0.5")}>
        <Show when={icon().length > 0}>
          <div class={cn("flex shrink-0 items-center justify-center", firstLine() ? "h-lh w-4 [&>svg]:size-4" : "size-4 [&>svg]:size-full")}>{icon()}</div>
        </Show>
        <Show when={content().length > 0}>
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">{content()}</div>
        </Show>
        <Show when={action().length > 0}>
          <div class={cn("flex shrink-0 items-center", firstLine() ? "h-lh self-start" : "self-center")}>{action()}</div>
        </Show>
      </div>
    </div>
  )
}

export function AlertTitle(props: { class?: string; children: JSX.Element }) {
  return <div class={cn("font-medium", props.class)} data-slot="alert-title">{props.children}</div>
}

export function AlertDescription(props: { class?: string; children: JSX.Element }) {
  return <div class={cn("flex flex-col gap-2.5 text-secondary", props.class)} data-slot="alert-description">{props.children}</div>
}

export function AlertAction(props: { class?: string; children: JSX.Element }) {
  return <div class={cn("flex gap-1", props.class)} data-slot="alert-action">{props.children}</div>
}
