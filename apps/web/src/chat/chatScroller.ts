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
}

/**
 * Single-writer scroll controller for bubble chat transcripts.
 *
 * Replaces 4 competing scroll adapters (useTimelineFollow, useTimelinePositionRestore,
 * maintainScrollAtEnd, anchoredEndSpace) with one deterministic state machine:
 * - Following pins synchronously on ResizeObserver ticks (zero restarting smooth-scroll jitter).
 * - Upward wheel / touchstart immediately releases follow so reading older messages never yanks back.
 * - fastScrollToBottom jumps near the end when far up (zero blank virtua frames), then glides the rest within the
 *   feedback speed. A pointer, wheel, touch or key on the transcript cancels the glide.
 * - scrolledUp is computed directly from distFromBottom() > 48 so ScrollPill can never hang at the bottom.
 */
export function createChatScroller(sessionId: () => string): ChatScroller {
  const [following, setFollowing] = createSignal(true)
  const [scrolledUp, setScrolledUp] = createSignal(false)
  const [gliding, setGliding] = createSignal(false)
  let el: HTMLElement | null = null
  let glideFrame = 0

  const maxTop = () => (el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0)
  const distFromBottom = () => (el ? Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight) : 0)

  const cancelGlide = () => {
    if (glideFrame) {
      cancelAnimationFrame(glideFrame)
      glideFrame = 0
    }
    setGliding(false)
  }

  const sync = () => {
    if (!el) return
    const dist = distFromBottom()
    setScrolledUp(dist > 48)
    if (dist <= 48) setFollowing(true)
    else if (dist > 64) setFollowing(false)
  }

  const releaseFollow = () => {
    cancelGlide()
    setFollowing(false)
    sync()
  }

  const pinToEnd = () => {
    cancelGlide()
    setFollowing(true)
    if (el) el.scrollTop = maxTop()
    setScrolledUp(false)
  }

  const save = () => {
    if (!el) return
    remember(sessionId(), following() || distFromBottom() <= 48, el.scrollTop)
  }

  const restore = () => {
    if (!el) return
    const saved = savedPositions.get(sessionId())
    if (!saved || saved.atEnd) {
      pinToEnd()
    } else {
      cancelGlide()
      setFollowing(false)
      el.scrollTop = Math.min(saved.scrollTop, maxTop())
      sync()
    }
  }

  const onScroll = () => {
    sync()
    save()
  }

  const onContentResize = () => {
    if (!el) return
    if (following() && !glideFrame) {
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
      if (event.type === "wheel" && (event as WheelEvent).deltaY >= 0) return
      releaseFollow()
    }
    node.addEventListener("wheel", onIntent, { passive: true })
    node.addEventListener("touchstart", onIntent, { passive: true })
    node.addEventListener("pointerdown", cancelGlide)
    node.addEventListener("keydown", cancelGlide)
    return () => {
      cancelGlide()
      node.removeEventListener("wheel", onIntent)
      node.removeEventListener("touchstart", onIntent)
      node.removeEventListener("pointerdown", cancelGlide)
      node.removeEventListener("keydown", cancelGlide)
      if (el === node) el = null
    }
  }

  return {
    following,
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
  }
}
