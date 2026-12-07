import { cn } from "~/lib/utils"

/**
 * One line of text that drops its middle, not its end, when it runs out of room: the stem ellipsizes and the tail stays,
 * so a file name keeps its extension and a long path keeps its basename. title carries the full text. split="path"
 * makes the tail the basename; otherwise it is the last `tail` characters.
 */
export function MiddleTruncate({
  text,
  tail,
  split,
  className,
}: {
  readonly text: string
  readonly tail?: number
  readonly split?: "path"
  readonly className?: string
}) {
  const at = split === "path" ? text.lastIndexOf("/") + 1 : Math.max(0, text.length - (tail ?? 12))
  return (
    <span className={cn("inline-flex min-w-0 max-w-full whitespace-pre", className)} title={text}>
      <span className="min-w-0 truncate">{text.slice(0, at)}</span>
      <span className="max-w-full shrink-0 truncate">{text.slice(at)}</span>
    </span>
  )
}
