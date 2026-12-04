import { Icon } from "~/components/ui/icon"
import { composerReserve } from "~/chat/reserve"

/**
 * Muse-style scroll-to-bottom pill: a floating pill in the human bubble's colour, centred above the composer
 * showing how many messages sit below the viewport ("21 messages ↓") or "Scroll to end ↓". It stays mounted and fades
 * in within the feedback speed and hides at once; hidden, it is inert, and a click hides it (the glide's start).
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
    if (n > 0) return n === 1 ? "1 message" : `${n.toLocaleString()} messages`
    return props.summary || "Scroll to end"
  }
  return (
    <div
      data-shown={props.shown ? "" : undefined}
      inert={!props.shown}
      style={{ "--composer-reserve": composerReserve() }}
      class="chat-scroll-to-bottom pointer-events-none absolute inset-x-0 bottom-[calc(var(--composer-reserve)+--spacing(2))] z-30 flex justify-center py-1.5 opacity-0 transition-opacity duration-(--speed-instant) ease-out-quint data-shown:opacity-100 data-shown:duration-(--speed-feedback)"
    >
      <button
        ref={props.ref}
        type="button"
        data-scroll-to-end="true"
        onPointerDown={(event: PointerEvent) => event.preventDefault()}
        onClick={() => props.onClick()}
        class="pointer-events-auto inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-rounded bg-bubble-human px-3.5 text-sm font-medium text-bubble-human-fg shadow-medium transition-[scale] duration-(--speed-feedback) ease-out-quint hover:bg-bubble-human-hover active:scale-(--scale-press) [:not([data-shown])>&]:pointer-events-none"
      >
        <span class="tabular-nums">{label()}</span>
        <Icon class="size-3.5" name="caret-down" />
      </button>
    </div>
  )
}
