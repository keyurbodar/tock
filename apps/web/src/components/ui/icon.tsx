import { cn } from "~/lib/utils"
import { motion, type DuetName, type FillName, type IconName } from "./icons.gen"

export type { DuetName, FillName, IconName }
/** line: chrome, regular weight. duet: the light line over its tinted region (channels, featured). fill: solid. */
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
 * separate so the region can flood in on select. data-glyph names the hover gesture the icon set picks for that glyph;
 * index.css plays it from the row's :hover, so no pointer listeners are installed. (data-motion belongs to Tock's other
 * motion layer, so the glyphs use their own marker.)
 */
export function Icon(props: IconProps) {
  const variant = () => props.variant ?? "line"
  return (
    <svg
      width="16"
      height="16"
      class={cn("pointer-events-none block shrink-0 overflow-visible fill-current", props.class)}
      aria-hidden={props.label ? undefined : "true"}
      aria-label={props.label}
      role={props.label ? "img" : undefined}
      data-glyph={variant() === "duet" ? (motion[props.name] ?? "pop") : undefined}
      data-selected={props.selected ? "" : undefined}
    >
      {variant() === "duet" ? <use data-icon-region href={`#i-${props.name}:region`} /> : null}
      <use href={`#i-${props.name}${variant() === "duet" ? "" : variant() === "fill" ? ":fill" : ""}`} />
    </svg>
  )
}
