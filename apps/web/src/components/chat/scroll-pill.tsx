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
        class="chat-scroll-to-bottom pointer-events-none absolute inset-x-0 z-30 flex justify-center py-1.5 transition-[opacity,transform] duration-150 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none"
        style={{ bottom: "calc(var(--composer-reserve, 112px) + var(--followup-reserve, 0px) + 8px)" }}
      >
        <button
          ref={props.ref}
          type="button"
          data-scroll-to-end="true"
          onPointerDown={(event: PointerEvent) => event.preventDefault()}
          onClick={() => props.onClick()}
          class="pointer-events-auto inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--tk-bubble-me)] px-3.5 text-[13px] font-medium text-[var(--tk-bubble-me-tx)] shadow-[0_8px_22px_rgb(0_0_0/0.42),0_0_0_0.5px_rgb(255_255_255/0.1)] transition-[transform,background-color] duration-150 hover:bg-[var(--tk-accent-hover)] active:scale-97"
        >
          <span>{label()}</span>
          <Icon class="size-3.5" name="caret-down" />
        </button>
      </div>
    </Show>
  )
}
