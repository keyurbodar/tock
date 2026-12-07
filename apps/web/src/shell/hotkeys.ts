import { formatShortcut } from "~/components/ui/shortcuts"

/**
 * Every keyboard shortcut in Tock, declared once. Components bind them with useShortcut(appHotkeys[id], …) and the
 * shortcuts sheet renders `sheet` from the same declarations, so the sheet and the bindings cannot drift. Keys are
 * ui-sdk's, which reads them in any case: `Mod` is ⌘ on Apple platforms and Ctrl elsewhere. Browsers keep ⌘N for a new
 * window and ⌘↑↓ for scrolling, so New chat and Previous or next chat take ⌥.
 */
export const appHotkeys = {
  "chats.search": "Mod+K",
  "chats.new": "Alt+N",
  "chats.previous": "Alt+ArrowUp",
  "chats.next": "Alt+ArrowDown",
  "chat.rename": "Enter",
  "chat.unread": "Mod+U",
  "composer.attach": "Mod+O",
  "sidebar.toggle": "Mod+B",
  "rightSidebar.toggle": "Mod+Shift+B",
  "rightSidebar.prevTab": "Mod+Shift+[",
  "rightSidebar.nextTab": "Mod+Shift+]",
  "help.shortcuts": "?",
} as const

export type HotkeyId = keyof typeof appHotkeys

/** The sheet's rows: one per action, several ids when one row names a pair (↑ ↓). A row with keys and no ids is a
 * shortcut a primitive binds itself (the toast region's ⌥T). */
export const sheet: readonly { label: string; ids: readonly HotkeyId[]; keys?: string }[] = [
  { label: "Search chats", ids: ["chats.search"] },
  { label: "New chat", ids: ["chats.new"] },
  { label: "Previous or next chat", ids: ["chats.previous", "chats.next"] },
  { label: "Rename the chat", ids: ["chat.rename"] },
  { label: "Mark as read or unread", ids: ["chat.unread"] },
  { label: "Attach files", ids: ["composer.attach"] },
  { label: "Focus notifications", ids: [], keys: "Alt+T" },
  { label: "Show or hide the sidebar", ids: ["sidebar.toggle"] },
  { label: "Show or hide the workspace", ids: ["rightSidebar.toggle"] },
  { label: "Previous or next workspace tab", ids: ["rightSidebar.prevTab", "rightSidebar.nextTab"] },
  { label: "Keyboard shortcuts", ids: ["help.shortcuts"] },
]

const caps: Record<string, string> = { "␣": "Space" }

/** One chord as key caps for this platform: ⌘ K on Apple platforms, Ctrl K elsewhere. */
function capsOf(keys: string): string[] {
  // formatShortcut wraps its text in a left-to-right isolate; the caps are separate elements, so they need only the text.
  const text = formatShortcut(keys).replace(/[\u2066\u2069]/g, "")
  // Apple writes a chord as glyphs run together (⌘K); elsewhere it is names joined by + (Ctrl+K).
  return (text.match(/[^\x00-\x7F]|[^+\x80-\uFFFF]+/g) ?? [text]).map((key) => caps[key] ?? key)
}

/** Key caps for a row: the shared modifiers once, then each chord's own key (⌥ ↑ ↓). */
export function keysFor(chords: readonly string[]): string[] {
  const parts = chords.map(capsOf)
  return [...parts[0]!, ...parts.slice(1).map((part) => part[part.length - 1]!)]
}
