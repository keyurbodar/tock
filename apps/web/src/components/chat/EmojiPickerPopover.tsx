import { onCleanup, onSettled } from "solid-js"
import "emoji-picker-element"

interface EmojiClickEvent extends Event {
  detail?: { unicode?: string }
}

/**
 * Lazy-loaded native Web Component emoji picker (`emoji-picker-element@1.30.0`),
 * styled cleanly with Tock + Muse blue semantic CSS tokens.
 */
export function EmojiPickerGrid(props: { selected?: string; onSelect: (emoji: string) => void }) {
  let host: HTMLDivElement | undefined

  onSettled(() => {
    if (!host) return
    const picker = document.createElement("emoji-picker")
    const isDark = document.documentElement.classList.contains("dark")
    picker.className = `tk-emoji-picker ${isDark ? "dark" : "light"}`
    const onPick = (event: Event) => {
      const unicode = (event as EmojiClickEvent).detail?.unicode
      if (unicode) props.onSelect(unicode)
    }
    picker.addEventListener("emoji-click", onPick)
    host.replaceChildren(picker)
    onCleanup(() => {
      picker.removeEventListener("emoji-click", onPick)
      picker.remove()
    })
  })

  return (
    <div
      ref={(el) => {
        host = el
      }}
      class="w-[min(324px,calc(100vw-24px))] overflow-hidden rounded-2xl bg-[rgb(var(--bg-elevated))] shadow-[0_14px_36px_rgb(0_0_0/0.48)]"
      onPointerDown={(e) => e.stopPropagation()}
    />
  )
}
