import { Show } from "solid-js"
import { Icon } from "~/components/ui/icon"

/**
 * Muse-style scroll-to-bottom pill: accent-tinted floating pill centred above the composer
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
        class="chat-scroll-to-bottom pointer-events-none absolute inset-x-0 z-30 flex justify-center py-1.5 transition-[opacity,transform] duration-(--speed-highlightFadeOut) ease-out-quad starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none"
        style={{ bottom: "calc(var(--composer-reserve, 112px) + var(--followup-reserve, 0px) + 8px)" }}
      >
        <button
          ref={props.ref}
          type="button"
          data-scroll-to-end="true"
          onPointerDown={(event: PointerEvent) => event.preventDefault()}
          onClick={() => props.onClick()}
          class="pointer-events-auto inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-rounded border border-bgBorder bg-controlSecondary px-3.5 text-small font-medium text-controlSecondaryLabel shadow-medium transition-colors duration-(--speed-highlightFadeOut) hover:bg-controlSecondaryHover hover:duration-(--speed-highlightFadeIn)"
        >
          <span>{label()}</span>
          <Icon class="size-3.5" name="caret-down" />
        </button>
      </div>
    </Show>
  )
}
