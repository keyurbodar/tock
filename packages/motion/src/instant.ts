/**
 * Keyboard-initiated actions never animate (Emil: "Never animate keyboard-initiated actions"; Raycast has no open or
 * close animation). A shortcut key (anything with ⌘/Ctrl/Alt, Escape, or any key pressed outside a text field) holds
 * html[data-instant] for one beat: every CSS transition is off (motion.css) and animate() snaps, so whatever that key
 * opens, closes or moves appears in its final state. Typing into the composer is not a shortcut and keeps its motion.
 */
const HOLD = 180
let until = 0
let timer = 0

/** True right after a shortcut key, while what it triggered is still rendering. */
export const keyboardInitiated = () => performance.now() < until

/** True right after a direct input (a press or a shortcut): whatever it caused should appear in its final state. */
export const inputInitiated = () => performance.now() < until

export function installKeyboardInstant(root: HTMLElement = document.documentElement) {
  window.addEventListener(
    "pointerdown",
    () => {
      until = performance.now() + HOLD
    },
    true,
  )
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) return
      const editing = (e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable='true'], .ProseMirror")
      const shortcut = e.metaKey || e.ctrlKey || e.altKey || e.key === "Escape"
      if (editing && !shortcut) return
      if (e.key === "Shift" || e.key === "Meta" || e.key === "Control" || e.key === "Alt") return
      until = performance.now() + HOLD
      root.setAttribute("data-instant", "")
      clearTimeout(timer)
      timer = window.setTimeout(() => root.removeAttribute("data-instant"), HOLD)
    },
    true,
  )
}
