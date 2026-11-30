import { createSignal, createUniqueId, Show } from "solid-js"
import { Pressable } from "./button"

/** t3code:apps/web/src/components/settings/ExpandableText.tsx; its InlineButton is t3code's muted inline button. */
export function ExpandableText(props: { text: string; collapsedText?: string; class?: string; collapsedClass?: string; expandLabel?: string }) {
  const textId = createUniqueId()
  const [expanded, setExpanded] = createSignal(false)
  const collapsedText = () => props.collapsedText ?? props.text
  const canExpand = () => collapsedText() !== props.text || props.text.length > 180 || props.text.includes("\n")
  return (
    <div class={"min-w-0" + (props.class ? " " + props.class : "")}>
      <div id={textId} class={"whitespace-pre-wrap break-words" + (!expanded() && canExpand() ? " " + (props.collapsedClass ?? "line-clamp-3") : "")}>
        {expanded() ? props.text : collapsedText()}
      </div>
      <Show when={canExpand()}>
        <Pressable
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls={textId}
          data-slot="inline-button"
          class="mt-1 inline-flex shrink-0 cursor-pointer items-center gap-0.5 font-medium underline-offset-2 [text-align:var(--inline-button-text-align,center)] [white-space:var(--inline-button-white-space,nowrap)] hover:underline focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-64 text-muted-foreground hover:text-foreground"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded() ? "Show less" : (props.expandLabel ?? "Show full error")}
        </Pressable>
      </Show>
    </div>
  )
}
