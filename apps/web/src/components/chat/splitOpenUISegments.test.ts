import { describe, expect, it } from "bun:test"
import { createBubbleArrivalRegistry, createIncrementalBlockSplitter, FOG_SPAN, fogSlices, playoutAt, playoutDone, splitOpenUISegments, splitPendingMarker, stepPlayout, type PlayoutState } from "./splitOpenUISegments"

describe("splitPendingMarker", () => {
  it("holds bare markdown openers and incomplete openui fence headers while streaming", () => {
    expect(splitPendingMarker("Intro line\n```")).toEqual({ visible: "Intro line\n", held: "```" })
    expect(splitPendingMarker("Intro line\n```open")).toEqual({ visible: "Intro line\n", held: "```open" })
    expect(splitPendingMarker("Intro line\n```openui")).toEqual({ visible: "Intro line\n", held: "```openui" })
    expect(splitPendingMarker("Intro line\n##")).toEqual({ visible: "Intro line\n", held: "##" })
    expect(splitPendingMarker("Intro line\n-")).toEqual({ visible: "Intro line\n", held: "-" })
    expect(splitPendingMarker("Intro line\n## Heading")).toEqual({ visible: "Intro line\n## Heading", held: "" })
  })
})

describe("splitOpenUISegments", () => {
  it("splits mixed prose + openui + prose into separate bubbles and frameless visuals", () => {
    const raw = [
      "Added both cities.",
      "",
      "```openui",
      'root = Card([h], "Hubs")',
      'h = HeroMetric("Tax", "€24,000")',
      "```",
      "",
      "Hand check: €120,000 × 20% = €24,000.",
    ].join("\n")

    expect(splitOpenUISegments(raw, false)).toEqual([
      { kind: "prose", text: "Added both cities." },
      { kind: "openui", code: 'root = Card([h], "Hubs")\nh = HeroMetric("Tax", "€24,000")', open: false },
      { kind: "prose", text: "Hand check: €120,000 × 20% = €24,000." },
    ])
  })

  it("holds partial ```openui fence openers during streaming with zero raw code flash", () => {
    expect(splitOpenUISegments("Intro text.\n\n```open", true)).toEqual([
      { kind: "prose", text: "Intro text." },
    ])
    expect(splitOpenUISegments("Intro text.\n\n```openui-", true)).toEqual([
      { kind: "prose", text: "Intro text." },
    ])
    expect(splitOpenUISegments("Intro text.\n\n``` openui", true)).toEqual([
      { kind: "prose", text: "Intro text." },
    ])
    expect(splitOpenUISegments("Intro text.\n\n   ```openui-lang", true)).toEqual([
      { kind: "prose", text: "Intro text." },
    ])
    expect(splitOpenUISegments("Intro text.\n\n`````openui\nroot = Card([h])\n````", true)).toEqual([
      { kind: "prose", text: "Intro text." },
      { kind: "openui", code: "root = Card([h])", open: true },
    ])
  })

  it("handles CRLF line endings cleanly", () => {
    const raw = "Intro.\r\n\r\n```openui\r\nroot = Card([h])\r\n```\r\n\r\nOutro."
    expect(splitOpenUISegments(raw, false)).toEqual([
      { kind: "prose", text: "Intro." },
      { kind: "openui", code: "root = Card([h])", open: false },
      { kind: "prose", text: "Outro." },
    ])
  })

  it("leaves regular code fences inside prose untouched", () => {
    const raw = "Run this:\n\n```ts\nconst x = 1\n```"
    expect(splitOpenUISegments(raw, false)).toEqual([{ kind: "prose", text: raw }])
  })
})

describe("createIncrementalBlockSplitter", () => {
  const stream = (text: string, step = 3) => {
    const splitter = createIncrementalBlockSplitter()
    const seen: (readonly string[])[] = []
    for (let end = step; end < text.length + step; end += step) seen.push(splitter.push(text.slice(0, end)))
    return { splitter, seen, last: seen.at(-1)! }
  }

  it("seals a block when the next one starts, and joins back to the text", () => {
    const text = "First paragraph.\n\nSecond paragraph.\n\nThird."
    const { last } = stream(text)
    expect(last).toEqual(["First paragraph.\n\n", "Second paragraph.\n\n", "Third."])
    expect(last.join("")).toBe(text)
  })

  it("never changes a sealed block, whatever arrives after it", () => {
    const text = "# Setup: `bun` **now**\n\nBody one.\n\n# Setup: `bun` **now**\n\n[ref]: https://example.com\n\n★ Insight ─────\ninside\n\nstill inside\n─────\n\nEnd.\n"
    const { seen } = stream(text, 1)
    for (let index = 1; index < seen.length; index++) {
      const before = seen[index - 1]!
      const after = seen[index]!
      expect(after.length).toBeGreaterThanOrEqual(before.length)
      expect(after.slice(0, before.length - 1)).toEqual(before.slice(0, -1))
    }
    expect(seen.at(-1)!.join("")).toBe(text)
    expect(seen.at(-1)).toContain("★ Insight ─────\ninside\n\nstill inside\n─────\n\n")
  })

  it("keeps fences, loose lists and raw HTML whole across blank lines", () => {
    expect(stream("```ts\nconst a = 1\n\nconst b = 2\n```\n\nAfter.\n").last).toEqual(["```ts\nconst a = 1\n\nconst b = 2\n```\n\n", "After.\n"])
    expect(stream("- one\n\n- two\n\n  more\n\nAfter.\n").last).toEqual(["- one\n\n- two\n\n  more\n\n", "After.\n"])
    expect(stream("<details>\n<summary>S</summary>\n\nHidden.\n\n</details>\n\nAfter.\n").last).toEqual(["<details>\n<summary>S</summary>\n\nHidden.\n\n</details>\n\n", "After.\n"])
  })

  it("does not start a block on a partial line that may still become a list marker", () => {
    const splitter = createIncrementalBlockSplitter()
    expect(splitter.push("- one\n\n2")).toEqual(["- one\n\n2"])
    expect(splitter.push("- one\n\n2. two\n")).toEqual(["- one\n\n2. two\n"])
  })

  it("starts over when the text stops extending what was sealed", () => {
    const splitter = createIncrementalBlockSplitter()
    splitter.push("One.\n\nTwo.\n")
    expect(splitter.generation()).toBe(0)
    expect(splitter.push("Rewritten.\n\nTwo.\n")).toEqual(["Rewritten.\n\n", "Two.\n"])
    expect(splitter.generation()).toBe(1)
  })
})

describe("stepPlayout", () => {
  const run = (state: PlayoutState, input: { total: number; ended: boolean; reduced?: boolean }, ms: number, frame = 16) => {
    let next = state
    for (let at = 0; at < ms; at += frame) next = stepPlayout(next, { reduced: false, ...input }, frame)
    return next
  }

  it("shows the first character with the frame that brings it", () => {
    expect(stepPlayout(playoutAt(0), { total: 40, ended: false, reduced: false }, 0).front).toBe(1)
  })

  it("paces by the backlog between 45 and 2200 characters a second", () => {
    const slow = stepPlayout(playoutAt(100), { total: 102, ended: false, reduced: false }, 1000)
    expect(slow.front).toBe(102)
    expect(stepPlayout(playoutAt(100), { total: 110, ended: false, reduced: false }, 100).front).toBeCloseTo(104.5)
    expect(stepPlayout(playoutAt(0), { total: 100_000, ended: false, reduced: false }, 100).front).toBeCloseTo(220)
    expect(stepPlayout(playoutAt(0), { total: 240, ended: false, reduced: false }, 16).front).toBeCloseTo(16)
  })

  it("only moves forward and keeps the fog zone behind the front", () => {
    let state = playoutAt(0)
    let total = 0
    for (let frame = 0; frame < 400; frame++) {
      if (frame < 200 && frame % 3 === 0) total += 11
      const next = stepPlayout(state, { total, ended: frame >= 200, reduced: false }, 16)
      expect(next.front).toBeGreaterThanOrEqual(state.front)
      expect(next.tail).toBeGreaterThanOrEqual(state.tail)
      expect(next.tail).toBeLessThanOrEqual(next.front)
      expect(next.front - next.tail).toBeLessThanOrEqual(FOG_SPAN)
      state = next
    }
    expect(playoutDone(state, total)).toBe(true)
  })

  it("drains and clears within 280ms of the stream ending, without cutting the reveal short", () => {
    const streaming = run(playoutAt(0), { total: 3000, ended: false }, 160)
    expect(streaming.front).toBeLessThan(3000)
    const justEnded = stepPlayout(streaming, { total: 3000, ended: true, reduced: false }, 16)
    expect(justEnded.front).toBeLessThan(3000)
    const done = run(streaming, { total: 3000, ended: true }, 296)
    expect(playoutDone(done, 3000)).toBe(true)
  })

  it("clears a paused stream's fog and holds the front until it has", () => {
    const caught = run(playoutAt(0), { total: 30, ended: false }, 1200)
    expect(caught.front).toBe(30)
    expect(caught.tail).toBe(30)
    const paused = run(playoutAt(0), { total: 30, ended: false }, 800)
    expect(paused.resolving).toBe(true)
    const held = stepPlayout(paused, { total: 90, ended: false, reduced: false }, 16)
    expect(held.front).toBe(30)
    expect(held.fog).toBeLessThan(paused.fog)
  })

  it("shows each received chunk at once under reduced motion", () => {
    const chunk = stepPlayout(playoutAt(10), { total: 400, ended: false, reduced: true }, 16)
    expect(chunk.front).toBe(400)
    expect(chunk.tail).toBe(10)
    expect(playoutDone(run(chunk, { total: 400, ended: false, reduced: true }, 220), 400)).toBe(true)
  })
})

describe("fogSlices", () => {
  it("returns settled text as the prefix and nothing past the front", () => {
    const value = "abcdefghijklmnopqrstuvwxyz0123456789"
    const cut = fogSlices(value, 0, 30, 6)
    expect(cut.prefix).toBe("abcdef")
    expect(cut.slots).toEqual(["ghijkl", "mnopqr", "stuvwx", "yz0123"])
    expect(cut.prefix + cut.slots.join("")).toBe(value.slice(0, 30))
  })

  it("gives a leaf only its share of the zone", () => {
    expect(fogSlices("hello", 100, 103, 80)).toEqual({ prefix: "", slots: ["", "", "", "hel"] })
    expect(fogSlices("hello", 100, 120, 96)).toEqual({ prefix: "", slots: ["he", "llo", "", ""] })
    expect(fogSlices("hello", 100, 90, 80)).toEqual({ prefix: "", slots: ["", "", "", ""] })
    expect(fogSlices("hello", 100, 200, 200)).toEqual({ prefix: "hello", slots: ["", "", "", ""] })
  })

  it("never splits a surrogate pair or an emoji sequence", () => {
    const value = "ab👍🏽cd"
    for (let front = 0; front <= value.length; front++) {
      const cut = fogSlices(value, 0, front, 0)
      for (const piece of [cut.prefix, ...cut.slots]) expect(piece).toBe(piece.toWellFormed())
    }
  })
})

describe("createBubbleArrivalRegistry", () => {
  it("pops an armed key once and never again", () => {
    const registry = createBubbleArrivalRegistry()
    registry.arm("send:1")
    expect(registry.claim("send:1")).toBe(true)
    expect(registry.claim("send:1")).toBe(false)
    registry.arm("send:1")
    expect(registry.claim("send:1")).toBe(false)
  })

  it("never pops what was not armed by a live arrival", () => {
    const registry = createBubbleArrivalRegistry()
    expect(registry.claim("send:hydrated")).toBe(false)
    registry.consume("recv:loaded")
    registry.arm("recv:loaded")
    expect(registry.claim("recv:loaded")).toBe(false)
  })

  it("spends the pop without playing it while the shell holds still", () => {
    const registry = createBubbleArrivalRegistry()
    registry.arm("send:2")
    expect(registry.claim("send:2", true)).toBe(false)
    expect(registry.consumed("send:2")).toBe(true)
  })

  it("keeps a bounded LRU of consumed keys", () => {
    const registry = createBubbleArrivalRegistry(1000)
    for (let index = 0; index < 1200; index++) registry.consume(`k${index}`)
    expect(registry.size()).toBe(1000)
    expect(registry.consumed("k0")).toBe(false)
    expect(registry.consumed("k1199")).toBe(true)
  })
})
