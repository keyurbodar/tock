// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest"

const backend = vi.hoisted(() => ({ subscribes: [] as unknown[], cancelled: 0 }))
vi.mock("~/backend/calls", () => ({
  callBackend: () => new Promise(() => {}),
  isBackendConnected: () => true,
  subscribeBackend: (_tag: string, payload: () => unknown) => {
    backend.subscribes.push(payload())
    return () => void backend.cancelled++
  },
}))

const { bootApp, openThread } = await import("./app-store")

describe("the open chat after the network returns", () => {
  it("asks the backend for a fresh snapshot of the open chat, so live state missed while offline is restored", () => {
    bootApp()
    openThread("chat-open")
    const before = backend.subscribes.length
    window.dispatchEvent(new Event("online"))
    expect(backend.subscribes.slice(before)).toEqual([{ sessionId: "chat-open" }])
    expect(backend.cancelled).toBe(1)
  })
})
