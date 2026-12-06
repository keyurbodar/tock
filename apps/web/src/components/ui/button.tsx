import { omit, Show, type ComponentProps } from "solid-js"
import { Button as Base } from "@ui-sdk/solid/button"
import { Tooltip, TooltipPopup, TooltipTrigger } from "./tooltip"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "~/lib/utils"

/**
 * Duet's Button (data-cds="Button"), on ui-sdk Button, which owns pending, disabled and keyboard behaviour. Anatomy as
 * Duet's: a control-height box (h-control, from its [data-size] scope: 20 xxs, 24 xs, 28 sm, 28/32 base, 40 lg), the
 * scope's radius (rounded), body text at the control weight, and a fill per variant. Ghost hovers to the 7.5% button
 * wash, an open menu keeps it, aria-pressed turns accent; a held press lays one more ghost wash on top. Nothing scales.
 * Icon-only buttons are square (w-control) with the scope's icon size.
 */
const buttonBase =
  "group/btn relative isolate inline-flex max-w-full shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded border-0 font-sans text-body font-control outline-none transition-[box-shadow,background-color,color] duration-fast ease-out focus-visible:shadow-focus disabled:pointer-events-none disabled:text-button-disabled aria-disabled:cursor-default aria-disabled:text-button-disabled pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 active:layers-1-fill-ghost-hover [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-icon"

/** Text buttons sit on the scope's control height and pad by its md step; icon-only ones are square. */
const text = "min-h-control px-[min(var(--cds-pad-md),var(--cds-button-pad-max,var(--cds-pad-md)))] py-[calc((var(--cds-h-control)-1lh)/2)]"
const icon = "h-control w-control aspect-square px-0"

const sizes = {
  "block": "cds-size-base min-h-control w-full min-w-0 justify-start px-[var(--cds-pad-md)] text-left whitespace-normal wrap-anywhere",
  "compact": "cds-size-xs " + text,
  "default": "cds-size-base " + text,
  "base": "cds-size-base " + text,
  "icon": "cds-size-base " + icon,
  "icon-lg": "cds-size-lg " + icon,
  "icon-micro": "cds-size-xxs hit-coarse " + icon,
  "icon-tiny": "cds-size-xxs hit-coarse " + icon,
  "icon-sm": "cds-size-sm " + icon,
  "icon-sm-pill": "cds-size-sm rounded-full " + icon,
  "icon-xl": "cds-size-lg " + icon,
  "icon-xs": "cds-size-xs " + icon,
  "lg": "cds-size-lg " + text,
  "micro": "cds-size-xxs " + text,
  "multiline": "cds-size-base whitespace-normal " + text,
  "sm": "cds-size-sm " + text,
  "sm-touch": "cds-size-sm " + text,
  "sm-pill": "cds-size-sm rounded-full " + text,
  "sm-multiline": "cds-size-sm whitespace-normal " + text,
  "xl": "cds-size-lg " + text,
  "xs": "cds-size-xs " + text,
  "xxs": "cds-size-xxs " + text,
} as const

/** Duet's ghost paint: the button wash on hover and while its menu is open, a layered wash over that, accent when pressed. */
const ghost =
  "bg-transparent hover:bg-fill-button-ghost-hover aria-expanded:aria-haspopup:bg-fill-button-ghost-hover hover:aria-expanded:aria-haspopup:layers-1-fill-ghost-hover aria-pressed:bg-accent aria-pressed:text-accent hover:aria-pressed:layers-1-accent-layer"

const variants = {
  /** Duet's primary: near-white with dark ink. */
  "default": "bg-fill-primary text-on-primary font-medium hover:bg-fill-primary-hover aria-expanded:aria-haspopup:bg-fill-primary-hover disabled:bg-fill-disabled",
  "primary": "bg-fill-primary text-on-primary font-medium hover:bg-fill-primary-hover aria-expanded:aria-haspopup:bg-fill-primary-hover disabled:bg-fill-disabled",
  "brand": "bg-fill-brand-icon-only text-on-brand font-medium hover:bg-fill-brand-hover",
  "accent": "bg-fill-accent text-on-accent font-medium hover:bg-fill-accent-hover",
  "destructive": "bg-fill-danger text-on-danger font-medium hover:bg-fill-danger-hover",
  "destructive-outline": "bg-fill-secondary text-danger hover:layers-1-fill-ghost-hover",
  "ghost": ghost + " text-primary",
  "ghost-muted": ghost + " text-secondary hover:text-primary aria-expanded:aria-haspopup:text-primary",
  "ghost-destructive": ghost + " text-secondary hover:text-danger",
  "glass": "bg-fill-secondary text-primary rounded-full shadow-sm hover:layers-1-fill-ghost-hover",
  "link": "text-accent underline-offset-4 hover:underline",
  "media-close": "bg-scrim-control text-on-scrim shadow-sm hover:bg-scrim-control-hover focus-visible:ring-on-scrim",
  "media-navigation": "absolute top-1/2 z-20 -translate-y-1/2 text-on-scrim-muted hover:bg-on-scrim-wash hover:text-on-scrim focus-visible:ring-on-scrim",
  /** Duet's secondary: the 15% fill, washed one layer more on hover and while its menu is open. */
  "outline": "bg-fill-secondary text-primary hover:layers-1-fill-ghost-hover aria-expanded:aria-haspopup:layers-2-fill-ghost-hover",
  "overlay": "bg-scrim-control text-on-scrim-muted hover:bg-scrim-control-hover",
  "secondary": "bg-fill-secondary text-primary hover:layers-1-fill-ghost-hover aria-expanded:aria-haspopup:layers-2-fill-ghost-hover",
  "warning-outline": "bg-tint-yellow text-warning hover:bg-warning",
} as const

/** The cva call: base, sizes and variants. */
export const buttonVariants = cva(buttonBase, { defaultVariants: { size: "default", variant: "default" }, variants: { size: sizes, variant: variants } })

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>

export const buttonClass = (variant?: ButtonVariant, size?: ButtonSize, extra?: string) => cn(buttonVariants({ variant, size }), extra)

type BaseProps = Omit<ComponentProps<typeof Base>, "class">

export function Button(props: BaseProps & { variant?: ButtonVariant; size?: ButtonSize; class?: string }) {
  return <Base data-slot="button" data-cds="Button" {...props} class={buttonClass(props.variant, props.size, props.class)} />
}

/** Duet's icon-only button: square, a ghost by default, named in a tooltip. */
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
  "inline-flex shrink-0 cursor-pointer items-center gap-0.5 font-medium underline-offset-2 [text-align:var(--inline-button-text-align,center)] [white-space:var(--inline-button-white-space,nowrap)] hover:underline focus-visible:shadow-focus focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-disabled",
  {
    defaultVariants: { tone: "default" },
    variants: {
      tone: {
        default: "text-primary",
        muted: "text-secondary hover:text-primary",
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
