// @vitest-environment happy-dom
import { expect, it, vi } from "vitest"

const backend = vi.hoisted(() => ({ subscribed: [] as unknown[] }))
vi.mock("~/backend/calls", () => ({
  callBackend: () => new Promise(() => {}),
  isBackendConnected: () => false,
  subscribeBackend: (tag: string, payload: () => unknown) => {
    backend.subscribed.push({ tag, payload: payload() })
    return () => {}
  },
}))

const { bootApp } = await import("./app-store")

it("subscribes to the thread in the address bar as soon as the app boots, before any screen opens it", () => {
  window.history.replaceState(null, "", "/c/chat_01ABCDEFGHJKMNPQRSTVWXYZ00")
  bootApp()
  expect(backend.subscribed).toContainEqual({ tag: "chat.subscribe", payload: { sessionId: "chat_01ABCDEFGHJKMNPQRSTVWXYZ00" } })
})
