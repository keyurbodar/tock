import type { JSX } from "@solidjs/web"
import type { ComponentProps } from "solid-js"
import * as T from "@ui-sdk/solid/tooltip"
import { cn } from "~/lib/utils"

/**
 * Tooltips, t3code's (t3code:apps/web/src/components/ui/tooltip.tsx @f0a25747) on ui-sdk Tooltip. ui-sdk opens after
 * Base UI's 600 ms rest, groups like t3code's shared tooltip (once one is open, or just was, the next opens at once and
 * gets data-instant) and draws positioner and popup as one element, so t3code's two class lists sit on it together.
 * Its scale-and-fade is t3code's, so it opts into motion.
 */
export const { Tooltip, createTooltipController } = T

export function TooltipTrigger(props: ComponentProps<typeof T.TooltipTrigger>) {
  return <T.TooltipTrigger data-slot="tooltip-trigger" {...props} />
}

const positioner = "pointer-events-none z-[140] max-w-(--available-width)"
const popup =
  "relative flex origin-(--transform-origin) rounded-md text-popover-foreground text-xs transition-[scale,opacity] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-md)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-instant:duration-0 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]"
const variants = {
  default: "border bg-popover not-dark:bg-clip-padding shadow-md/5",
  glass: "dropdown-glass shadow-xl shadow-black/25 before:hidden",
  code: "border bg-popover not-dark:bg-clip-padding shadow-md/5",
} as const

export function TooltipPopup(props: {
  variant?: keyof typeof variants
  side?: "top" | "bottom" | "left" | "right"
  align?: "start" | "center" | "end"
  sideOffset?: number
  class?: string
  children: JSX.Element
}) {
  const variant = () => props.variant ?? "default"
  return (
    <T.TooltipContent
      side={props.side ?? "top"}
      align={props.align ?? "center"}
      sideOffset={props.sideOffset ?? 4}
      data-slot="tooltip-popup"
      data-motion=""
      class={cn(
        positioner,
        popup,
        variants[variant()],
        variant() === "code" ? "max-w-120 wrap-anywhere text-left font-mono text-[11px] leading-relaxed" : "max-w-80 wrap-anywhere whitespace-normal leading-snug",
        props.class,
      )}
    >
      <div class="min-w-0 px-2 py-1" data-slot="tooltip-viewport">
        {props.children}
      </div>
    </T.TooltipContent>
  )
}

/** t3code's SharedTooltipTrigger: `render` is the trigger element, `label` the tooltip it names. */
export function TooltipLabel(props: { label: JSX.Element; side?: "top" | "bottom" | "left" | "right"; variant?: keyof typeof variants; class?: string; render: (trigger: object) => JSX.Element }) {
  return (
    <Tooltip closeOnPress={false}>
      <TooltipTrigger render={(trigger) => props.render(trigger as object)} />
      <TooltipPopup side={props.side} variant={props.variant} class={props.class}>
        {props.label}
      </TooltipPopup>
    </Tooltip>
  )
}
