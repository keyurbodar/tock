import { describe, expect, it } from "vitest"
import {
  initialOlderSettledPages,
  isListedSettledThread,
  nextOlderSettledFrontier,
  OLDER_SETTLED_PAGE_SIZE,
  settledShelfFrontier,
  sortSettledThreads,
  unloadedOlderSettledCount,
  wantedOlderSettledPages,
  type OlderSettledPages,
} from "./olderSettledThreads"

const DAY = 24 * 60 * 60 * 1000
const older = { before: 50 * DAY, count: 3 }
const row = (id: string, settledDay?: number) => ({ id, meta: { archived: settledDay !== undefined, settledAt: settledDay === undefined ? null : settledDay * DAY } })
const pages = (frontier: OlderSettledPages["frontier"], status: OlderSettledPages["status"] = "ready", requested = 1): OlderSettledPages => ({ requested, frontier, status })

describe("settled shelf listing", () => {
  it("lists rows at or above the frontier still loading", () => {
    // No page yet: the cut is the frontier, so only rows newer than it list.
    const one = settledShelfFrontier(older, initialOlderSettledPages(older))
    expect(isListedSettledThread(row("recent", 60), one)).toBe(true)
    expect(isListedSettledThread(row("old", 30), one)).toBe(false)
    // A row that became older inside the loaded range lists at its place.
    const loaded = settledShelfFrontier(older, pages({ settledAt: 20 * DAY }))
    expect(isListedSettledThread(row("old", 30), loaded)).toBe(true)
    expect(isListedSettledThread(row("older", 10), loaded)).toBe(false)
    // All loaded, or a list that keeps every settled chat: everything lists.
    expect(settledShelfFrontier(older, pages(null))).toBeNull()
    expect(settledShelfFrontier(null, pages(null))).toBeNull()
    // A failed read holds nothing back.
    expect(settledShelfFrontier(older, pages({ settledAt: 40 * DAY }, "failed"))).toBeNull()
  })

  it("follows the server's id order on a settle-time tie", () => {
    const frontier = { settledAt: 30 * DAY, threadId: "m" }
    expect(isListedSettledThread(row("a", 30), frontier)).toBe(true)
    expect(isListedSettledThread(row("z", 30), frontier)).toBe(false)
  })
})

it("counts older chats the client does not hold, once", () => {
  expect(unloadedOlderSettledCount(older, [row("paged-old", 20), row("other-old", 10), row("recent", 60), row("active")])).toBe(1)
  expect(unloadedOlderSettledCount(older, [row("a", 1), row("b", 2), row("c", 3), row("d", 4)])).toBe(0)
  expect(unloadedOlderSettledCount(null, [])).toBe(0)
})

describe("wantedOlderSettledPages", () => {
  const full = (settledAt: number) => pages({ settledAt, threadId: "t" })

  it("reads the next page while the shelf lists fewer rows than it shows", () => {
    expect(wantedOlderSettledPages({ older, pages: full(40 * DAY), listedCount: 9, visibleCount: 10 })).toBe(2)
    expect(wantedOlderSettledPages({ older, pages: initialOlderSettledPages(older), listedCount: 0, visibleCount: 10 })).toBe(1)
  })

  it("waits for pending pages and stops at a short page or a closed shelf", () => {
    expect(wantedOlderSettledPages({ older, pages: { ...full(40 * DAY), status: "pending" }, listedCount: 0, visibleCount: 10 })).toBe(1)
    expect(wantedOlderSettledPages({ older, pages: pages(null), listedCount: 3, visibleCount: 10 })).toBe(1)
    expect(wantedOlderSettledPages({ older, pages: full(40 * DAY), listedCount: 10, visibleCount: 10 })).toBe(1)
    expect(wantedOlderSettledPages({ older, pages: full(40 * DAY), listedCount: 0, visibleCount: 0 })).toBe(1)
  })
})

it("moves the frontier to a full page's last row and ends at a short page", () => {
  const page = Array.from({ length: OLDER_SETTLED_PAGE_SIZE }, (_, index) => row(`t${index}`, 40 - index / 100))
  expect(nextOlderSettledFrontier(page)).toEqual({ settledAt: page.at(-1)!.meta.settledAt, threadId: page.at(-1)!.id })
  expect(nextOlderSettledFrontier(page.slice(1))).toBeNull()
})

it("sorts settled chats newest settle first, ties by id as the server pages them", () => {
  const sorted = sortSettledThreads([row("b", 10), row("c", 30), row("a", 10), { id: "d", updatedAt: 20 * DAY, meta: { archived: true, settledAt: null } }])
  expect(sorted.map((item) => item.id)).toEqual(["c", "d", "a", "b"])
})
