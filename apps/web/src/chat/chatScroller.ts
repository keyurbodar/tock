import { createSignal } from "solid-js"
import { behavior } from "~/lib/behavior"
import { prefersReducedMotion, speed } from "~/lib/motion"

/** Per-channel remembered scroll position across switches (in-memory, bounded). */
const savedPositions = new Map<string, { readonly atEnd: boolean; readonly scrollTop: number }>()
const MAX_SAVED = 64

function remember(id: string, atEnd: boolean, scrollTop: number) {
  savedPositions.delete(id)
  savedPositions.set(id, { atEnd, scrollTop })
  if (savedPositions.size > MAX_SAVED) {
    const oldest = savedPositions.keys().next().value
    if (oldest !== undefined) savedPositions.delete(oldest)
  }
}

const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"])

export interface ChatScroller {
  readonly following: () => boolean
  readonly scrolledUp: () => boolean
  /** True from a scroll-to-end click until the glide lands or is cancelled, so the pill leaves on the click. */
  readonly gliding: () => boolean
  readonly distFromBottom: () => number
  readonly attach: (el: HTMLElement) => () => void
  readonly onScroll: () => void
  readonly onContentResize: () => void
  readonly pinToEnd: () => void
  readonly fastScrollToBottom: (onDone?: () => void) => void
  readonly releaseFollow: () => void
  readonly restore: () => void
  readonly save: () => void
  /**
   * t3code's anchorVisibleContent for a disclosure (MessagesTimeline.tsx preserveDisclosurePosition): the toggled row keeps
   * its place on screen while the content below it opens or closes. When content below shrinks at the end, the browser
   * would clamp scrollTop and drop the row; end space (LegendList's anchoredEndSpace) holds the scroll range instead.
   */
  readonly anchor: (row: HTMLElement) => void
  /** Extra space below the last row that keeps an anchored row in place; it drains as the reader scrolls. */
  readonly endSpace: () => number
  /** Reveal expanded content that landed under the composer, as t3code's revealExpandedDisclosure does. */
  readonly reveal: (delta: number) => void
}

/**
 * Single-writer scroll controller for bubble chat transcripts.
 *
 * Replaces 4 competing scroll adapters (useTimelineFollow, useTimelinePositionRestore,
 * maintainScrollAtEnd, anchoredEndSpace) with one deterministic state machine:
 * - Following pins synchronously on ResizeObserver ticks (zero restarting smooth-scroll jitter).
 * - Only a person releases follow: an upward wheel, a touch, a navigation key or a scrollbar drag. A scroll nobody asked
 *   for (virtua correcting its estimates, a row swapping for its settled fold as a run finishes) re-pins while following,
 *   in the same frame, instead of reading as the reader leaving the end.
 * - fastScrollToBottom jumps near the end when far up (zero blank virtua frames), then glides the rest within the
 *   feedback speed. A pointer, wheel, touch or key on the transcript cancels the glide.
 * - scrolledUp is computed directly from distFromBottom() > 48 so ScrollPill can never hang at the bottom.
 */
export function createChatScroller(sessionId: () => string): ChatScroller {
  const [following, setFollowing] = createSignal(true)
  const [scrolledUp, setScrolledUp] = createSignal(false)
  const [gliding, setGliding] = createSignal(false)
  let el: HTMLElement | null = null
  const [endSpace, setEndSpace] = createSignal(0)
  let space = 0
  // Written straight onto the scroller (the column's padding reads it), so the scroll range changes in the same task,
  // before the browser can clamp scrollTop on the next layout.
  const setSpace = (value: number) => {
    space = Math.max(0, Math.round(value))
    el?.style.setProperty("--end-space", space + "px")
    setEndSpace(space)
  }
  let trimTimer = 0
  /** Keep only the end space the reader's position still needs. */
  const trimSpace = () => {
    if (!el || !space) return
    const contentMax = el.scrollHeight - space - el.clientHeight
    setSpace(el.scrollTop - contentMax)
  }
  /** The row a disclosure toggle holds still, with its viewport top, until the reader moves the chat or it settles. */
  let held: { row: HTMLElement; top: number; until: number } | null = null
  /** When a person last moved the chat (wheel, touch, key, pointer). Only their scrolls may re-arm following. */
  let lastIntent = -Infinity
  let lastTop = 0
  const intentRecent = () => performance.now() - lastIntent < 800
  let glideFrame = 0
  let dragging = false
  /** The follow state the handlers read: a Solid 2 signal read right after its write still returns the old value until the batch flushes. */
  let follow = true
  const setFollow = (value: boolean) => {
    follow = value
    setFollowing(value)
  }

  const maxTop = () => (el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0)
  const distFromBottom = () => (el ? Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight) : 0)

  const cancelGlide = () => {
    if (glideFrame) {
      cancelAnimationFrame(glideFrame)
      glideFrame = 0
    }
    setGliding(false)
  }

  // A scroll the reader made can re-arm following at the end; one layout caused (a row collapsing, the browser clamping
  // scrollTop) must not, or the end-pin yanks the chat away from what the reader just toggled (t3code's
  // navigationReleasesFollow: only navigation changes follow state).
  const sync = () => {
    if (!el) return
    const dist = distFromBottom()
    setScrolledUp(dist > 48)
    if (dist <= 48 && intentRecent() && !held) setFollow(true)
    else if (dist > 64 && dragging) setFollow(false)
  }

  /** Put the held row back where the reader left it; grow end space when the scroll range alone cannot. */
  const holdAnchor = () => {
    if (!el || !held) return false
    if (!held.row.isConnected || performance.now() > held.until) {
      held = null
      return false
    }
    const delta = held.row.getBoundingClientRect().top - held.top
    if (Math.abs(delta) < 0.5) return true
    if (el.scrollTop + delta < 0) return true
    const want = el.scrollTop + delta
    const max = maxTop()
    if (want > max) setSpace(space + (want - max))
    el.scrollTop = want
    lastTop = el.scrollTop
    return true
  }

  const anchor = (row: HTMLElement) => {
    if (!el) return
    cancelGlide()
    setFollow(false)
    held = { row, top: row.getBoundingClientRect().top, until: performance.now() + 1000 }
    // Room below before the toggle lays out: a collapse near the end can then never clamp scrollTop under the row.
    setSpace(Math.max(space, el.clientHeight))
    clearTimeout(trimTimer)
    trimTimer = window.setTimeout(() => {
      held = null
      trimSpace()
    }, 1000)
  }

  const reveal = (delta: number) => {
    if (!el || delta <= 0) return
    held = null
    el.scrollBy({ top: delta, behavior: prefersReducedMotion() ? "auto" : "smooth" })
  }

  const releaseFollow = () => {
    cancelGlide()
    held = null
    setFollow(false)
    setScrolledUp(distFromBottom() > 48)
  }

  const pinToEnd = () => {
    cancelGlide()
    held = null
    setSpace(0)
    setFollow(true)
    if (el) el.scrollTop = maxTop()
    setScrolledUp(false)
  }

  const save = () => {
    if (!el) return
    remember(sessionId(), follow || distFromBottom() <= 48, el.scrollTop)
  }

  const restore = () => {
    if (!el) return
    const saved = savedPositions.get(sessionId())
    if (!saved || saved.atEnd) {
      pinToEnd()
    } else {
      cancelGlide()
      setFollow(false)
      el.scrollTop = Math.min(saved.scrollTop, maxTop())
      sync()
    }
  }

  const onScroll = () => {
    if (!el) return
    if (held && !intentRecent()) holdAnchor()
    else if (follow && !dragging && !glideFrame && distFromBottom() > 0) el.scrollTop = maxTop()
    // End space drains by however far the reader scrolls, so it never sits as a blank band they scroll into.
    if (space && intentRecent()) setSpace(space - Math.abs(el.scrollTop - lastTop))
    lastTop = el.scrollTop
    sync()
    save()
  }

  const onContentResize = () => {
    if (!el) return
    if (holdAnchor()) {
      setScrolledUp(distFromBottom() > 48)
      return
    }
    if (follow && !glideFrame) {
      el.scrollTop = maxTop()
      setScrolledUp(false)
    } else {
      sync()
    }
  }

  const fastScrollToBottom = (onDone?: () => void) => {
    cancelGlide()
    if (!el) return
    const target = maxTop()
    if (prefersReducedMotion() || target - el.scrollTop <= 8) {
      pinToEnd()
      onDone?.()
      return
    }
    const dist = target - el.scrollTop
    const glideSpan = Math.min(behavior.glide.snapPx, Math.round(el.clientHeight * behavior.glide.spanRatio))
    if (dist > el.clientHeight * behavior.glide.farRatio) {
      el.scrollTop = Math.max(0, target - glideSpan)
    }
    const startTop = el.scrollTop
    const startedAt = performance.now()
    const duration = speed("feedback")
    setGliding(true)
    const step = (now: number) => {
      if (!el) return
      const t = Math.min(1, (now - startedAt) / duration)
      const eased = 1 - (1 - t) ** 5
      const endTop = maxTop()
      el.scrollTop = startTop + (endTop - startTop) * eased
      if (t < 1) {
        glideFrame = requestAnimationFrame(step)
      } else {
        glideFrame = 0
        pinToEnd()
        save()
        onDone?.()
      }
    }
    glideFrame = requestAnimationFrame(step)
  }

  const attach = (node: HTMLElement) => {
    el = node
    const onIntent = (event: Event) => {
      lastIntent = performance.now()
      held = null
      if (event.type === "wheel" && (event as WheelEvent).deltaY >= 0) return
      releaseFollow()
    }
    node.addEventListener("wheel", onIntent, { passive: true })
    node.addEventListener("touchstart", onIntent, { passive: true })
    const onPointerDown = (event: PointerEvent) => {
      cancelGlide()
      // Only a press on the scrollbar gutter moves the chat; a click on a row (a disclosure toggle) is not a scroll.
      if (event.target === node) {
        lastIntent = performance.now()
        held = null
        dragging = true
      }
    }
    const onPointerUp = () => (dragging = false)
    const onKey = (event: KeyboardEvent) => {
      lastIntent = performance.now()
      if (UP_KEYS.has(event.key) || (event.key === " " && event.shiftKey)) releaseFollow()
      else cancelGlide()
    }
    node.addEventListener("pointerdown", onPointerDown)
    addEventListener("pointerup", onPointerUp)
    addEventListener("pointercancel", onPointerUp)
    node.addEventListener("keydown", onKey)
    return () => {
      cancelGlide()
      node.removeEventListener("wheel", onIntent)
      node.removeEventListener("touchstart", onIntent)
      node.removeEventListener("pointerdown", onPointerDown)
      removeEventListener("pointerup", onPointerUp)
      removeEventListener("pointercancel", onPointerUp)
      node.removeEventListener("keydown", onKey)
      if (el === node) el = null
    }
  }

  return {
    following: () => (following(), follow),
    scrolledUp,
    gliding,
    distFromBottom,
    attach,
    onScroll,
    onContentResize,
    pinToEnd,
    fastScrollToBottom,
    releaseFollow,
    restore,
    save,
    anchor,
    endSpace,
    reveal,
  }
}
