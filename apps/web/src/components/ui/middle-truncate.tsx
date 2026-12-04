import { cn } from "~/lib/utils"

/**
 * One line of text that drops its middle, not its end, when it runs out of room: the stem ellipsizes and the tail stays,
 * so a file name keeps its extension and a long path keeps its basename. title carries the full text. split="path"
 * makes the tail the basename; otherwise it is the last `tail` characters.
 */
export function MiddleTruncate(props: { text: string; tail?: number; split?: "path"; class?: string }) {
  const at = () => {
    if (props.split === "path") return props.text.lastIndexOf("/") + 1
    return Math.max(0, props.text.length - (props.tail ?? 12))
  }
  return (
    <span class={cn("inline-flex min-w-0 max-w-full whitespace-pre", props.class)} title={props.text}>
      <span class="min-w-0 truncate">{props.text.slice(0, at())}</span>
      <span class="max-w-full shrink-0 truncate">{props.text.slice(at())}</span>
    </span>
  )
}
