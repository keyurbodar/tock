import { onSettled } from "solid-js"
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
    // The picker follows the page's theme while it is open, not only the theme it opened in.
    const theme = () => (picker.className = `tk-emoji-picker ${document.documentElement.classList.contains("dark") ? "dark" : "light"}`)
    theme()
    const themeObserver = new MutationObserver(theme)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    const onPick = (event: Event) => {
      const unicode = (event as EmojiClickEvent).detail?.unicode
      if (unicode) props.onSelect(unicode)
    }
    picker.addEventListener("emoji-click", onPick)
    host.replaceChildren(picker)
    return () => {
      themeObserver.disconnect()
      picker.removeEventListener("emoji-click", onPick)
      picker.remove()
    }
  })

  return (
    <div
      ref={(el) => {
        host = el
      }}
      class="w-[min(324px,calc(100vw-24px))] overflow-hidden rounded-lg"
      onPointerDown={(e) => e.stopPropagation()}
      // The picker's search is an input in a shadow root: its keys stay its own (page shortcuts, 1-9 picks), and Escape still closes the popover.
      onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
    />
  )
}
