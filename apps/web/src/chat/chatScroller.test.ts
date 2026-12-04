import { describe, expect, it } from "bun:test"
import { createRoot } from "solid-js"
import { createChatScroller } from "./chatScroller"

function fakeScroller(scrollHeight: number, clientHeight: number, scrollTop = scrollHeight - clientHeight) {
  const listeners = new Map<string, Set<(event: Event) => void>>()
  return {
    scrollHeight,
    clientHeight,
    scrollTop,
    addEventListener(type: string, fn: (event: Event) => void) {
      let set = listeners.get(type)
      if (!set) listeners.set(type, (set = new Set()))
      set.add(fn)
    },
    removeEventListener(type: string, fn: (event: Event) => void) {
      listeners.get(type)?.delete(fn)
    },
    emit(type: string, event: Partial<WheelEvent> = {}) {
      for (const fn of listeners.get(type) ?? []) fn({ type, ...event } as Event)
    },
  }
}

describe("createChatScroller", () => {
  it("pins synchronously to bottom when content grows while following", () => {
    createRoot((dispose) => {
      const node = fakeScroller(1000, 500, 500)
      const scroller = createChatScroller(() => "chat-1")
      const detach = scroller.attach(node as unknown as HTMLElement)
      node.scrollHeight = 1400
      scroller.onContentResize()
      expect(node.scrollTop).toBe(900)
      expect(scroller.following()).toBe(true)
      expect(scroller.scrolledUp()).toBe(false)
      detach()
      dispose()
    })
  })

  it("releases follow immediately on upward wheel and never yanks back on resize", () => {
    createRoot((dispose) => {
      const node = fakeScroller(2000, 500, 1500)
      const scroller = createChatScroller(() => "chat-2")
      const detach = scroller.attach(node as unknown as HTMLElement)
      node.emit("wheel", { deltaY: -40 })
      node.scrollTop = 1200
      scroller.onScroll()
      expect(scroller.following()).toBe(false)
      expect(scroller.scrolledUp()).toBe(true)
      node.scrollHeight = 2600
      scroller.onContentResize()
      expect(node.scrollTop).toBe(1200)
      detach()
      dispose()
    })
  })

  it("re-pins a scroll nobody asked for while following, as a run settles", () => {
    createRoot((dispose) => {
      const node = fakeScroller(2000, 500)
      const scroller = createChatScroller(() => "chat-4")
      const detach = scroller.attach(node as unknown as HTMLElement)
      node.scrollTop = 1465
      node.scrollHeight = 2294
      scroller.onScroll()
      expect(node.scrollTop).toBe(1794)
      expect(scroller.following()).toBe(true)
      expect(scroller.scrolledUp()).toBe(false)
      detach()
      dispose()
    })
  })

  it("releases follow on an upward navigation key", () => {
    createRoot((dispose) => {
      const node = fakeScroller(2000, 500)
      const scroller = createChatScroller(() => "chat-5")
      const detach = scroller.attach(node as unknown as HTMLElement)
      node.emit("keydown", { key: "PageUp" } as Partial<WheelEvent>)
      expect(scroller.following()).toBe(false)
      detach()
      dispose()
    })
  })

  it("clears scrolledUp immediately when within 48px of bottom", () => {
    createRoot((dispose) => {
      const node = fakeScroller(1000, 500, 300)
      const scroller = createChatScroller(() => "chat-3")
      const detach = scroller.attach(node as unknown as HTMLElement)
      // A press on the scrollbar gutter (the scroller itself) is a scroll; a press on a row inside it is not.
      node.emit("pointerdown", { target: node } as unknown as Partial<WheelEvent>)
      scroller.onScroll()
      expect(scroller.scrolledUp()).toBe(true)
      node.scrollTop = 470
      scroller.onScroll()
      expect(scroller.scrolledUp()).toBe(false)
      expect(scroller.following()).toBe(true)
      detach()
      dispose()
    })
  })
})
