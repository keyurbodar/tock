import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { createRoot } from "solid-js"
import { createChatScroller } from "./chatScroller"

type Listener = (event: Event) => void

function fakeTarget() {
  const listeners = new Map<string, Set<Listener>>()
  return {
    addEventListener(type: string, fn: Listener) {
      let set = listeners.get(type)
      if (!set) listeners.set(type, (set = new Set()))
      set.add(fn)
    },
    removeEventListener(type: string, fn: Listener) {
      listeners.get(type)?.delete(fn)
    },
    emit(type: string, event: object = {}) {
      for (const fn of listeners.get(type) ?? []) fn({ type, ...event } as Event)
    },
  }
}

/** A scroll area as ui-sdk builds it: a root holding the viewport and, beside it, the scrollbar with its thumb. */
function fakeScrollArea(scrollHeight: number, clientHeight: number, scrollTop = scrollHeight - clientHeight) {
  const root = fakeTarget()
  let reads = 0
  const viewport = {
    ...fakeTarget(),
    parentElement: root,
    style: {} as Record<string, string>,
    clientHeight,
    scrollTop,
    height: scrollHeight,
    get scrollHeight() {
      reads++
      return this.height
    },
    set scrollHeight(value: number) {
      this.height = value
    },
    get layoutReads() {
      return reads
    },
  }
  const within = (slot: string) => ({ closest: (selector: string) => (selector.includes(`[data-slot="${slot}"]`) ? {} : null) })
  /** A nested scroller inside a row, as a tool's output is: it opts in with data-scrollable. */
  const nested = (nestedTop: number) => ({ hasAttribute: (name: string) => name === "data-scrollable", scrollTop: nestedTop, parentElement: viewport })
  return { root, viewport, thumb: within("scroll-area-thumb"), row: { closest: () => null }, nested }
}

const mount = (area: ReturnType<typeof fakeScrollArea>, id: string) => {
  const scroller = createChatScroller(() => id)
  const detach = scroller.attach(area.viewport as unknown as HTMLElement)
  return { scroller, detach }
}

/** The page's frames and its window listeners, run by hand. */
let frames: ((now: number) => void)[] = []
const page = fakeTarget()
const original = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame, add: globalThis.addEventListener, remove: globalThis.removeEventListener, style: globalThis.getComputedStyle, document: globalThis.document }
const runFrame = (now = performance.now()) => {
  const due = frames
  frames = []
  for (const frame of due) frame(now)
}
beforeEach(() => {
  frames = []
  globalThis.requestAnimationFrame = (fn) => frames.push(fn)
  globalThis.cancelAnimationFrame = (id) => void (frames[id - 1] = () => {})
  globalThis.addEventListener = page.addEventListener as typeof globalThis.addEventListener
  globalThis.removeEventListener = page.removeEventListener as typeof globalThis.removeEventListener
  // The glide reads its duration from a design token; with none set it takes the built-in speed.
  globalThis.getComputedStyle = (() => ({ getPropertyValue: () => "" })) as unknown as typeof globalThis.getComputedStyle
  globalThis.document = {} as Document
})
afterEach(() => {
  globalThis.requestAnimationFrame = original.raf
  globalThis.cancelAnimationFrame = original.caf
  globalThis.addEventListener = original.add
  globalThis.removeEventListener = original.remove
  globalThis.getComputedStyle = original.style
  globalThis.document = original.document
})

describe("createChatScroller", () => {
  it("pins to the end when content grows while following", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(1000, 500, 500)
      const { scroller, detach } = mount(area, "chat-1")
      area.viewport.scrollHeight = 1400
      scroller.onContentResize()
      expect(area.viewport.scrollTop).toBe(900)
      expect(scroller.mode()).toBe("following")
      expect(scroller.scrolledUp()).toBe(false)
      detach()
      dispose()
    })
  })

  it("releases follow on an upward wheel and never pulls the reader back on resize", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500, 1500)
      const { scroller, detach } = mount(area, "chat-2")
      area.viewport.emit("wheel", { deltaY: -40 })
      area.viewport.scrollTop = 1200
      scroller.onScroll()
      expect(scroller.mode()).toBe("free")
      expect(scroller.scrolledUp()).toBe(true)
      area.viewport.scrollHeight = 2600
      scroller.onContentResize()
      expect(area.viewport.scrollTop).toBe(1200)
      detach()
      dispose()
    })
  })

  it("keeps following through wheel noise, a pinch zoom and a downward wheel", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500)
      const { scroller, detach } = mount(area, "chat-wheel")
      area.viewport.emit("wheel", { deltaY: -3 })
      area.viewport.emit("wheel", { deltaY: -120, ctrlKey: true })
      area.viewport.emit("wheel", { deltaY: 80 })
      expect(scroller.mode()).toBe("following")
      detach()
      dispose()
    })
  })

  it("leaves an upward wheel to a nested scroller that can still scroll up", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500)
      const { scroller, detach } = mount(area, "chat-nested")
      area.viewport.emit("wheel", { deltaY: -60, target: area.nested(120) })
      expect(scroller.mode()).toBe("following")
      // At its own top the nested scroller has nothing left to scroll, so the wheel moves the chat.
      area.viewport.emit("wheel", { deltaY: -60, target: area.nested(0) })
      expect(scroller.mode()).toBe("free")
      detach()
      dispose()
    })
  })

  it("keeps following on a tap and releases on an upward touch drag", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500)
      const { scroller, detach } = mount(area, "chat-touch")
      area.viewport.emit("touchstart", { touches: [{ clientY: 300 }] })
      area.viewport.emit("touchmove", { touches: [{ clientY: 304 }] })
      area.viewport.emit("touchend")
      expect(scroller.mode()).toBe("following")
      // Dragging toward the end keeps the end.
      area.viewport.emit("touchstart", { touches: [{ clientY: 300 }] })
      area.viewport.emit("touchmove", { touches: [{ clientY: 240 }] })
      area.viewport.emit("touchend")
      expect(scroller.mode()).toBe("following")
      area.viewport.emit("touchstart", { touches: [{ clientY: 300 }] })
      area.viewport.emit("touchmove", { touches: [{ clientY: 309 }] })
      expect(scroller.mode()).toBe("free")
      detach()
      dispose()
    })
  })

  it("re-pins a scroll nobody asked for while following, as a run settles", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500)
      const { scroller, detach } = mount(area, "chat-4")
      area.viewport.scrollTop = 1465
      area.viewport.scrollHeight = 2294
      scroller.onScroll()
      expect(area.viewport.scrollTop).toBe(1794)
      expect(scroller.mode()).toBe("following")
      expect(scroller.scrolledUp()).toBe(false)
      detach()
      dispose()
    })
  })

  it("drops the echo of its own write without reading layout", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(1000, 500, 500)
      const { scroller, detach } = mount(area, "chat-flight")
      area.viewport.scrollHeight = 1400
      scroller.onContentResize()
      const reads = area.viewport.layoutReads
      // The scroll event the pin caused.
      scroller.onScroll()
      expect(area.viewport.layoutReads).toBe(reads)
      expect(scroller.mode()).toBe("following")
      // A write that moved nothing causes no event: the next frame ends the flight, so a real scroll is read again.
      scroller.onContentResize()
      runFrame()
      area.viewport.scrollTop = 700
      scroller.onScroll()
      expect(area.viewport.scrollTop).toBe(900)
      detach()
      dispose()
    })
  })

  it("lets the reader drag the scrollbar thumb, a sibling of the viewport, without a pin fighting it", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500)
      const { scroller, detach } = mount(area, "chat-thumb")
      // A press on a row is not a scroll.
      area.root.emit("pointerdown", { target: area.row })
      area.viewport.scrollHeight = 2100
      scroller.onContentResize()
      expect(area.viewport.scrollTop).toBe(1600)
      scroller.onScroll()

      area.root.emit("pointerdown", { target: area.thumb })
      area.viewport.scrollTop = 900
      scroller.onScroll()
      expect(scroller.mode()).toBe("free")
      area.viewport.scrollHeight = 2400
      scroller.onContentResize()
      expect(area.viewport.scrollTop).toBe(900)

      // Dragged back to the end, following resumes; released, growth pins again.
      area.viewport.scrollTop = 1890
      scroller.onScroll()
      expect(scroller.mode()).toBe("following")
      scroller.onContentResize()
      expect(area.viewport.scrollTop).toBe(1890)
      page.emit("pointerup")
      area.viewport.scrollHeight = 2500
      scroller.onContentResize()
      expect(area.viewport.scrollTop).toBe(2000)
      detach()
      dispose()
    })
  })

  it("ends a thumb drag whose pointerup was lost", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500)
      const { scroller, detach } = mount(area, "chat-dropped")
      area.root.emit("pointerdown", { target: area.thumb })
      page.emit("pointermove", { buttons: 1 })
      area.viewport.scrollHeight = 2200
      scroller.onContentResize()
      expect(area.viewport.scrollTop).toBe(1500)
      page.emit("pointermove", { buttons: 0 })
      scroller.onContentResize()
      expect(area.viewport.scrollTop).toBe(1700)
      detach()
      dispose()
    })
  })

  it("releases follow on an upward navigation key", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500)
      const { scroller, detach } = mount(area, "chat-5")
      area.viewport.emit("keydown", { key: "PageUp" })
      expect(scroller.mode()).toBe("free")
      detach()
      dispose()
    })
  })

  it("glides to an end that moves while it runs, then follows", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500, 1300)
      const { scroller, detach } = mount(area, "chat-glide")
      scroller.releaseFollow()
      scroller.fastScrollToBottom()
      expect(scroller.mode()).toBe("gliding")
      expect(scroller.gliding()).toBe(true)
      runFrame(performance.now() + 30)
      expect(area.viewport.scrollTop).toBeGreaterThan(1300)
      expect(area.viewport.scrollTop).toBeLessThan(1500)
      area.viewport.scrollHeight = 2300
      runFrame(performance.now() + 5000)
      expect(area.viewport.scrollTop).toBe(1800)
      expect(scroller.mode()).toBe("following")
      expect(scroller.gliding()).toBe(false)
      detach()
      dispose()
    })
  })

  it("cancels a glide when the reader presses the transcript", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500, 1300)
      const { scroller, detach } = mount(area, "chat-cancel")
      scroller.releaseFollow()
      scroller.fastScrollToBottom()
      area.viewport.emit("pointerdown")
      runFrame(performance.now() + 5000)
      expect(area.viewport.scrollTop).toBe(1300)
      expect(scroller.mode()).toBe("free")
      detach()
      dispose()
    })
  })

  it("lets the browser anchor the scroll only while the reader is paused", () => {
    createRoot((dispose) => {
      const area = fakeScrollArea(2000, 500)
      const { scroller, detach } = mount(area, "chat-anchor")
      expect(area.viewport.style.overflowAnchor).toBe("none")
      scroller.releaseFollow()
      expect(area.viewport.style.overflowAnchor).toBe("auto")
      scroller.pinToEnd()
      expect(area.viewport.style.overflowAnchor).toBe("none")
      detach()
      dispose()
    })
  })
})
