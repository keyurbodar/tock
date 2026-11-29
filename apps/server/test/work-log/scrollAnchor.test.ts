import { describe, expect, it } from "vitest"
import { resolveWorkGroupScrollAnchor } from "@tock/protocol"

describe("tool-group scroll anchors", () => {
  const data = Array.from({ length: 18 }, (_, index) => ({ id: `call-${index}` }))
  const state = { data, positionAtIndex: (index: number) => index * 33 }

  it("returns to the top after a fast flick even when the cached start is five rows behind", () => {
    expect(resolveWorkGroupScrollAnchor({ ...state, scroll: 0 })).toEqual({ rowId: "call-0", offsetWithinRow: 0, scrollOffset: 0 })
  })

  it("keeps the row under the offset and how far into it the view sits", () => {
    expect(resolveWorkGroupScrollAnchor({ ...state, scroll: 100 })).toEqual({ rowId: "call-3", offsetWithinRow: 1, scrollOffset: 100 })
    expect(resolveWorkGroupScrollAnchor({ data: [], scroll: 0, positionAtIndex: () => 0 })).toBeUndefined()
  })
})
