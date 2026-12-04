import { Show } from "solid-js"
import { Icon } from "~/components/ui/icon"

/**
 * Muse-style scroll-to-bottom pill: a floating pill in the human bubble's colour, centred above the composer
 * showing how many messages sit below the viewport ("21 messages ↓") or "Scroll to end ↓".
 */
export function ScrollPill(props: {
  shown: boolean
  count?: number
  summary?: string | null
  onClick: () => void
  ref?: (el: HTMLButtonElement) => void
}) {
  const label = () => {
    const n = props.count ?? 0
    if (n > 0) return n === 1 ? "1 message" : `${n} messages`
    return props.summary || "Scroll to end"
  }
  return (
    <Show when={props.shown}>
      <div
        data-motion=""
        class="chat-scroll-to-bottom pointer-events-none absolute inset-x-0 z-30 flex justify-center py-1.5 transition-[opacity,transform] duration-(--speed-feedback) ease-out-quad starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none"
        style={{ bottom: "calc(var(--composer-reserve, 112px) + 8px)" }}
      >
        <button
          ref={props.ref}
          type="button"
          data-scroll-to-end="true"
          onPointerDown={(event: PointerEvent) => event.preventDefault()}
          onClick={() => props.onClick()}
          class="pointer-events-auto inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-rounded bg-bubble-human px-3.5 text-sm font-medium text-bubble-human-fg shadow-medium transition-[filter] duration-(--speed-feedback) hover:brightness-110 hover:duration-(--speed-instant)"
        >
          <span>{label()}</span>
          <Icon class="size-3.5" name="caret-down" />
        </button>
      </div>
    </Show>
  )
}
