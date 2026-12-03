import { describe, expect, it } from "bun:test"
import { clampPopover } from "./motion"

const rect = (left: number, top: number, right: number, bottom: number) =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRect

describe("clampPopover", () => {
  it("flips below when trigger is near the top of the viewport", () => {
    const res = clampPopover(rect(200, 40, 228, 68), 236, 56, false)
    expect(res.below).toBe(true)
    expect(res.alignEnd).toBe(false)
  })

  it("opens above when there is enough vertical headroom", () => {
    const res = clampPopover(rect(200, 300, 228, 328), 236, 56, false)
    expect(res.below).toBe(false)
    expect(res.alignEnd).toBe(false)
  })

  it("flips alignEnd when opening left-aligned would clip the right edge", () => {
    const res = clampPopover(rect(1150, 300, 1178, 328), 236, 56, false)
    expect(res.alignEnd).toBe(true)
  })

  it("flips to left-aligned when preferEnd would clip the left edge", () => {
    const res = clampPopover(rect(40, 300, 68, 328), 236, 56, true)
    expect(res.alignEnd).toBe(false)
  })
})
