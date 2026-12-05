import { describe, expect, it } from "bun:test"
import { splitOpenUISegments, splitPendingMarker } from "./splitOpenUISegments"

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
