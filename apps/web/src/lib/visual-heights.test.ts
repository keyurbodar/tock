import { describe, expect, it } from "bun:test"
import { createHeightStore } from "./visual-heights"

describe("createHeightStore", () => {
  it("returns the height measured at the same width, and nothing at another width", () => {
    const store = createHeightStore("test-width", 10)
    store.write("card", 544, 300)
    expect(store.read("card", 544)).toBe(300)
    expect(store.read("card", 545)).toBe(300)
    expect(store.read("card", 688)).toBeUndefined()
  })

  it("returns the most recent height when the width is not known yet", () => {
    const store = createHeightStore("test-latest", 10)
    store.write("card", 544, 300)
    store.write("card", 688, 240)
    expect(store.read("card")).toBe(240)
    expect(store.read("card", 544)).toBe(300)
  })

  it("drops the least recently used entry once it is full", () => {
    const store = createHeightStore("test-lru", 2)
    store.write("a", 100, 10)
    store.write("b", 100, 20)
    expect(store.read("a", 100)).toBe(10)
    store.write("c", 100, 30)
    expect(store.read("b", 100)).toBeUndefined()
    expect(store.read("a", 100)).toBe(10)
    expect(store.read("c", 100)).toBe(30)
  })
})
