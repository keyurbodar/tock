import { describe, expect, it } from "bun:test"
import { revealEnd } from "./reveal"

describe("revealEnd", () => {
  const text = "The token refresh races the request"

  it("never stops inside a word", () => {
    expect(revealEnd(text, 0, 1, true)).toBe(3)
    expect(revealEnd(text, 0, 6, true)).toBe(9)
    expect(revealEnd(text, 3, 2, true)).toBe(9)
  })

  it("holds back a last word that may still be arriving", () => {
    expect(revealEnd(text, 28, 100, true)).toBe(28)
    expect(revealEnd(text, 20, 100, true)).toBe(28)
  })

  it("runs to the end once the text is final", () => {
    expect(revealEnd(text, 28, 100, false)).toBe(text.length)
  })

  it("waits while the budget is under a character", () => {
    expect(revealEnd(text, 4, 0.6, true)).toBe(4)
  })
})
