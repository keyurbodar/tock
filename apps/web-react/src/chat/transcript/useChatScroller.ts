import { useCallback, useEffect, useRef, useState, type UIEvent } from "react"

export const BOTTOM_THRESHOLD_PX = 48

export interface ScrollerState {
  readonly following: boolean
  readonly scrolledUp: boolean
  readonly lastScrollTop: number
}

export type ScrollerEvent =
  | { readonly type: "wheel"; readonly deltaY: number; readonly distanceFromBottom: number }
  | { readonly type: "touch_drag"; readonly deltaY: number; readonly distanceFromBottom: number }
  | {
      readonly type: "scroll"
      readonly scrollTop: number
      readonly scrollHeight: number
      readonly clientHeight: number
      readonly programmatic: boolean
    }
  | { readonly type: "content_growth"; readonly scrollHeight: number; readonly clientHeight: number }
  | { readonly type: "jump_to_bottom" }
  | { readonly type: "reset" }

export const INITIAL_SCROLLER_STATE: ScrollerState = {
  following: true,
  scrolledUp: false,
  lastScrollTop: 0,
}

export function distanceFromBottom(scrollTop: number, scrollHeight: number, clientHeight: number): number {
  return Math.max(0, scrollHeight - scrollTop - clientHeight)
}

/**
 * Pure state machine for sticky-bottom chat scrolling.
 * Distinguishes explicit user upward intent (wheel up, touch drag down, scrollbar drag up)
 * from programmatic content growth during 60Hz streaming so reading history never jumps.
 */
export function reduceScrollerState(state: ScrollerState, event: ScrollerEvent): ScrollerState {
  switch (event.type) {
    case "reset":
    case "jump_to_bottom":
      return {
        ...state,
        following: true,
        scrolledUp: false,
      }

    case "wheel": {
      if (event.deltaY < 0 && event.distanceFromBottom > 4) {
        return {
          ...state,
          following: false,
          scrolledUp: true,
        }
      }
      if (event.deltaY > 0 && event.distanceFromBottom <= BOTTOM_THRESHOLD_PX) {
        return {
          ...state,
          following: true,
          scrolledUp: false,
        }
      }
      return state
    }

    case "touch_drag": {
      // Positive touch deltaY means finger moved downward, scrolling content upward toward history.
      if (event.deltaY > 4 && event.distanceFromBottom > 4) {
        return {
          ...state,
          following: false,
          scrolledUp: true,
        }
      }
      if (event.deltaY < -4 && event.distanceFromBottom <= BOTTOM_THRESHOLD_PX) {
        return {
          ...state,
          following: true,
          scrolledUp: false,
        }
      }
      return state
    }

    case "scroll": {
      const dist = distanceFromBottom(event.scrollTop, event.scrollHeight, event.clientHeight)
      const isAtBottom = dist <= BOTTOM_THRESHOLD_PX

      if (event.programmatic) {
        return {
          following: state.following,
          scrolledUp: state.following ? false : !isAtBottom,
          lastScrollTop: event.scrollTop,
        }
      }

      if (isAtBottom) {
        return {
          following: true,
          scrolledUp: false,
          lastScrollTop: event.scrollTop,
        }
      }

      // User actively moved scrollTop upward (scrollbar drag, keyboard PageUp, momentum scroll).
      if (event.scrollTop < state.lastScrollTop - 2) {
        return {
          following: false,
          scrolledUp: true,
          lastScrollTop: event.scrollTop,
        }
      }

      // Otherwise scrollHeight grew while staying at the same scrollTop: preserve `following`.
      return {
        following: state.following,
        scrolledUp: !state.following,
        lastScrollTop: event.scrollTop,
      }
    }

    case "content_growth": {
      const canScroll = event.scrollHeight > event.clientHeight + BOTTOM_THRESHOLD_PX
      if (state.following) {
        return { ...state, scrolledUp: false }
      }
      return { ...state, scrolledUp: canScroll }
    }
  }
}

export interface ChatScroller {
  readonly following: boolean
  readonly scrolledUp: boolean
  readonly pinToEnd: () => void
  readonly releaseFollow: () => void
  readonly anchor: (rowEl: HTMLElement) => void
  readonly reveal: (delta: number) => void
  readonly scrollToBottom: (behavior?: ScrollBehavior) => void
  readonly onScroll: (event?: UIEvent<HTMLElement>) => void
  readonly attach: (element: HTMLElement | null) => void
  readonly attachContent: (element: HTMLElement | null) => void
}

export function useChatScroller(resetKey?: string): ChatScroller {
  const [view, setView] = useState<{ readonly following: boolean; readonly scrolledUp: boolean }>({
    following: true,
    scrolledUp: false,
  })
  const stateRef = useRef<ScrollerState>(INITIAL_SCROLLER_STATE)
  const scrollElRef = useRef<HTMLElement | null>(null)
  const scrollCleanupRef = useRef<(() => void) | null>(null)
  const contentCleanupRef = useRef<(() => void) | null>(null)
  const programmaticUntilRef = useRef(0)
  const touchStartYRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)

  const commitState = useCallback((next: ScrollerState) => {
    const prev = stateRef.current
    stateRef.current = next
    if (prev.following !== next.following || prev.scrolledUp !== next.scrolledUp) {
      setView({ following: next.following, scrolledUp: next.scrolledUp })
    }
  }, [])

  const performScrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = scrollElRef.current
    if (!el) return
    const targetTop = Math.max(0, el.scrollHeight - el.clientHeight)
    programmaticUntilRef.current = performance.now() + (behavior === "smooth" ? 380 : 80)
    if (behavior === "smooth" && typeof el.scrollTo === "function") {
      el.scrollTo({ top: targetTop, behavior: "smooth" })
    } else {
      el.scrollTop = targetTop
    }
    stateRef.current = { ...stateRef.current, lastScrollTop: el.scrollTop }
  }, [])

  const pinToEnd = useCallback(() => {
    if (!stateRef.current.following) return
    if (rafRef.current !== null) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      if (!stateRef.current.following) return
      performScrollToBottom("auto")
    })
  }, [performScrollToBottom])

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      commitState(reduceScrollerState(stateRef.current, { type: "jump_to_bottom" }))
      performScrollToBottom(behavior)
    },
    [commitState, performScrollToBottom],
  )

  const releaseFollow = useCallback(() => {
    const el = scrollElRef.current
    const canScroll = el ? el.scrollHeight > el.clientHeight + BOTTOM_THRESHOLD_PX : false
    commitState({
      ...stateRef.current,
      following: false,
      scrolledUp: canScroll,
    })
  }, [commitState])

  const anchor = useCallback(
    (rowEl: HTMLElement) => {
      const el = scrollElRef.current
      if (!el) return
      const beforeTop = rowEl.getBoundingClientRect().top
      releaseFollow()
      requestAnimationFrame(() => {
        if (!rowEl.isConnected || scrollElRef.current !== el) return
        const delta = rowEl.getBoundingClientRect().top - beforeTop
        if (Math.abs(delta) > 0.5) {
          programmaticUntilRef.current = performance.now() + 80
          el.scrollTop += delta
          stateRef.current = { ...stateRef.current, lastScrollTop: el.scrollTop }
        }
      })
    },
    [releaseFollow],
  )

  const reveal = useCallback((delta: number) => {
    const el = scrollElRef.current
    if (!el || !(delta > 0.5)) return
    programmaticUntilRef.current = performance.now() + 80
    el.scrollTop += delta
    stateRef.current = { ...stateRef.current, lastScrollTop: el.scrollTop }
  }, [])

  const onScroll = useCallback(
    (event?: UIEvent<HTMLElement>) => {
      const el = event?.currentTarget ?? scrollElRef.current
      if (!el) return
      const programmatic = performance.now() < programmaticUntilRef.current
      const next = reduceScrollerState(stateRef.current, {
        type: "scroll",
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        programmatic,
      })
      commitState(next)
    },
    [commitState],
  )

  const attach = useCallback(
    (element: HTMLElement | null) => {
      if (scrollElRef.current === element) return
      scrollCleanupRef.current?.()
      scrollCleanupRef.current = null
      scrollElRef.current = element
      if (!element) return

      const handleWheel = (event: WheelEvent) => {
        const dist = distanceFromBottom(element.scrollTop, element.scrollHeight, element.clientHeight)
        const next = reduceScrollerState(stateRef.current, {
          type: "wheel",
          deltaY: event.deltaY,
          distanceFromBottom: dist,
        })
        commitState(next)
      }

      const handleTouchStart = (event: TouchEvent) => {
        touchStartYRef.current = event.touches[0]?.clientY ?? null
      }

      const handleTouchMove = (event: TouchEvent) => {
        const y = event.touches[0]?.clientY
        if (y === undefined || touchStartYRef.current === null) return
        const deltaY = y - touchStartYRef.current
        touchStartYRef.current = y
        const dist = distanceFromBottom(element.scrollTop, element.scrollHeight, element.clientHeight)
        const next = reduceScrollerState(stateRef.current, {
          type: "touch_drag",
          deltaY,
          distanceFromBottom: dist,
        })
        commitState(next)
      }

      const handleTouchEnd = () => {
        touchStartYRef.current = null
      }

      element.addEventListener("wheel", handleWheel, { passive: true })
      element.addEventListener("touchstart", handleTouchStart, { passive: true })
      element.addEventListener("touchmove", handleTouchMove, { passive: true })
      element.addEventListener("touchend", handleTouchEnd, { passive: true })

      scrollCleanupRef.current = () => {
        element.removeEventListener("wheel", handleWheel)
        element.removeEventListener("touchstart", handleTouchStart)
        element.removeEventListener("touchmove", handleTouchMove)
        element.removeEventListener("touchend", handleTouchEnd)
      }

      if (stateRef.current.following) {
        pinToEnd()
      }
    },
    [commitState, pinToEnd],
  )

  const attachContent = useCallback(
    (element: HTMLElement | null) => {
      contentCleanupRef.current?.()
      contentCleanupRef.current = null
      if (!element || typeof ResizeObserver === "undefined") return

      const observer = new ResizeObserver(() => {
        const scrollEl = scrollElRef.current
        if (!scrollEl) return
        const next = reduceScrollerState(stateRef.current, {
          type: "content_growth",
          scrollHeight: scrollEl.scrollHeight,
          clientHeight: scrollEl.clientHeight,
        })
        commitState(next)
        if (next.following) {
          pinToEnd()
        }
      })

      observer.observe(element)
      contentCleanupRef.current = () => observer.disconnect()
    },
    [commitState, pinToEnd],
  )

  // Reset to bottom when switching threads.
  useEffect(() => {
    commitState(reduceScrollerState(INITIAL_SCROLLER_STATE, { type: "reset" }))
    pinToEnd()
  }, [commitState, pinToEnd, resetKey])

  // Cleanup observers and animation frames on unmount.
  useEffect(() => {
    return () => {
      scrollCleanupRef.current?.()
      scrollCleanupRef.current = null
      contentCleanupRef.current?.()
      contentCleanupRef.current = null
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [])

  return {
    following: view.following,
    scrolledUp: view.scrolledUp,
    pinToEnd,
    releaseFollow,
    anchor,
    reveal,
    scrollToBottom,
    onScroll,
    attach,
    attachContent,
  }
}
