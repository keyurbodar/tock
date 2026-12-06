import { cn } from "~/lib/utils"
import type { DuetName, FillName, IconName } from "./icons.gen"

export type { DuetName, FillName, IconName }
/** line: chrome, a 1.75 Lucide stroke. duet: a channel glyph drawn as Duet draws its pictograms, the line in the
 * channel's ink over the shape washed at 30%. fill: the shape filled. */
export type IconVariant = "line" | "duet" | "fill"
/** Sized the way t3code sizes its icons: a size-* class on the icon, or its container's [&_svg] rule (Button, MenuItem).
 * The 16px width/height attributes are only the unstyled fallback, as lucide's are; any class overrides them. */
export type IconProps = { class?: string; label?: string; selected?: boolean } & (
  | { name: IconName; variant?: "line" }
  | { name: DuetName; variant: "duet" }
  | { name: FillName; variant: "fill" }
)

/**
 * One <use> per finish, against the symbol sprite index.html carries (scripts/sprite.ts). t3code imports a component per
 * lucide icon; a sprite is the same one-element shape without the per-icon module, and it keeps the duet's two parts
 * separate so the region can flood in on select.
 */
export function Icon(props: IconProps) {
  const variant = () => props.variant ?? "line"
  return (
    <svg
      width="16"
      height="16"
      class={cn("pointer-events-none block shrink-0 overflow-visible", variant() === "duet" && "[--icon-fill-opacity:0.3] [--icon-fill:currentColor]", props.class)}
      aria-hidden={props.label ? undefined : "true"}
      aria-label={props.label}
      role={props.label ? "img" : undefined}
      data-selected={props.selected ? "" : undefined}
    >
      <use href={`#i-${props.name}${variant() === "fill" ? ":fill" : ""}`} />
    </svg>
  )
}
