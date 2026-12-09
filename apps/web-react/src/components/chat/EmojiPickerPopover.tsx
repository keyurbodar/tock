import { useEffect, useRef } from "react"
import "emoji-picker-element"

export interface EmojiPickerGridProps {
  readonly selected?: string
  readonly onSelect: (emoji: string) => void
}

function readEmojiUnicode(event: Event): string | undefined {
  if (!("detail" in event)) return undefined
  const detail: unknown = event.detail
  if (typeof detail !== "object" || detail === null || !("unicode" in detail)) {
    return undefined
  }
  return typeof detail.unicode === "string" && detail.unicode.length > 0
    ? detail.unicode
    : undefined
}

/**
 * Lazy-loaded native Web Component emoji picker (`emoji-picker-element`),
 * styled with Kiko + Duet semantic CSS tokens.
 */
export function EmojiPickerGrid({ onSelect }: EmojiPickerGridProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const picker = document.createElement("emoji-picker")
    const syncTheme = () => {
      picker.className = `tk-emoji-picker ${
        document.documentElement.classList.contains("dark") ? "dark" : "light"
      }`
    }
    syncTheme()

    const themeObserver = new MutationObserver(syncTheme)
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    })

    const handlePick = (event: Event) => {
      const unicode = readEmojiUnicode(event)
      if (unicode) onSelectRef.current(unicode)
    }

    picker.addEventListener("emoji-click", handlePick)
    host.replaceChildren(picker)

    return () => {
      themeObserver.disconnect()
      picker.removeEventListener("emoji-click", handlePick)
      picker.remove()
    }
  }, [])

  return (
    <div
      ref={hostRef}
      className="w-[min(324px,calc(100vw-24px))] overflow-hidden rounded-lg"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== "Escape") e.stopPropagation()
      }}
    />
  )
}
