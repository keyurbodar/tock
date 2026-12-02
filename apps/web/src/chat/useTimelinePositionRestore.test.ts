/// <reference types="bun" />
import { describe, expect, it } from "bun:test"
import { measuredEndOffset, settleListScroll } from "./useTimelinePositionRestore"

describe("settleListScroll", () => {
  it("hands off when a streaming reply keeps moving the end", async () => {
    // The node test environment has no animation frames; a timer stands in for them.
    const raf = globalThis.requestAnimationFrame
    globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) =>
      setTimeout(() => callback(0), 16) as unknown as number) as typeof requestAnimationFrame
    try {
      const element = { scrollTop: 0, scrollHeight: 5_000, clientHeight: 800 }
      const list = {
        getScrollableNode: () => element as unknown as HTMLElement,
        scrollToOffset: async ({ offset }: { offset: number }) => {
          element.scrollTop = offset
          element.scrollHeight += 40
        },
      }

      let settled = false
      void settleListScroll(list, measuredEndOffset, () => false).then(() => {
        settled = true
      })
      await new Promise((resolve) => setTimeout(resolve, 1_500))

      expect(settled).toBe(true)
    } finally {
      globalThis.requestAnimationFrame = raf
    }
  })
})
