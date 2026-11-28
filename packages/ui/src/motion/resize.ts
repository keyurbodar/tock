/**
 * Live resize: while a pane edge or the window is being dragged, layout follows the pointer 1:1 and nothing animates.
 * html[data-resizing] is the one switch: CSS transitions stop app-wide (motion.css), watchLayout snaps instead of
 * gliding, and anything else that would morph on a size change should check resizing() first. A tween that starts
 * every frame of a drag restarts every frame, which is the jitter; a layout that only reads the new size stays still.
 */
const holders = new Set<string>()
let windowTimer = 0

const sync = () => document.documentElement.toggleAttribute("data-resizing", holders.size > 0)

/** True while any live resize is in progress (a dragged pane edge, the window being resized). */
export const resizing = () => holders.size > 0

/** Mark a live resize for as long as the returned stop() is not called. Pane edges call this on pointerdown. */
export function beginResize(owner = "pane") {
  holders.add(owner)
  sync()
  return () => {
    holders.delete(owner)
    sync()
    window.dispatchEvent(new Event("tds-resize-end"))
  }
}

/** Window resizes are live resizes too: held while resize events keep coming, released a beat after the last. */
export function installLiveResize(quiet = 150) {
  addEventListener(
    "resize",
    () => {
      if (!holders.has("window")) beginResize("window")
      clearTimeout(windowTimer)
      windowTimer = window.setTimeout(() => {
        holders.delete("window")
        sync()
        window.dispatchEvent(new Event("tds-resize-end"))
      }, quiet)
    },
    { passive: true },
  )
}
