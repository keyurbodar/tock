import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import type { ComponentProps } from "react"

export type HugeIconData = IconSvgElement

export interface AppIconProps
  extends Omit<ComponentProps<typeof HugeiconsIcon>, "icon" | "strokeWidth"> {
  readonly icon: IconSvgElement
  readonly strokeWidth?: number
}

/** Standard Hugeicons wrapper matching Tock's stroke weight and sizing. */
export function AppIcon({ icon, strokeWidth = 1.75, size = 16, ...rest }: AppIconProps) {
  return <HugeiconsIcon icon={icon} strokeWidth={strokeWidth} size={size} aria-hidden="true" {...rest} />
}
