import { omit, Show, type ComponentProps } from "solid-js"
import { Button as Base } from "@ui-sdk/solid/button"
import { Tooltip, TooltipPopup, TooltipTrigger } from "./tooltip"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "~/lib/utils"

/**
 * Buttons, t3code's (t3code:apps/web/src/components/ui/button.tsx @f0a25747): its base, sizes and variants verbatim, on
 * ui-sdk Button, which owns pending, disabled and keyboard behaviour.
 */
const buttonBase = "[--control-icon-color:currentColor] [&_svg]:-mx-0.5 relative inline-flex max-w-full shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-8)] font-medium text-base outline-none transition-[background-color,color,scale] [&:active:not([aria-haspopup])]:scale-(--scale-press) before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-8)-1px)] pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-64 aria-disabled:cursor-not-allowed aria-disabled:opacity-64 sm:text-sm [&_svg:not([class*='text-'])]:text-[var(--control-icon-color)] [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0"

const sizes = {
  "block": "h-auto min-w-0 w-full justify-start text-left whitespace-normal wrap-anywhere",
  "compact": "h-7 gap-1.5 rounded-6 px-2 text-xs before:rounded-[calc(var(--radius-6)-1px)] [&_svg:not([class*='size-'])]:size-3.5",
  "default": "h-9 px-3 sm:h-8",
  "icon": "size-9 sm:size-8",
  "icon-lg": "size-10 sm:size-9",
  "icon-micro": "hit-coarse size-5 rounded-4 p-0 before:rounded-[calc(var(--radius-4)-1px)] [&_svg:not([class*='size-'])]:size-3",
  "icon-tiny": "hit-coarse size-4 p-0 [&_svg:not([class*='size-'])]:size-3",
  "icon-sm": "size-8 sm:size-7",
  "icon-sm-pill": "size-8 rounded-rounded before:rounded-rounded sm:size-7",
  "icon-xl": "size-11 sm:size-10 [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-4.5",
  "icon-xs": "size-7 sm:size-6 not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-4 sm:not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-3.5",
  "lg": "h-10 px-3.5 sm:h-9",
  "micro": "h-5 gap-1.5 rounded-4 px-1.5 text-2xs before:rounded-[calc(var(--radius-4)-1px)] sm:text-2xs [&_svg:not([class*='size-'])]:size-3 sm:[&_svg:not([class*='size-'])]:size-3",
  "multiline": "min-h-9 px-3 py-1.5 whitespace-normal sm:min-h-8",
  "sm": "h-8 gap-1.5 px-2.5 sm:h-7",
  "sm-touch": "h-11 gap-1.5 px-2.5 sm:h-7",
  "sm-pill": "h-8 gap-1.5 rounded-rounded px-2.5 sm:h-7",
  "sm-multiline": "min-h-8 gap-1.5 px-2.5 py-1 whitespace-normal sm:min-h-7",
  "xl": "h-11 px-4 text-lg sm:h-10 sm:text-base [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-4.5",
  "xs": "h-7 gap-1.5 px-2 text-sm sm:h-6 sm:text-xs [&_svg:not([class*='size-'])]:size-4 sm:[&_svg:not([class*='size-'])]:size-3.5",
} as const

const variants = {
  "default": "bg-accent text-accent-fg hover:bg-accent-hover data-pressed:bg-accent-hover",
  "destructive": "bg-danger-emphasis text-on-scrim hover:bg-danger-emphasis-hover data-pressed:bg-danger-emphasis-hover",
  "destructive-outline": "bg-control text-danger hover:bg-danger-tint hover:text-danger-emphasis data-pressed:bg-danger-tint data-pressed:text-danger-emphasis",
  "ghost": "[--control-icon-color:var(--color-fg-muted)] text-fg data-pressed:bg-surface-pressed hover:bg-surface-pressed hover:[--control-icon-color:currentColor] data-pressed:[--control-icon-color:currentColor]",
  "ghost-muted": "[--control-icon-color:currentColor] text-fg-muted data-pressed:bg-surface-pressed hover:bg-surface-pressed hover:text-fg data-pressed:text-fg",
  "ghost-destructive": "[--control-icon-color:currentColor] text-fg-muted data-pressed:bg-surface-pressed hover:bg-surface-pressed hover:text-danger data-pressed:text-danger",
  "glass": "glass [--control-icon-color:var(--color-fg-muted)] rounded-rounded text-fg shadow-low before:rounded-rounded hover:[--control-icon-color:currentColor] data-pressed:[--control-icon-color:currentColor]",
  "link": "underline-offset-4 hover:underline data-pressed:underline",
  "media-close": "[--control-icon-color:currentColor] bg-scrim-control text-on-scrim shadow-low hover:bg-scrim-control-hover data-pressed:bg-scrim-control-hover focus-visible:ring-on-scrim",
  "media-navigation": "[--control-icon-color:currentColor] absolute top-1/2 z-20 -translate-y-1/2 text-on-scrim-muted hover:bg-on-scrim-wash data-pressed:bg-on-scrim-wash hover:text-on-scrim data-pressed:text-on-scrim focus-visible:ring-on-scrim focus-visible:ring-offset-transparent",
  "outline": "[--control-icon-color:var(--color-fg-muted)] bg-control text-fg hover:bg-control-hover data-pressed:bg-control-hover hover:[--control-icon-color:currentColor] data-pressed:[--control-icon-color:currentColor]",
  "overlay": "bg-scrim-control text-on-scrim-muted hover:bg-scrim-control-hover data-pressed:bg-scrim-control-hover",
  "secondary": "bg-control text-control-fg hover:bg-control-hover data-pressed:bg-control-hover",
  "warning-outline": "bg-warning-tint text-warning hover:bg-warning-tint-hover hover:text-warning-emphasis data-pressed:bg-warning-tint-hover data-pressed:text-warning-emphasis",
} as const

/** t3code's buttonVariants: the same cva call, base, sizes and variants. */
export const buttonVariants = cva(buttonBase, { defaultVariants: { size: "default", variant: "default" }, variants: { size: sizes, variant: variants } })

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>

export const buttonClass = (variant?: ButtonVariant, size?: ButtonSize, extra?: string) => cn(buttonVariants({ variant, size }), extra)

type BaseProps = Omit<ComponentProps<typeof Base>, "class">

export function Button(props: BaseProps & { variant?: ButtonVariant; size?: ButtonSize; class?: string }) {
  return <Base data-slot="button" {...props} class={buttonClass(props.variant, props.size, props.class)} />
}

/** A square icon button that names itself in a tooltip, t3code's icon sizes. */
export function IconButton(props: BaseProps & { label: string; size?: Extract<ButtonSize, `icon${string}`>; variant?: ButtonVariant; tip?: boolean; side?: "top" | "bottom" | "left" | "right"; class?: string }) {
  const cls = () => buttonClass(props.variant ?? "ghost", props.size ?? "icon-sm", props.class)
  return (
    <Show when={props.tip !== false} fallback={<Base data-slot="button" {...props} aria-label={props.label} class={cls()} />}>
      <Tooltip closeOnPress={false}>
        {/* Our props go to the trigger part, which merges its handlers after ours; the rendered button gets the merged set. */}
        <TooltipTrigger {...(props as object)} aria-label={props.label} class={cls()} render={(trigger) => <Base data-slot="button" {...(trigger as object)} />} />
        <TooltipPopup side={props.side}>{props.label}</TooltipPopup>
      </Tooltip>
    </Show>
  )
}

/** t3code's inlineButtonVariants (the tones Tock uses): a text-weight button inside running text, as approval actions are. */
const inlineButtonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center gap-0.5 font-medium underline-offset-2 [text-align:var(--inline-button-text-align,center)] [white-space:var(--inline-button-white-space,nowrap)] hover:underline focus-visible:outline-2 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-64",
  {
    defaultVariants: { tone: "default" },
    variants: {
      tone: {
        default: "text-fg",
        muted: "text-fg-muted hover:text-fg",
      },
    },
  },
)

export function InlineButton(props: BaseProps & VariantProps<typeof inlineButtonVariants> & { class?: string }) {
  return <Base data-slot="inline-button" {...omit(props, "tone", "class")} class={cn(inlineButtonVariants({ tone: props.tone }), props.class)} />
}

/** An unstyled press target on ui-sdk Button, for composites that draw their own surface (media tiles, notification rows). */
export function Pressable(props: ComponentProps<typeof Base>) {
  return <Base {...props} />
}
