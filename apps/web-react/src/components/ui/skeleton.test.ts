// @vitest-environment happy-dom
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Skeleton } from "./skeleton"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

let root: Root
let host: HTMLDivElement

const Routine = ({ data }: { readonly data: string | null }) =>
  Skeleton({ data, sample: "Morning briefing", label: "Loading routine", children: (name: string) => createElement("p", null, name) })
const view = (data: string | null) => createElement(Routine, { data })

beforeEach(() => {
  vi.useFakeTimers()
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const frame = () => host.firstElementChild as HTMLElement

describe("the loading skeleton", () => {
  it("holds its place unseen for a moment, so a load that beats it never shows a skeleton", () => {
    act(() => root.render(view(null)))
    expect(frame().dataset.skeleton).toBe("hold")
    expect(frame().getAttribute("aria-busy")).toBe("true")
    act(() => root.render(view("Inbox triage")))
    expect(frame().dataset.skeleton).toBeUndefined()
    expect(host.textContent).toBe("Inbox triage")
  })

  it("then draws the real component from the sample, without its ink, and says what loads", () => {
    act(() => root.render(view(null)))
    act(() => vi.advanceTimersByTime(150))
    expect(frame().dataset.skeleton).toBe("on")
    expect(frame().querySelector("[inert]")?.textContent).toBe("Morning briefing")
    expect(frame().querySelector(".sr-only")?.textContent).toBe("Loading routine")
  })

  it("shows the data once it lands, with nothing of the sample left", () => {
    act(() => root.render(view(null)))
    act(() => vi.advanceTimersByTime(150))
    act(() => root.render(view("Inbox triage")))
    expect(host.textContent).toBe("Inbox triage")
    expect(frame().getAttribute("aria-busy")).toBeNull()
    expect(frame().querySelector("[inert]")).toBeNull()
  })
})
