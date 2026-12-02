/**
 * Tock's adapter for LegendList's `maintainScrollAtEnd` prop
 * (t3code:apps/web/src/components/chat/MessagesTimeline.tsx:1518-1535 @f0a25747).
 *
 * t3code's list keeps the end in view by itself while the reader follows it: a row appended while the
 * list sits at the end scrolls the list there, animated while a reply streams
 * (`TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH`) and at once otherwise. Tock's list is virtua over a plain
 * scroller, which maintains nothing, so the same rule is implemented here as the named adapter the
 * transcript's follow path calls.
 */

/** The scroller members the adapter drives, so a test can stand in for the node. */
export interface MaintainScrollAtEndNode {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  scrollTo: (options: { readonly top: number; readonly behavior: "instant" | "smooth" }) => void;
}

export interface MaintainScrollAtEnd {
  /** t3code's list, while the reader follows: content that lands at the end keeps it in view. */
  readonly retain: (options?: { readonly animated?: boolean }) => void
  /** t3code's `list.scrollToEnd({ animated })` (useTimelineFollow's scrollToEnd). */
  readonly toEnd: (options?: { readonly animated?: boolean }) => Promise<void>
  /** Anything else takes the scroll: a navigation, a restore, an anchored row. */
  readonly cancel: () => void
  /** Whether this adapter is still moving the end, as LegendList knows of its own animation. */
  readonly scrolling: () => boolean
}

const END_EPSILON_PX = 1
/** A smooth scroll reports no completion event; this is the frame budget after which it is given up on. */
const SETTLE_MAX_FRAMES = 90

export function createMaintainScrollAtEnd({
  getNode,
  isFollowing,
  isAtEnd,
  prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches,
}: {
  readonly getNode: () => MaintainScrollAtEndNode | null
  readonly isFollowing: () => boolean
  /** t3code's `maintainScrollAtEndThreshold={1}`: the list maintains the end only while the view sits at it. */
  readonly isAtEnd: () => boolean
  readonly prefersReducedMotion?: () => boolean
}): MaintainScrollAtEnd {
  let inFlight = false
  let frame = 0
  const endOf = (node: MaintainScrollAtEndNode) => Math.max(0, node.scrollHeight - node.clientHeight)
  const stop = () => {
    cancelAnimationFrame(frame)
    frame = 0
    inFlight = false
  }
  /** Resolves once the smooth scroll has stopped moving, as LegendList resolves scrollToEnd after its animation. */
  const settled = (node: MaintainScrollAtEndNode) =>
    new Promise<void>((resolve) => {
      let frames = 0
      let last = node.scrollTop
      let still = 0
      const watch = () => {
        const atEnd = node.scrollHeight - node.scrollTop - node.clientHeight <= END_EPSILON_PX
        still = Math.abs(node.scrollTop - last) <= 1 ? still + 1 : 0
        last = node.scrollTop
        frames += 1
        if (atEnd || still >= 2 || frames > SETTLE_MAX_FRAMES) {
          frame = 0
          inFlight = false
          resolve()
          return
        }
        frame = requestAnimationFrame(watch)
      }
      frame = requestAnimationFrame(watch)
    })
  const toEnd = ({ animated = false }: { readonly animated?: boolean } = {}) => {
    const node = getNode()
    if (!node) return Promise.resolve()
    if (!animated || prefersReducedMotion()) {
      stop()
      node.scrollTo({ top: endOf(node), behavior: "instant" })
      return Promise.resolve()
    }
    // A new target restarts the animation from where it is, as a maintained scroll does.
    stop()
    inFlight = true
    node.scrollTo({ top: endOf(node), behavior: "smooth" })
    return settled(node)
  }
  return {
    retain: ({ animated = false } = {}) => {
      const node = getNode()
      if (!node || !isFollowing()) return
      // A maintain already under way still counts as at the end, as LegendList's does while it animates.
      if (!isAtEnd() && !inFlight) return
      void toEnd({ animated })
    },
    toEnd,
    cancel: stop,
    scrolling: () => inFlight,
  }
}
