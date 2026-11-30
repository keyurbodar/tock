import type { JSX } from "@solidjs/web"
import { Show, type ComponentProps } from "solid-js"
import { Button as Base } from "@ui-sdk/solid/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/solid/tooltip"

/**
 * Buttons, Capy's (CDS Primitives · Buttons): one height per control size, a ground per variant, colour and ground eased
 * at Capy's measured 100ms. Built on ui-sdk Button, which owns pending, disabled and keyboard behaviour.
 */
const size = { xs: "h-control-xs px-2 text-xs gap-1", sm: "h-control-sm px-2.5 text-sm gap-1.5", base: "h-control-base px-3 text-sm gap-2" } as const
const variant = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "bg-button text-foreground shadow-raised hover:bg-button-hover",
  ghost: "text-muted-foreground-1 hover:bg-secondary hover:text-foreground",
  soft: "bg-secondary text-foreground hover:bg-secondary-hover",
  destructive: "bg-destructive-soft text-destructive hover:bg-destructive-soft-hover",
} as const
const base = "inline-flex flex-none items-center justify-center rounded-md font-medium whitespace-nowrap select-none transition-[color,background-color,scale] duration-(--duration-color) ease-in-out active:scale-97 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-50 aria-disabled:opacity-50"

export type ButtonVariant = keyof typeof variant
export type ButtonSize = keyof typeof size

type BaseProps = Omit<ComponentProps<typeof Base>, "class">

export function Button(props: BaseProps & { variant?: ButtonVariant; size?: ButtonSize; class?: string }) {
  return <Base {...props} class={base + " " + size[props.size ?? "sm"] + " " + variant[props.variant ?? "secondary"] + (props.class ? " " + props.class : "")} />
}

const square = { xs: "size-control-xs", sm: "size-control-sm", base: "size-control-base" } as const

/** A square icon button that names itself in a tooltip (CDS: 24px in rails, 28px in toolbars). */
export function IconButton(props: BaseProps & { label: string; size?: ButtonSize; variant?: ButtonVariant; tip?: boolean; side?: "top" | "bottom" | "left" | "right"; class?: string }) {
  const cls = () => base + " " + square[props.size ?? "sm"] + " " + variant[props.variant ?? "ghost"] + (props.class ? " " + props.class : "")
  return (
    <Show when={props.tip !== false} fallback={<Base {...props} aria-label={props.label} class={cls()} />}>
      <Tooltip delay={600} closeOnPress={false}>
        {/* Our props go to the trigger part, which merges its handlers after ours; the rendered button gets the merged set. */}
        <TooltipTrigger {...(props as object)} aria-label={props.label} class={cls()} render={(trigger) => <Base {...(trigger as object)} />} />
        <TipContent side={props.side}>{props.label}</TipContent>
      </Tooltip>
    </Show>
  )
}

/** The tooltip bubble: popover ground, 12px, Capy's fade at its measured reveal timing. */
export function TipContent(props: { side?: "top" | "bottom" | "left" | "right"; children: JSX.Element }) {
  return (
    <TooltipContent side={props.side ?? "top"} sideOffset={6} class="z-(--z-tooltip) flex h-control-xs items-center rounded-md bg-popover px-2 text-xs text-foreground shadow-sheet transition-opacity duration-(--duration-reveal) ease-out-quint data-starting-style:opacity-0 data-ending-style:opacity-0">
      {props.children}
    </TooltipContent>
  )
}

/** An unstyled press target on ui-sdk Button, for composites that draw their own surface (media tiles, notification rows). */
export function Pressable(props: ComponentProps<typeof Base>) {
  return <Base {...props} />
}
