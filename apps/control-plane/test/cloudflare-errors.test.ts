import { describe, expect, it } from "vitest"
import { classifyCloudflareError } from "../src/Cloudflare"

describe("classifyCloudflareError", () => {
  it("gives user faults a sentence and never leaks raw codes", () => {
    for (const raw of [
      "invalid_grant: token revoked",
      "[9109] Unauthorized to access requested resource",
      "[10000] Authentication error",
      "[10034] Please verify your email address",
      "[10036] Subdomain already taken",
      "[10037] Workers script limit reached",
      "[10063] Exceeded free tier quota",
    ]) {
      const error = classifyCloudflareError(raw)
      expect(error.fault).toBe("user")
      expect(error.message.length).toBeGreaterThan(15)
      expect(error.message).not.toMatch(/\[\d{4,5}\]/)
      expect(error.detail).toBe(raw)
    }
  })

  it("treats a Worker with another Durable Object class as the user's to resolve, never a delete", () => {
    for (const raw of [
      "[10064] Cannot apply new-class migration to class 'OwnerDO'",
      "[10061] Cannot create binding for class 'TockDO' that is not exported",
    ]) {
      const error = classifyCloudflareError(raw)
      expect(error.fault).toBe("user")
      expect(error.message).toContain("Rename or delete it")
    }
  })

  it("reports broken packages as platform faults without module names", () => {
    for (const raw of [
      '[10021] Uncaught Error: No such module "59c21a-djs.wasm". imported from "index.mjs"',
      "Missing module djs.wasm",
    ]) {
      const error = classifyCloudflareError(raw)
      expect(error.fault).toBe("platform")
      expect(error.message).not.toContain("djs.wasm")
      expect(error.message).not.toContain("[10021]")
    }
  })
})
