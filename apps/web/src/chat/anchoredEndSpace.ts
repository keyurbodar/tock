/**
 * Tock's adapter for LegendList's `anchoredEndSpace` prop
 * (t3code:packages/shared/src/chatList.ts `resolveChatListAnchoredEndSpace`,
 * t3code:apps/web/src/components/chat/MessagesTimeline.tsx:925-933,1516-1517 @f0a25747).
 *
 * t3code's list sizes an end space below the content when a run starts, so the sent message can sit
 * at the anchor offset at the top while the reply grows over that space, and reports the space as
 * `contentInsetEndAdjustment` so its own end math ignores it. Tock's list is virtua over a plain
 * scroller, so the space is the anchor div the transcript renders and this adapter sizes and drops.
 */
import { createSignal } from "solid-js"

export interface AnchoredEndSpace {
  readonly anchorId: () => string | null
  /** t3code's timelineAnchorMessageId, as the space's own state. */
  readonly anchor: (messageId: string | null) => void
  /** Sizes the space so the anchored row can sit at the top; false when nothing is anchored or its row is gone. */
  readonly place: () => boolean
  /** The space below the content, which t3code's list subtracts from its end. */
  readonly height: () => number
}

export function createAnchoredEndSpace({
  getScrollNode,
  getColumn,
  getSpace,
  getInset,
}: {
  readonly getScrollNode: () => HTMLElement | null
  readonly getColumn: () => HTMLElement | null
  readonly getSpace: () => HTMLElement | null
  /** The column's top inset, where the list starts: the anchored row lands there, as t3code's anchor offset. */
  readonly getInset: () => number
}): AnchoredEndSpace {
  const [anchorId, setAnchorId] = createSignal<string | null>(null)
  const paddingBottom = () => {
    const column = getColumn()
    return column ? parseFloat(getComputedStyle(column).paddingBottom) || 0 : 0
  }
  const place = () => {
    const id = anchorId()
    const scroller = getScrollNode()
    const space = getSpace()
    const column = getColumn()
    if (id === null) return false
    if (!scroller || !space || !column) return false
    const row = column.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`)
    if (!row) return false
    const offset = scroller.scrollTop - scroller.getBoundingClientRect().top
    const rowTop = row.getBoundingClientRect().top + offset
    // The column fills the viewport (min-h-full), so the content ends where the end space starts.
    const below = space.getBoundingClientRect().top + offset + paddingBottom() - rowTop
    space.style.height = Math.max(0, Math.ceil(scroller.clientHeight - getInset() - below)) + "px"
    return true
  }
  return {
    anchorId,
    anchor: (messageId) => {
      setAnchorId(messageId)
      // t3code's list drops the space when the anchor goes; the reply then grows from the end.
      if (messageId !== null) return
      const space = getSpace()
      if (space) space.style.height = "0px"
    },
    place,
    height: () => {
      const space = getSpace()
      return space ? parseFloat(space.style.height) || 0 : 0
    },
  }
}
