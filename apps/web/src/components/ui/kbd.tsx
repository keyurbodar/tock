import type { JSX } from "@solidjs/web"
import { cn } from "~/lib/utils"

/** t3code:apps/web/src/components/ui/kbd.tsx (Kbd), class strings verbatim with Tock's colour names. */
export function Kbd(props: { variant?: "default" | "outline"; class?: string; children: JSX.Element }) {
  return (
    <kbd
      data-slot="kbd"
      class={cn(
        "pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-1 rounded-4 px-1 font-medium font-sans text-labelMuted text-mini [&_svg:not([class*='size-'])]:size-3",
        (props.variant ?? "default") === "outline" ? "border border-b-2 border-labelBase/15 px-1.5" : "bg-labelBase/[0.07]",
        props.class,
      )}
    >
      {props.children}
    </kbd>
  )
}
