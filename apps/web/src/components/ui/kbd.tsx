import type { JSX } from "@solidjs/web"
import { cn } from "~/lib/utils"

/** t3code:apps/web/src/components/ui/kbd.tsx (Kbd), class strings verbatim with Tock's colour names. */
export function Kbd(props: { variant?: "default" | "outline"; class?: string; children: JSX.Element }) {
  return (
    <kbd
      data-slot="kbd"
      class={cn(
        "pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-1 rounded-sm px-1 font-medium font-sans text-secondary text-caption [&_svg:not([class*='size-'])]:size-3",
        (props.variant ?? "default") === "outline" ? "bg-fill-secondary px-1.5" : "bg-fill-ghost-hover",
        props.class,
      )}
    >
      {props.children}
    </kbd>
  )
}
