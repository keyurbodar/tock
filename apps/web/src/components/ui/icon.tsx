import { cn } from "~/lib/utils"
import { sprite, type DuetName, type FillName, type IconName } from "./icons.gen"

export type { DuetName, FillName, IconName }
/** line: chrome, regular weight. duet: light line over a currentColor region (channels, featured). fill: solid. */
export type IconVariant = "line" | "duet" | "fill"
/** Sized the way t3code sizes its icons: a size-* class on the icon, or its container's [&_svg] rule (Button, MenuItem).
 * The 16px width/height attributes are only the unstyled fallback, as lucide's are; any class overrides them. */
export type IconProps = { class?: string; label?: string } & (
  | { name: IconName; variant?: "line" }
  | { name: DuetName; variant: "duet" }
  | { name: FillName; variant: "fill" }
)

let injected = false
export function injectIconSprite() {
  if (injected || typeof document === "undefined") return
  injected = true
  document.body.insertAdjacentHTML("afterbegin", sprite)
}

const suffix = { line: "", duet: ":duotone", fill: ":fill" } as const satisfies Record<IconVariant, string>

export function Icon(props: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      class={cn("pointer-events-none block shrink-0 overflow-visible fill-current", props.class)}
      aria-hidden={props.label ? undefined : "true"}
      aria-label={props.label}
      role={props.label ? "img" : undefined}
    >
      <use href={`#i-${props.name}${suffix[props.variant ?? "line"]}`} />
    </svg>
  )
}
