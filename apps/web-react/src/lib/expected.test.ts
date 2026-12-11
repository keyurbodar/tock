import { afterEach, describe, expect, it, vi } from "vitest"
import { isDomException, isFetchFailure, isRequestError, reportAndNull, unless } from "./expected"
import { RequestError } from "~/backend/connection-model"

afterEach(() => vi.unstubAllGlobals())

describe("unless", () => {
  it("drops an expected failure and rethrows anything else", () => {
    const handler = unless(isFetchFailure)
    expect(handler(new TypeError("offline"))).toBeUndefined()
    const bug = new Error("bug")
    expect(() => handler(bug)).toThrow(bug)
  })
})

describe("failure predicates", () => {
  it("recognises a fetch network failure", () => {
    expect(isFetchFailure(new TypeError("Failed to fetch"))).toBe(true)
    expect(isFetchFailure(new Error("Failed to fetch"))).toBe(false)
  })

  it("recognises a browser API refusal", () => {
    expect(isDomException(new DOMException("denied", "NotAllowedError"))).toBe(true)
    expect(isDomException(new Error("denied"))).toBe(false)
  })

  it("recognises a backend request error", () => {
    expect(isRequestError(new RequestError({ code: "unauthorized", message: "no" }))).toBe(true)
    expect(isRequestError(new Error("no"))).toBe(false)
  })
})

describe("reportAndNull", () => {
  it("reports the failure and answers null", () => {
    const report = vi.fn()
    vi.stubGlobal("reportError", report)
    const error = new Error("missing size")
    expect(reportAndNull(error)).toBeNull()
    expect(report).toHaveBeenCalledWith(error)
  })
})
