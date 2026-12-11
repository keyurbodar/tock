import { afterEach, describe, expect, it, vi } from "vitest"
import { loadStash, pushStash, removeStash, stashSnippet, type StashStorage } from "./promptStash"

function memoryStorage(): StashStorage {
  const data = new Map<string, string>()
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  }
}

describe("promptStash", () => {
  it("stashes, lists newest-first, removes, and formats snippets", () => {
    const store = memoryStorage()
    expect(loadStash(store)).toEqual([])
    expect(pushStash("   ", store).ok).toBe(false)

    const first = pushStash("Check Q4 invoices", store)
    expect(first.ok).toBe(true)
    const second = pushStash("Draft release notes for v2", store)
    expect(second.entries.map((e) => e.prompt)).toEqual(["Draft release notes for v2", "Check Q4 invoices"])

    const taken = removeStash(first.entry!.id, store)
    expect(taken.removed?.prompt).toBe("Check Q4 invoices")
    expect(loadStash(store)).toHaveLength(1)

    const longText = "a".repeat(120)
    expect(stashSnippet({ id: "1", createdAt: new Date().toISOString(), prompt: longText }).endsWith("…")).toBe(true)
  })
})

describe("promptStash without an explicit storage", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("keeps stashes in the browser's localStorage", () => {
    const store = memoryStorage()
    vi.stubGlobal("localStorage", store)

    const pushed = pushStash("Check Q4 invoices")

    expect(loadStash(store).map((e) => e.prompt)).toEqual(["Check Q4 invoices"])
    expect(removeStash(pushed.entry!.id).removed?.prompt).toBe("Check Q4 invoices")
    expect(loadStash(store)).toEqual([])
  })

  it("still restores a stashed prompt later in the session when localStorage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined)

    const pushed = pushStash("Draft release notes for v2")

    expect(loadStash().map((e) => e.prompt)).toEqual(["Draft release notes for v2"])
    expect(removeStash(pushed.entry!.id).removed?.prompt).toBe("Draft release notes for v2")
    expect(loadStash()).toEqual([])
  })
})
