/// <reference types="bun" />
import { beforeEach, describe, expect, it } from "bun:test"
import { extractOpenUITitle, parseOpenUI } from "./parser"
import { formatSessionVisualContext, useVisualStore } from "./visual-store"

describe("parseOpenUI — JSON & OpenUI Lang DSL", () => {
  it("parses a complete JSON spec covering all core OpenUI node types", () => {
    const spec = JSON.stringify({
      $state: { $regime: "ifici", $tab: "overview" },
      type: "Card",
      title: "Q4 Growth Snapshot",
      subtitle: "Live metrics",
      badge: "Verified",
      tone: "good",
      children: [
        {
          type: "Grid",
          columns: 2,
          children: [
            { type: "Metric", label: "ARR", value: "$1.4M", delta: "+18%", tone: "good", sparkline: [10, 12, 15, 18] },
            { type: "Badge", label: "On track", tone: "good" },
          ],
        },
        {
          type: "Stack",
          direction: "horizontal",
          wrap: true,
          children: [
            { type: "Button", label: "Deep dive", emphasis: "primary", action: { kind: "send", message: "Break down ARR" } },
            { type: "Button", label: "Docs", emphasis: "quiet", action: { kind: "link", url: "https://example.com" } },
          ],
        },
        {
          type: "Table",
          title: "Regions",
          searchable: true,
          columns: [{ label: "Region" }, { label: "Revenue", align: "end" }],
          rows: [["EMEA", "$640k"], ["NA", "$760k"]],
        },
        {
          type: "BarChart",
          title: "Monthly Revenue",
          labels: ["Oct", "Nov", "Dec"],
          series: [{ name: "Actual", values: [400, 460, 540] }],
          unit: "k",
        },
        {
          type: "LineChart",
          title: "Retention",
          labels: ["M1", "M2", "M3"],
          series: [{ name: "Cohort", values: [100, 94, 91] }],
          area: true,
        },
        {
          type: "PieChart",
          title: "Mix",
          labels: ["Self-serve", "Enterprise"],
          values: [62, 38],
          donut: true,
        },
        { type: "Callout", title: "Note", text: "Includes **annual** prepayments.", tone: "accent" },
        {
          type: "Steps",
          title: "Rollout",
          items: [
            { label: "Seed data", state: "done" },
            { label: "Canary", state: "active", detail: "10% traffic" },
          ],
        },
        {
          type: "Checklist",
          title: "Launch gate",
          items: [
            { id: "c1", label: "Run smoke suite", checked: true },
            { id: "c2", label: "Tag release", checked: false },
          ],
        },
        {
          type: "Form",
          title: "Target adjustment",
          submitLabel: "Apply",
          fields: [
            { name: "quarter", label: "Quarter", kind: "select", options: ["Q1", "Q2"] },
            { name: "notify", label: "Notify team", kind: "toggle", defaultValue: true },
          ],
        },
        { type: "Text", text: "Summary footer", role: "subtle" },
        {
          type: "Tabs",
          defaultTab: "a",
          items: [
            { id: "a", label: "Summary", children: [{ type: "Text", text: "Tab A" }] },
            { id: "b", label: "Details", badge: "2", children: [{ type: "Divider", label: "End" }] },
          ],
        },
      ],
    })

    const res = parseOpenUI(spec)
    expect(res.partial).toBe(false)
    expect(res.errors).toEqual([])
    expect(res.stateDefaults).toEqual({ $regime: "ifici", $tab: "overview" })
    expect(res.root?.type).toBe("Card")
    expect(extractOpenUITitle(res.root)).toBe("Q4 Growth Snapshot")

    if (res.root?.type === "Card") {
      expect(res.root.children.map((c) => c.type)).toEqual([
        "Grid",
        "Stack",
        "Table",
        "BarChart",
        "LineChart",
        "PieChart",
        "Callout",
        "Steps",
        "Checklist",
        "Form",
        "Text",
        "Tabs",
      ])
    }
  })

  it("parses line-based OpenUI Lang with $state, forward references, and actions", () => {
    const dsl = `
      $regime = "nhr"
      root = Card([hdr, kpis, chart, cta], title: "Lisbon Tax Comparison")
      hdr = Text("Compare 2026 rates", "subtle")
      kpis = Grid([m1, m2], 2)
      m1 = Metric("Effective Rate", "20%", "-4%", "good")
      m2 = Metric("Social Security", "11%", tone: "neutral")
      chart = Chart("line", ["Y1", "Y2", "Y3"], [Series("Net", [72, 76, 81])], unit: "k€")
      cta = Button("Recalculate with IFICI", @ToAssistant("Recalculate using IFICI"), "primary")
    `
    const res = parseOpenUI(dsl)
    expect(res.partial).toBe(false)
    expect(res.stateDefaults).toEqual({ $regime: "nhr" })
    expect(res.root?.type).toBe("Card")
    if (res.root?.type === "Card") {
      expect(res.root.title).toBe("Lisbon Tax Comparison")
      expect(res.root.children.map((c) => c.type)).toEqual(["Text", "Grid", "LineChart", "Button"])
      const btn = res.root.children[3]
      expect(btn?.type).toBe("Button")
      if (btn?.type === "Button") {
        expect(btn.action).toEqual({ kind: "send", message: "Recalculate using IFICI" })
      }
    }
  })

  it("tolerates half-streamed JSON blocks without throwing", () => {
    const partialJson = `{
      "type": "Card",
      "title": "Streaming Metrics",
      "children": [
        { "type": "Metric", "label": "Latency", "value": "42ms" },
        { "type": "Text", "text": "Still writing this sente`

    const res = parseOpenUI(partialJson)
    expect(res.partial).toBe(true)
    expect(res.root?.type).toBe("Card")
    if (res.root?.type === "Card") {
      expect(res.root.title).toBe("Streaming Metrics")
      expect(res.root.children.length).toBe(2)
      expect(res.root.children[0]?.type).toBe("Metric")
      expect(res.root.children[1]?.type).toBe("Text")
    }
  })

  it("tolerates half-streamed OpenUI Lang with unresolved forward references and unclosed calls", () => {
    const streamingDsl = `
      root = Card([m1, m2], title: "Live Build")
      m1 = Metric("Passed", "142", tone: "good")
      m2 = Metric("Pending", "1`

    const res = parseOpenUI(streamingDsl)
    expect(res.partial).toBe(true)
    expect(res.root?.type).toBe("Card")
    if (res.root?.type === "Card") {
      expect(res.root.children.length).toBe(2)
    }

    // Before m2 is even started
    const earlyDsl = `
      root = Card([m1, m2], title: "Live Build")
      m1 = Metric("Passed", "142")`
    const early = parseOpenUI(earlyDsl)
    expect(early.partial).toBe(true)
    expect(early.root?.type).toBe("Card")
    if (early.root?.type === "Card") {
      expect(early.root.children.length).toBe(1)
    }
  })

  it("handles cyclic references, fences, and empty input safely", () => {
    expect(parseOpenUI("").root).toBeNull()
    expect(parseOpenUI("   \n  ").root).toBeNull()

    const fenced = "```openui\n{\"type\":\"Badge\",\"label\":\"Ready\",\"tone\":\"good\"}\n```"
    const fencedRes = parseOpenUI(fenced)
    expect(fencedRes.root?.type).toBe("Badge")

    const cyclic = `
      root = Stack([a])
      a = Stack([root])
    `
    const cyclicRes = parseOpenUI(cyclic)
    expect(cyclicRes.root?.type).toBe("Stack")
    expect(cyclicRes.errors.length).toBeGreaterThan(0)
  })
})

describe("useVisualStore & formatSessionVisualContext", () => {
  beforeEach(() => {
    useVisualStore.getState().resetAll()
  })

  it("formats user-modified $state, form inputs, tabs, and checklist progress per session", () => {
    const sid = "sess-tax"
    expect(formatSessionVisualContext(sid)).toBeUndefined()

    const store = useVisualStore.getState()
    store.setCardValue(sid, "card-1", "Lisbon Tax Comparison", "$regime", "ifici")
    store.setCardValue(sid, "card-1", "Lisbon Tax Comparison", "tab:main", "breakdown")
    store.setChecklistProgress(sid, "card-1", "Lisbon Tax Comparison", "Move checklist", 2, 3)

    const formatted = formatSessionVisualContext(sid)
    expect(formatted).toContain("Lisbon Tax Comparison")
    expect(formatted).toContain('$regime="ifici"')
    expect(formatted).toContain('tab:main="breakdown"')
    expect(formatted).toContain("Move checklist: 2/3 done")

    // Unrelated sessions stay isolated
    expect(formatSessionVisualContext("sess-other")).toBeUndefined()
  })

  it("clears a card cleanly when state is emptied and sanitizes unsafe characters", () => {
    const sid = "sess-sanitize"
    const store = useVisualStore.getState()
    store.setCardState(sid, "card-2", "Snapshot <script>\n", { $selected: "basehub\t<ok>" })

    const formatted = formatSessionVisualContext(sid)
    expect(formatted).toBeDefined()
    expect(formatted).not.toContain("<")
    expect(formatted).not.toContain(">")
    expect(formatted).toContain("Snapshot script")
    expect(formatted).toContain('$selected="basehub ok"')

    store.setCardState(sid, "card-2", "Snapshot", {})
    expect(formatSessionVisualContext(sid)).toBeUndefined()
  })
})
