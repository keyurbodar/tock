// Ported from t3code:apps/web/src/components/chat/composerMenuHighlight.test.ts (unchanged).
import { describe, expect, it } from "vitest"

import { resolveComposerMenuActiveItemId } from "./composerMenuHighlight"

describe("resolveComposerMenuActiveItemId", () => {
  it("clears the active result while async results are empty and resolves against restored results", () => {
    const search = {
      highlightedItemId: "second",
      currentSearchKey: "path:src",
      highlightedSearchKey: "path:src",
    }
    const cleared = resolveComposerMenuActiveItemId({ ...search, items: [] })
    expect(cleared).toBeNull()
    expect(
      resolveComposerMenuActiveItemId({
        ...search,
        highlightedItemId: cleared,
        items: [{ id: "new-result" }, { id: "second" }],
      }),
    ).toBe("new-result")
  })

  it("keeps the highlighted item while the search key stays the same", () => {
    expect(
      resolveComposerMenuActiveItemId({
        items: [{ id: "first" }, { id: "second" }],
        highlightedItemId: "second",
        currentSearchKey: "sk",
        highlightedSearchKey: "sk",
      }),
    ).toBe("second")
  })
})
