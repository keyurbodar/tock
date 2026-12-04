import { omit, Show, type ComponentProps } from "solid-js"
import { Button as Base } from "@ui-sdk/solid/button"
import { Tooltip, TooltipPopup, TooltipTrigger } from "./tooltip"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "~/lib/utils"

/**
 * Buttons, t3code's (t3code:apps/web/src/components/ui/button.tsx @f0a25747): its base, sizes and variants verbatim, on
 * ui-sdk Button, which owns pending, disabled and keyboard behaviour.
 */
const buttonBase = "[--control-icon-color:currentColor] [&_svg]:-mx-0.5 relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-8)] border font-medium text-regular outline-none transition-[box-shadow,scale] [&:not([aria-haspopup]):not(:disabled):not([aria-disabled=true])]:will-change-[scale] [&:active:not([aria-haspopup])]:scale-[0.97] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-8)-1px)] pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focusColor focus-visible:ring-offset-1 focus-visible:ring-offset-bgBase disabled:pointer-events-none disabled:opacity-64 aria-disabled:cursor-not-allowed aria-disabled:opacity-64 sm:text-small [&_svg:not([class*='text-'])]:text-[var(--control-icon-color)] [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0"

const sizes = {
  "compact": "h-7 gap-1.5 rounded-6 px-[calc(--spacing(2)-1px)] text-mini before:rounded-[calc(var(--radius-6)-1px)] [&_svg:not([class*='size-'])]:size-3.5",
  "default": "h-9 px-[calc(--spacing(3)-1px)] sm:h-8",
  "icon": "size-9 sm:size-8",
  "icon-lg": "size-10 sm:size-9",
  "icon-micro": "size-5 rounded-4 p-0 before:rounded-[calc(var(--radius-4)-1px)] [&_svg:not([class*='size-'])]:size-3",
  "icon-tiny": "size-4 p-0 [&_svg:not([class*='size-'])]:size-3",
  "icon-sm": "size-8 sm:size-7",
  "icon-sm-pill": "size-8 rounded-rounded before:rounded-rounded sm:size-7",
  "icon-xl": "size-11 sm:size-10 [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-4.5",
  "icon-xs": "size-7 sm:size-6 not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-4 sm:not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-3.5",
  "lg": "h-10 px-[calc(--spacing(3.5)-1px)] sm:h-9",
  "micro": "h-5 gap-1.5 rounded-4 px-[calc(--spacing(1.5)-1px)] text-micro before:rounded-[calc(var(--radius-4)-1px)] sm:text-micro [&_svg:not([class*='size-'])]:size-3 sm:[&_svg:not([class*='size-'])]:size-3",
  "multiline": "min-h-9 px-[calc(--spacing(3)-1px)] py-[calc(--spacing(1.5)-1px)] whitespace-normal sm:min-h-8",
  "sm": "h-8 gap-1.5 px-[calc(--spacing(2.5)-1px)] sm:h-7",
  "sm-touch": "h-11 gap-1.5 px-[calc(--spacing(2.5)-1px)] sm:h-7",
  "sm-pill": "h-8 gap-1.5 rounded-rounded px-2.5 sm:h-7",
  "sm-multiline": "min-h-8 gap-1.5 px-[calc(--spacing(2.5)-1px)] py-[calc(--spacing(1)-1px)] whitespace-normal sm:min-h-7",
  "xl": "h-11 px-[calc(--spacing(4)-1px)] text-large sm:h-10 sm:text-regular [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-4.5",
  "xs": "h-7 gap-1.5 px-[calc(--spacing(2)-1px)] text-small sm:h-6 sm:text-mini [&_svg:not([class*='size-'])]:size-4 sm:[&_svg:not([class*='size-'])]:size-3.5",
} as const

const variants = {
  "default": "not-disabled:inset-shadow-[0_1px_--theme(--color-white/16%)] border-controlPrimary bg-controlPrimary text-controlPrimaryLabel shadow-controlPrimary/24 shadow-border [:active,[data-pressed]]:inset-shadow-[0_1px_--theme(--color-black/8%)] [:disabled,:active,[data-pressed]]:shadow-none [:hover,[data-pressed]]:bg-controlPrimary/90",
  "destructive": "not-disabled:inset-shadow-[0_1px_--theme(--color-white/16%)] border-redBase bg-redBg text-white shadow-redBase/24 shadow-border [:active,[data-pressed]]:inset-shadow-[0_1px_--theme(--color-black/8%)] [:disabled,:active,[data-pressed]]:shadow-none [:hover,[data-pressed]]:bg-redBg/90",
  "destructive-outline": "border-bgBorderSolid bg-conversationCardBg not-dark:bg-clip-padding text-redText shadow-border/5 not-disabled:not-active:not-data-pressed:before:shadow-[0_1px_--theme(--color-black/4%)] dark:bg-bgBorderSolid/32 dark:not-disabled:before:shadow-[0_-1px_--theme(--color-white/2%)] dark:not-disabled:not-active:not-data-pressed:before:shadow-[0_-1px_--theme(--color-white/6%)] [:disabled,:active,[data-pressed]]:shadow-none [:hover,[data-pressed]]:border-redBase/32 [:hover,[data-pressed]]:bg-redBg/4",
  "ghost": "[--control-icon-color:var(--color-labelMuted)] border-transparent text-labelBase data-pressed:bg-bgFocus [:hover,[data-pressed]]:bg-bgFocus [:hover,[data-pressed]]:[--control-icon-color:currentColor]",
  "ghost-muted": "[--control-icon-color:currentColor] border-transparent text-labelMuted data-pressed:bg-bgFocus [:hover,[data-pressed]]:bg-bgFocus [:hover,[data-pressed]]:text-labelBase",
  "ghost-destructive": "[--control-icon-color:currentColor] border-transparent text-labelMuted data-pressed:bg-bgFocus [:hover,[data-pressed]]:bg-bgFocus [:hover,[data-pressed]]:text-redText",
  "glass": "bg-controlSecondary [--control-icon-color:var(--color-labelMuted)] rounded-rounded border-bgBorder/60 text-labelBase shadow-low before:rounded-rounded [:hover,[data-pressed]]:border-bgBorder [:hover,[data-pressed]]:[--control-icon-color:currentColor]",
  "link": "border-transparent underline-offset-4 [:hover,[data-pressed]]:underline",
  "media-close": "[--control-icon-color:currentColor] border-transparent bg-black/65 text-white shadow-low ring-1 ring-white/20 [:hover,[data-pressed]]:bg-black/80 focus-visible:ring-white",
  "media-navigation": "[--control-icon-color:currentColor] absolute top-1/2 z-20 -translate-y-1/2 border-transparent text-white/90 [:hover,[data-pressed]]:bg-white/10 [:hover,[data-pressed]]:text-white focus-visible:ring-white focus-visible:ring-offset-transparent",
  "outline": "[--control-icon-color:var(--color-labelMuted)] border-bgBorderSolid bg-conversationCardBg not-dark:bg-clip-padding text-labelBase shadow-border/5 not-disabled:not-active:not-data-pressed:before:shadow-[0_1px_--theme(--color-black/4%)] dark:bg-bgBorderSolid/32 dark:not-disabled:before:shadow-[0_-1px_--theme(--color-white/2%)] dark:not-disabled:not-active:not-data-pressed:before:shadow-[0_-1px_--theme(--color-white/6%)] [:disabled,:active,[data-pressed]]:shadow-none [:hover,[data-pressed]]:bg-bgFocus/50 dark:[:hover,[data-pressed]]:bg-bgBorderSolid/64 [:hover,[data-pressed]]:[--control-icon-color:currentColor]",
  "overlay": "border-transparent bg-black/70 text-white/65 [:hover,[data-pressed]]:bg-black/90",
  "secondary": "border-transparent bg-controlSecondary text-controlSecondaryLabel [:active,[data-pressed]]:bg-controlSecondary/80 [:hover,[data-pressed]]:bg-controlSecondary/90",
  "warning-outline": "border-yellowBase/32 bg-yellowTint text-yellowText shadow-border/5 [:disabled,:active,[data-pressed]]:shadow-none [:hover,[data-pressed]]:border-yellowBase/40 [:hover,[data-pressed]]:bg-yellowBase/16 dark:[:hover,[data-pressed]]:bg-yellowBase/24",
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
  "inline-flex shrink-0 cursor-pointer items-center gap-0.5 font-medium underline-offset-2 [text-align:var(--inline-button-text-align,center)] [white-space:var(--inline-button-white-space,nowrap)] hover:underline focus-visible:outline-2 focus-visible:outline-focusColor disabled:pointer-events-none disabled:opacity-64",
  {
    defaultVariants: { tone: "default" },
    variants: {
      tone: {
        default: "text-labelBase",
        muted: "text-labelMuted hover:text-labelBase",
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
