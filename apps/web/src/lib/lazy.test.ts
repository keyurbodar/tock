/// <reference types="bun" />
import { describe, expect, test } from "bun:test"
import { lazyModule } from "./lazy"

describe("lazyModule", () => {
  test("loads once and keeps what landed", async () => {
    let loads = 0
    const load = lazyModule(async () => {
      loads += 1
      return { chunk: loads }
    })
    expect(await load()).toEqual({ chunk: 1 })
    expect(await load()).toEqual({ chunk: 1 })
    expect(loads).toBe(1)
  })

  test("a chunk that failed is asked for again on the next use, since a deploy or a lost network is temporary", async () => {
    let loads = 0
    const load = lazyModule(async () => {
      loads += 1
      if (loads === 1) throw new Error("Failed to fetch dynamically imported module")
      return "loaded"
    })
    await expect(load()).rejects.toThrow("Failed to fetch")
    expect(await load()).toBe("loaded")
    expect(loads).toBe(2)
  })
})
