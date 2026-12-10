import type { ComponentProps, ReactNode } from "react"
import { Button as BaseButton } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "~/lib/utils"
import { Tooltip, TooltipContent, TooltipTrigger, type TooltipContentProps } from "./tooltip"

const buttonBase =
  "group/btn relative isolate inline-flex max-w-full shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md border-0 font-sans text-body font-control outline-none transition-[box-shadow,background-color,color,scale] duration-fast ease-out [&:active:not([aria-haspopup])]:scale-[0.97] focus-visible:ring-1 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:text-button-disabled aria-disabled:cursor-default aria-disabled:text-button-disabled pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-icon"

const textSize =
  "min-h-control px-[min(var(--cds-pad-md),var(--cds-button-pad-max,var(--cds-pad-md)))] py-[calc((var(--cds-h-control)-1lh)/2)]"
const iconSize = "h-control w-control aspect-square px-0"

const ghostBase =
  "bg-transparent hover:bg-fill-button-ghost-hover active:bg-fill-ghost-hover aria-expanded:bg-fill-button-ghost-hover aria-pressed:bg-accent aria-pressed:text-accent"

export const buttonVariants = cva(buttonBase, {
  variants: {
    variant: {
      primary:
        "bg-fill-primary text-on-primary font-medium not-disabled:shadow-[inset_0_1px_rgb(255_255_255/16%)] hover:bg-fill-primary-hover aria-expanded:bg-fill-primary-hover disabled:bg-fill-disabled",
      secondary:
        "bg-fill-secondary text-primary hover:bg-fill-secondary-hover aria-expanded:bg-fill-secondary-hover disabled:bg-fill-disabled",
      ghost: cn(ghostBase, "text-primary"),
      "ghost-muted": cn(
        ghostBase,
        "text-secondary hover:text-primary aria-expanded:text-primary",
      ),
      danger:
        "bg-fill-danger text-on-danger font-medium not-disabled:shadow-[inset_0_1px_rgb(255_255_255/16%)] hover:bg-fill-danger-hover disabled:bg-fill-disabled",
      "media-close":
        "bg-scrim-control text-on-scrim shadow-sm hover:bg-scrim-control-hover focus-visible:ring-on-scrim",
      overlay:
        "bg-scrim-control text-on-scrim-muted hover:bg-scrim-control-hover",
    },
    size: {
      xs: cn("cds-size-xs", textSize),
      sm: cn("cds-size-sm", textSize),
      md: cn("cds-size-base", textSize),
      lg: cn("cds-size-lg", textSize),
      "icon-xs": cn("cds-size-xs", iconSize),
      "icon-sm": cn("cds-size-sm", iconSize),
    },
  },
  defaultVariants: {
    variant: "primary",
    size: "md",
  },
})

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>

export function buttonClass(variant?: ButtonVariant, size?: ButtonSize, className?: string): string {
  return cn(buttonVariants({ variant, size }), className)
}

type BaseButtonProps = Omit<ComponentProps<typeof BaseButton>, "className">

export interface ButtonProps extends BaseButtonProps {
  variant?: ButtonVariant
  size?: ButtonSize
  className?: string
}

export function Button({ variant = "primary", size = "md", className, ...props }: ButtonProps) {
  return (
    <BaseButton
      data-slot="button"
      data-cds="Button"
      className={buttonClass(variant, size, className)}
      {...props}
    />
  )
}

export interface IconButtonProps extends Omit<ButtonProps, "size"> {
  label: string
  size?: "icon-xs" | "icon-sm"
  tooltip?: boolean | ReactNode
  side?: TooltipContentProps["side"]
}

export function IconButton({
  label,
  variant = "ghost",
  size = "icon-sm",
  tooltip = true,
  side = "top",
  className,
  children,
  ...props
}: IconButtonProps) {
  const button = (
    <Button
      variant={variant}
      size={size}
      aria-label={label}
      className={className}
      {...props}
    >
      {children}
    </Button>
  )

  if (tooltip === false) return button

  const tipContent = tooltip === true ? label : tooltip
  return (
    <Tooltip>
      <TooltipTrigger closeOnClick={false} render={button} />
      <TooltipContent side={side}>{tipContent}</TooltipContent>
    </Tooltip>
  )
}
