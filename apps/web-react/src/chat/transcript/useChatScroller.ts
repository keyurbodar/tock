import { useEffect, useMemo, useRef, useState } from "react"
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
/** Within this of the end the chat counts as at the end: the pill hides and a reader's scroll re-arms following. */
export const BOTTOM_THRESHOLD_PX = 48
const AT_END_PX = BOTTOM_THRESHOLD_PX
/** An upward wheel smaller than this is trackpad noise, not a reader leaving the end. */
const WHEEL_DEADZONE_PX = 4
/** A finger must move this far before a touch is a scroll; a tap never ends following. */
const TOUCH_DRAG_PX = 8
const SCROLLBAR = '[data-slot="scroll-area-scrollbar"], [data-slot="scroll-area-thumb"]'

export function distanceFromBottom(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  return Math.max(0, scrollHeight - scrollTop - clientHeight)
}

/**
 * Where the chat's scroll stands. `following`: pinned to the end as content grows. `gliding`: the controller is
 * animating the scroll itself. `anchored`: a row is held still while content around it opens or closes. `free`: the
 * reader is somewhere else and nothing moves the chat for them.
 */
export type ScrollMode = "following" | "gliding" | "anchored" | "free"

export interface ScrollerSnapshot {
  readonly mode: ScrollMode
  readonly following: boolean
  readonly scrolledUp: boolean
  readonly gliding: boolean
}

export interface ChatScrollerController {
  readonly mode: () => ScrollMode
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
   * its place on screen while the content below it opens or closes. Like LegendList's anchor it never adds space: when a
   * collapse at the end leaves less to scroll, the browser's clamp wins and the row moves only by what is gone.
   */
  readonly anchor: (row: HTMLElement) => void
  /** Reveal expanded content that landed under the composer, as t3code's revealExpandedDisclosure does. */
  readonly reveal: (delta: number) => void
}

/**
 * The transcript's scroll state machine, ported verbatim from apps/web/src/chat/chatScroller.ts:
 * one writer of scrollTop and one mode at a time.
 *
 * - Only a person changes the mode by scrolling: an upward wheel past the deadzone, an upward touch drag, a navigation
 *   key or a drag of the scrollbar thumb. A scroll nobody asked for (virtua correcting its estimates, a row swapping for
 *   its settled fold as a run finishes) is pinned back while following, in the same frame.
 * - Every write this controller makes is a flight: the scroll event it causes is its own echo and is dropped unread, so
 *   a pin never turns into a layout read in the scroll handler.
 * - A wheel or touch over a nested scroller that can still scroll up belongs to that scroller, not to the chat.
 * - Scroll anchoring is the browser's while the reader is paused and off while following, where the pin owns the end.
 * - Glides (scroll to end, reveal an opened disclosure) run on this controller's own frames, never on smooth scrolling,
 *   so a pointer, wheel, touch or key cancels them at once and the end glide tracks a moving end.
 */
export function createChatScroller(
  sessionId: () => string,
  onChange?: (snapshot: ScrollerSnapshot) => void,
): ChatScrollerController {
  let el: HTMLElement | null = null
  let mode: ScrollMode = "following"
  let scrolledUpState = false
  let glidingToEndState = false
  /** The row a disclosure toggle holds still, with its viewport top, until the reader moves the chat or it settles. */
  let held: { row: HTMLElement; top: number; until: number } | null = null
  /** When a person last moved the chat (wheel, touch, key, pointer). Only their scrolls may re-arm following. */
  let lastIntent = -Infinity
  const intentRecent = () => performance.now() - lastIntent < 800
  let glide: { frame: number; readonly toEnd: boolean } | null = null
  let dragging = false
  /** Set by every write, cleared by the scroll event it causes (or by the next frame when the write moved nothing). */
  let flight = false
  let flightFrame = 0
  let touch: { readonly y: number; readonly nested: boolean } | null = null

  const emit = () => {
    onChange?.({
      mode,
      following: mode === "following",
      scrolledUp: scrolledUpState,
      gliding: glidingToEndState,
    })
  }

  const setScrolledUp = (next: boolean) => {
    if (scrolledUpState === next) return
    scrolledUpState = next
    emit()
  }

  const setGlidingToEnd = (next: boolean) => {
    if (glidingToEndState === next) return
    glidingToEndState = next
    emit()
  }

  const setMode = (next: ScrollMode) => {
    if (mode === next) return
    mode = next
    if (el) el.style.overflowAnchor = next === "following" || next === "gliding" ? "none" : "auto"
    emit()
  }

  const maxTop = () => (el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0)
  const distFromBottom = () => (el ? Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight) : 0)

  const write = (top: number) => {
    if (!el) return
    el.scrollTop = top
    flight = true
    if (flightFrame === 0 && typeof requestAnimationFrame === "function") {
      flightFrame = requestAnimationFrame(() => {
        flightFrame = 0
        flight = false
      })
    }
  }

  const cancelGlide = () => {
    if (!glide) return
    cancelAnimationFrame(glide.frame)
    glide = null
    setGlidingToEnd(false)
    if (mode === "gliding") setMode("free")
  }

  /** Runs `step` every frame with the glide's eased progress until it reaches 1. */
  const startGlide = (
    toEnd: boolean,
    duration: number,
    step: (eased: number) => void,
    land: () => void,
  ) => {
    cancelGlide()
    const startedAt = performance.now()
    setMode("gliding")
    setGlidingToEnd(toEnd)
    const frame = (now: number) => {
      if (!el || !glide) return
      const t = Math.min(1, (now - startedAt) / duration)
      step(1 - (1 - t) ** 5)
      if (t < 1) {
        glide.frame = requestAnimationFrame(frame)
        return
      }
      glide = null
      setGlidingToEnd(false)
      land()
    }
    glide = { frame: requestAnimationFrame(frame), toEnd }
  }

  // A scroll the reader made can re-arm following at the end; one layout caused (a row collapsing, the browser clamping
  // scrollTop) must not, or the end-pin yanks the chat away from what the reader just toggled (t3code's
  // navigationReleasesFollow: only navigation changes follow state).
  const sync = () => {
    if (!el) return
    const atEnd = distFromBottom() <= AT_END_PX
    setScrolledUp(!atEnd)
    if (dragging) setMode(atEnd ? "following" : "free")
    else if (atEnd && mode === "free" && intentRecent()) setMode("following")
  }

  /** Put the held row back where the reader left it, as far as the scroll range allows. */
  const holdAnchor = () => {
    if (!el || !held) return false
    if (!held.row.isConnected || performance.now() > held.until) {
      held = null
      if (mode === "anchored") setMode("free")
      return false
    }
    const delta = held.row.getBoundingClientRect().top - held.top
    if (Math.abs(delta) < 0.5) return true
    if (el.scrollTop + delta < 0) return true
    write(Math.min(el.scrollTop + delta, maxTop()))
    return true
  }

  const releaseHold = () => {
    held = null
    if (mode === "anchored") setMode("free")
  }

  const anchor = (row: HTMLElement) => {
    if (!el) return
    cancelGlide()
    held = { row, top: row.getBoundingClientRect().top, until: performance.now() + 1000 }
    setMode("anchored")
  }

  const reveal = (delta: number) => {
    if (!el || delta <= 0) return
    held = null
    const from = el.scrollTop
    if (prefersReducedMotion()) {
      write(Math.min(from + delta, maxTop()))
      setMode("free")
      return
    }
    startGlide(
      false,
      speed("base"),
      (eased) => write(Math.min(from + delta * eased, maxTop())),
      () => setMode("free"),
    )
  }

  const releaseFollow = () => {
    cancelGlide()
    held = null
    setMode("free")
    setScrolledUp(distFromBottom() > AT_END_PX)
  }

  const pinToEnd = () => {
    cancelGlide()
    held = null
    setMode("following")
    if (el) write(maxTop())
    setScrolledUp(false)
  }

  const save = () => {
    if (!el) return
    remember(sessionId(), mode === "following" || distFromBottom() <= AT_END_PX, el.scrollTop)
  }

  const restore = () => {
    if (!el) return
    const saved = savedPositions.get(sessionId())
    if (!saved || saved.atEnd) {
      pinToEnd()
    } else {
      cancelGlide()
      setMode("free")
      write(Math.min(saved.scrollTop, maxTop()))
      setScrolledUp(distFromBottom() > AT_END_PX)
    }
  }

  const onScroll = () => {
    if (!el) return
    // The echo of this controller's own write: the position is the one it set, so there is nothing to read or decide.
    if (flight) {
      flight = false
      return
    }
    if (mode === "anchored" && !intentRecent()) holdAnchor()
    else if (mode === "following" && !dragging && distFromBottom() > 0) write(maxTop())
    sync()
    save()
  }

  const onContentResize = () => {
    if (!el) return
    if (mode === "anchored" && holdAnchor()) {
      setScrolledUp(distFromBottom() > AT_END_PX)
      return
    }
    // While the reader holds the scrollbar thumb the position is theirs: growth neither pins nor changes the mode.
    if (dragging) return
    if (mode === "following") {
      write(maxTop())
      setScrolledUp(false)
    } else if (mode !== "gliding") {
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
    held = null
    let startTop = el.scrollTop
    // Far from the end the chat jumps to within a glide's span first, so the glide never crosses rows nobody mounted.
    if (target - startTop > el.clientHeight * behavior.glide.farRatio) {
      startTop = Math.max(
        0,
        target - Math.min(behavior.glide.snapPx, Math.round(el.clientHeight * behavior.glide.spanRatio)),
      )
      write(startTop)
    }
    startGlide(
      true,
      speed("snap"),
      // The end is read every frame, so the glide lands on an end that grew while it ran.
      (eased) => write(startTop + (maxTop() - startTop) * eased),
      () => {
        pinToEnd()
        save()
        onDone?.()
      },
    )
  }

  /** A nested scroller under the pointer that can still scroll up takes the gesture itself. */
  const nestedTakesUpwardScroll = (target: EventTarget | null) => {
    for (let node = target as HTMLElement | null; node && node !== el; node = node.parentElement) {
      if (node.hasAttribute?.("data-scrollable") && node.scrollTop > 0) return true
    }
    return false
  }

  const attach = (node: HTMLElement) => {
    el = node
    node.style.overflowAnchor = mode === "following" || mode === "gliding" ? "none" : "auto"
    const root = node.parentElement
    const isNativeScrollbarHit = (event: PointerEvent) => {
      if (event.target !== node || node.offsetWidth <= node.clientWidth) return false
      const rect = node.getBoundingClientRect()
      const scrollbarWidth = node.offsetWidth - node.clientWidth
      const rtl = typeof getComputedStyle === "function" && getComputedStyle(node).direction === "rtl"
      return rtl ? event.clientX <= rect.left + scrollbarWidth : event.clientX >= rect.left + node.clientWidth
    }
    const onWheel = (event: WheelEvent) => {
      // A pinch zoom arrives as a wheel with ctrlKey: it scrolls nothing.
      if (event.ctrlKey) return
      lastIntent = performance.now()
      releaseHold()
      if (event.deltaY >= -WHEEL_DEADZONE_PX || nestedTakesUpwardScroll(event.target)) return
      releaseFollow()
    }
    const onTouchStart = (event: TouchEvent) => {
      const point = event.touches?.[0]
      touch = point ? { y: point.clientY, nested: nestedTakesUpwardScroll(event.target) } : null
      if (glide) cancelGlide()
    }
    const onTouchMove = (event: TouchEvent) => {
      const point = event.touches?.[0]
      if (!touch || !point) return
      const dragged = point.clientY - touch.y
      if (Math.abs(dragged) < TOUCH_DRAG_PX) return
      lastIntent = performance.now()
      releaseHold()
      // The finger moving down the screen drags the content down: the reader is scrolling up, away from the end.
      if (dragged > 0 && !touch.nested) releaseFollow()
    }
    const onTouchEnd = () => (touch = null)
    const onPointerDown = (event: PointerEvent) => {
      cancelGlide()
      if (isNativeScrollbarHit(event)) {
        lastIntent = performance.now()
        releaseHold()
        dragging = true
      }
    }
    // The scrollbar is a sibling of the viewport, so a press on its thumb never reaches the viewport's own listeners:
    // it is caught on the scroll area's root. While it lasts the reader owns the position and nothing pins.
    const onRootPointerDown = (event: PointerEvent) => {
      if (!(event.target as Element | null)?.closest?.(SCROLLBAR)) return
      cancelGlide()
      lastIntent = performance.now()
      releaseHold()
      dragging = true
    }
    const endDrag = () => {
      if (!dragging) return
      dragging = false
      lastIntent = performance.now()
      // A thumb held at the end without moving kept the end: what grew under it is caught up now.
      if (mode === "following") onContentResize()
      else sync()
    }
    // A pointerup lost to a dropped capture (the pointer left the window) would leave the drag on forever.
    const onPointerMove = (event: PointerEvent) => {
      if (dragging && (event.buttons & 1) === 0) endDrag()
    }
    const onKey = (event: KeyboardEvent) => {
      lastIntent = performance.now()
      if (UP_KEYS.has(event.key) || (event.key === " " && event.shiftKey)) releaseFollow()
      else cancelGlide()
    }
    node.addEventListener("wheel", onWheel, { passive: true })
    node.addEventListener("touchstart", onTouchStart, { passive: true })
    node.addEventListener("touchmove", onTouchMove, { passive: true })
    node.addEventListener("touchend", onTouchEnd, { passive: true })
    node.addEventListener("touchcancel", onTouchEnd, { passive: true })
    node.addEventListener("pointerdown", onPointerDown)
    node.addEventListener("keydown", onKey)
    root?.addEventListener("pointerdown", onRootPointerDown, true)
    const win = typeof window !== "undefined" ? window : undefined
    win?.addEventListener("pointerup", endDrag)
    win?.addEventListener("pointercancel", endDrag)
    win?.addEventListener("pointermove", onPointerMove)
    return () => {
      cancelGlide()
      if (flightFrame !== 0) cancelAnimationFrame(flightFrame)
      flightFrame = 0
      flight = false
      node.removeEventListener("wheel", onWheel)
      node.removeEventListener("touchstart", onTouchStart)
      node.removeEventListener("touchmove", onTouchMove)
      node.removeEventListener("touchend", onTouchEnd)
      node.removeEventListener("touchcancel", onTouchEnd)
      node.removeEventListener("pointerdown", onPointerDown)
      node.removeEventListener("keydown", onKey)
      root?.removeEventListener("pointerdown", onRootPointerDown, true)
      win?.removeEventListener("pointerup", endDrag)
      win?.removeEventListener("pointercancel", endDrag)
      win?.removeEventListener("pointermove", onPointerMove)
      if (el === node) el = null
    }
  }

  return {
    mode: () => mode,
    following: () => mode === "following",
    scrolledUp: () => scrolledUpState,
    gliding: () => glidingToEndState,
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
    reveal,
  }
}

export interface ChatScroller {
  readonly mode: ScrollMode
  readonly following: boolean
  readonly scrolledUp: boolean
  readonly gliding: boolean
  readonly distFromBottom: () => number
  readonly onScroll: () => void
  readonly onContentResize: () => void
  readonly pinToEnd: () => void
  readonly fastScrollToBottom: (onDone?: () => void) => void
  readonly scrollToBottom: (behavior?: ScrollBehavior) => void
  readonly releaseFollow: () => void
  readonly restore: () => void
  readonly save: () => void
  readonly anchor: (rowEl: HTMLElement) => void
  readonly reveal: (delta: number) => void
  readonly attach: (element: HTMLElement | null) => void
  readonly attachContent: (element: HTMLElement | null) => void
}

export function useChatScroller(sessionId = ""): ChatScroller {
  const sessionIdRef = useRef(sessionId)
  sessionIdRef.current = sessionId

  const [snapshot, setSnapshot] = useState<ScrollerSnapshot>({
    mode: "following",
    following: true,
    scrolledUp: false,
    gliding: false,
  })

  const controllerRef = useRef<ChatScrollerController | null>(null)
  if (controllerRef.current === null) {
    controllerRef.current = createChatScroller(
      () => sessionIdRef.current,
      (next) => {
        setSnapshot((prev) =>
          prev.mode === next.mode &&
          prev.following === next.following &&
          prev.scrolledUp === next.scrolledUp &&
          prev.gliding === next.gliding
            ? prev
            : next,
        )
      },
    )
  }
  const controller = controllerRef.current

  const scrollCleanupRef = useRef<(() => void) | null>(null)
  const scrollNodeRef = useRef<HTMLElement | null>(null)
  const contentCleanupRef = useRef<(() => void) | null>(null)

  const methods = useMemo(
    () => ({
      distFromBottom: () => controller.distFromBottom(),
      onScroll: () => controller.onScroll(),
      onContentResize: () => controller.onContentResize(),
      pinToEnd: () => controller.pinToEnd(),
      fastScrollToBottom: (onDone?: () => void) => controller.fastScrollToBottom(onDone),
      scrollToBottom: (scrollBehavior: ScrollBehavior = "smooth") => {
        if (scrollBehavior === "auto" || scrollBehavior === "instant") {
          controller.pinToEnd()
        } else {
          controller.fastScrollToBottom()
        }
      },
      releaseFollow: () => controller.releaseFollow(),
      restore: () => controller.restore(),
      save: () => controller.save(),
      anchor: (rowEl: HTMLElement) => controller.anchor(rowEl),
      reveal: (delta: number) => controller.reveal(delta),
      attach: (element: HTMLElement | null) => {
        if (scrollNodeRef.current === element) return
        scrollCleanupRef.current?.()
        scrollCleanupRef.current = null
        scrollNodeRef.current = element
        if (!element) return
        scrollCleanupRef.current = controller.attach(element)
        controller.restore()
      },
      attachContent: (element: HTMLElement | null) => {
        contentCleanupRef.current?.()
        contentCleanupRef.current = null
        if (!element || typeof ResizeObserver === "undefined") return
        const observer = new ResizeObserver(() => {
          controller.onContentResize()
        })
        observer.observe(element, { box: "border-box" })
        contentCleanupRef.current = () => observer.disconnect()
      },
    }),
    [controller],
  )

  // Save previous thread scroll position and restore new thread scroll position on switch.
  useEffect(() => {
    controller.restore()
    return () => {
      controller.save()
    }
  }, [controller, sessionId])

  useEffect(() => {
    return () => {
      scrollCleanupRef.current?.()
      scrollCleanupRef.current = null
      scrollNodeRef.current = null
      contentCleanupRef.current?.()
      contentCleanupRef.current = null
    }
  }, [])

  return {
    mode: snapshot.mode,
    following: snapshot.following,
    scrolledUp: snapshot.scrolledUp,
    gliding: snapshot.gliding,
    ...methods,
  }
}
