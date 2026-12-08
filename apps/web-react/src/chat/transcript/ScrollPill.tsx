import { ArrowDown } from "lucide-react"
import { cn } from "~/lib/utils"

export interface ScrollPillProps {
  readonly visible: boolean
  readonly onClick: () => void
  readonly label?: string
  readonly className?: string
}

export function ScrollPill({
  visible,
  onClick,
  label = "Jump to bottom",
  className,
}: ScrollPillProps) {
  if (!visible) return null

  return (
    <button
      type="button"
      onPointerDown={(event) => event.preventDefault()}
      onClick={onClick}
      aria-label={label}
      className={cn(
        "glass-pill animate-pill-in inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5",
        "text-footnote font-medium text-primary transition-colors duration-snap ease-out",
        "hover:bg-fill-control-hover active:scale-[0.97]",
        className,
      )}
    >
      <ArrowDown className="size-3.5 text-secondary" />
      <span>{label}</span>
    </button>
  )
}
