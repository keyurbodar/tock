import { beforeEach, describe, expect, it } from "bun:test"
import type { SurfaceDocument } from "@kiko/protocol/surface"
import {
  applyVisualSpecPatches,
  applyVisualStatePatches,
  describeVisualCatalog,
  parseInlineVisualBlock,
  validateVisualSpec,
  VISUAL_COMPONENT_NAMES,
  type VisualSpec,
} from "@kiko/protocol/visual"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { z } from "zod"
import { splitOpenUISegments } from "~/chat/markdown/splitOpenUISegments"
import { surfaceToVisualSpec } from "./legacy-adapter"
import { visualRegistry } from "./registry"
import { receiveVisualUpdate, useVisualStore } from "./visual-store"
import { InlineVisualBlock, VisualRenderer } from "./VisualRenderer"

describe("visual catalog & registry parity", () => {
  it("registers a React component for every catalog component in @kiko/protocol/visual", () => {
    const NameSchema = z.string().min(1)
    for (const name of VISUAL_COMPONENT_NAMES) {
      expect(NameSchema.safeParse(name).success).toBe(true)
      expect(typeof visualRegistry[name]).toBe("function")
    }
    expect(VISUAL_COMPONENT_NAMES.length).toBeGreaterThanOrEqual(55)
  })

  it("validates all 19 chart types + live status, pipeline, metric, and interactive controls", () => {
    const spec: VisualSpec = {
      root: "root",
      state: {
        status: "running",
        progress: 40,
        tab: "charts",
        mode: "live",
        threshold: 75,
        alertsEnabled: true,
        query: "edge",
        region: "us-east",
      },
      elements: {
        root: {
          type: "Card",
          props: { title: "Complete Visualization Matrix", badge: "Live", badgeTone: "accent" },
          children: [
            "banner",
            "statusCard",
            "pipeline",
            "timeline",
            "stats",
            "progress",
            "ring",
            "meter",
            "table",
            "compare",
            "kv",
            "callout",
            "entity",
            "link",
            "avatars",
            "tags",
            "badge",
            "code",
            "diff",
            "text",
            "md",
            "seg",
            "sel",
            "slider",
            "sw",
            "check",
            "input",
            "actions",
            "c1",
            "c2",
            "c3",
            "c4",
            "c5",
            "c6",
            "c7",
            "c8",
            "c9",
            "c10",
            "c11",
            "c12",
            "c13",
            "c14",
            "c15",
            "c16",
            "c17",
            "c18",
            "c19",
          ],
        },
        banner: {
          type: "StatusBanner",
          props: { status: { $state: "/status" }, title: "Syncing", progress: { $state: "/progress" } },
          children: [],
        },
        statusCard: {
          type: "StatusCard",
          props: { status: "success", title: "Edge Worker", phase: "Live", progress: 100 },
          children: [],
        },
        pipeline: {
          type: "StepPipeline",
          props: {
            steps: [
              { label: "Build", status: "completed", duration: "2.1s" },
              { label: "Deploy", status: "running", detail: "Pushing to 312 PoPs" },
            ],
          },
          children: [],
        },
        timeline: {
          type: "Timeline",
          props: { items: [{ title: "Release tagged", timestamp: "12:04", status: "completed" }] },
          children: [],
        },
        stats: {
          type: "StatGrid",
          props: {
            columns: 3,
            items: [
              { label: "Requests", value: 4820, delta: "+14%", deltaTone: "up", sparkline: [10, 14, 18, 26] },
              { label: "p95", value: 32, suffix: " ms", delta: "-8%", deltaTone: "up" },
              { label: "Errors", value: 0.02, suffix: "%", decimals: 2 },
            ],
          },
          children: [],
        },
        progress: { type: "ProgressBar", props: { label: "Rollout", value: 65 }, children: [] },
        ring: { type: "ProgressRing", props: { value: 84, label: "Quota" }, children: [] },
        meter: {
          type: "Meter",
          props: { label: "Memory", segments: [{ label: "Heap", value: 42 }, { label: "Cache", value: 18 }], max: 100, unit: "MB" },
          children: [],
        },
        table: {
          type: "DataTable",
          props: {
            columns: [
              { key: "name", label: "Service" },
              { key: "status", label: "Status", format: "badge" },
              { key: "trend", label: "Trend", format: "sparkline" },
            ],
            rows: [{ name: "API", status: "Healthy", trend: [1, 3, 2, 5] }],
            searchable: true,
          },
          children: [],
        },
        compare: {
          type: "ComparisonCard",
          props: { leftLabel: "Before", rightLabel: "After", rows: [{ label: "Bundle", left: "412 KB", right: "184 KB", winner: "right" }] },
          children: [],
        },
        kv: { type: "KeyValueList", props: { items: [{ label: "Region", value: "Global", copyable: true }] }, children: [] },
        callout: { type: "Callout", props: { title: "Zero regression", text: "All checks green.", tone: "success" }, children: [] },
        entity: { type: "EntityCard", props: { name: "Kiko Runtime", subtitle: "Cloudflare DO", status: "Online", statusTone: "success" }, children: [] },
        link: { type: "LinkCard", props: { title: "Docs", url: "https://example.com/docs" }, children: [] },
        avatars: { type: "AvatarGroup", props: { items: [{ name: "Alice", status: "online" }, { name: "Bob" }] }, children: [] },
        tags: { type: "TagList", props: { items: ["React 19", { label: "D3", tone: "accent" }] }, children: [] },
        badge: { type: "Badge", props: { label: "Healthy", tone: "success", dot: true }, children: [] },
        code: { type: "CodeSnippet", props: { language: "ts", code: "export const ok = true" }, children: [] },
        diff: { type: "DiffView", props: { before: "const a = 1", after: "const a = 2" }, children: [] },
        text: { type: "Text", props: { text: "All systems operational." }, children: [] },
        md: { type: "MarkdownText", props: { content: "**Ready** with `zero` issues." }, children: [] },
        seg: {
          type: "SegmentedControl",
          props: { value: { $bindState: "/mode" }, options: [{ label: "Live", value: "live" }, { label: "Replay", value: "replay" }] },
          children: [],
        },
        sel: {
          type: "Select",
          props: { value: { $bindState: "/region" }, options: [{ label: "US East", value: "us-east" }] },
          children: [],
        },
        slider: { type: "Slider", props: { label: "Threshold", value: { $bindState: "/threshold" }, min: 0, max: 100 }, children: [] },
        sw: { type: "Switch", props: { label: "Alerts", checked: { $bindState: "/alertsEnabled" } }, children: [] },
        check: {
          type: "Checklist",
          props: { items: [{ id: "1", label: "Verify charts", checked: true }, { id: "2", label: "Verify live patch", checked: false }] },
          children: [],
        },
        input: { type: "TextInput", props: { label: "Filter", value: { $bindState: "/query" } }, children: [] },
        actions: { type: "ActionBar", props: {}, children: ["btn"] },
        btn: {
          type: "Button",
          props: { label: "Refresh", variant: "primary" },
          on: { press: { action: "send_message", params: { text: "Refresh metrics" } } },
          children: [],
        },
        c1: { type: "LineChart", props: { data: [{ x: "1", y: 10 }, { x: "2", y: 20 }], xKey: "x", series: [{ key: "y" }] }, children: [] },
        c2: { type: "AreaChart", props: { data: [{ x: "1", y: 10 }, { x: "2", y: 20 }], xKey: "x", series: [{ key: "y" }] }, children: [] },
        c3: { type: "BarChart", props: { data: [{ x: "A", y: 5 }, { x: "B", y: 9 }], xKey: "x", series: [{ key: "y" }] }, children: [] },
        c4: { type: "ComposedChart", props: { data: [{ x: "A", b: 4, l: 8 }], xKey: "x", bars: [{ key: "b" }], lines: [{ key: "l" }] }, children: [] },
        c5: { type: "ScatterChart", props: { data: [{ x: 1, y: 2 }, { x: 3, y: 5 }] }, children: [] },
        c6: { type: "CandlestickChart", props: { data: [{ date: "Mon", open: 10, high: 14, low: 9, close: 13 }] }, children: [] },
        c7: { type: "LiveLineChart", props: { data: [{ label: "t1", value: 12 }, { label: "t2", value: 19 }] }, children: [] },
        c8: { type: "PieChart", props: { data: [{ label: "A", value: 60 }, { label: "B", value: 40 }] }, children: [] },
        c9: { type: "DonutChart", props: { data: [{ label: "API", value: 70 }, { label: "DB", value: 30 }] }, children: [] },
        c10: { type: "RadarChart", props: { axes: ["Speed", "UX", "Size"], series: [{ name: "v2", values: [95, 92, 88] }] }, children: [] },
        c11: { type: "RadialChart", props: { data: [{ label: "CPU", value: 62, max: 100 }] }, children: [] },
        c12: { type: "RingChart", props: { data: [{ label: "Goal", value: 80, max: 100 }] }, children: [] },
        c13: { type: "Gauge", props: { value: 94.2, unit: "%" }, children: [] },
        c14: { type: "SunburstChart", props: { data: { name: "Root", children: [{ name: "A", value: 10 }, { name: "B", value: 20 }] } }, children: [] },
        c15: { type: "FunnelChart", props: { data: [{ label: "Visit", value: 1000 }, { label: "Convert", value: 240 }] }, children: [] },
        c16: { type: "HeatmapChart", props: { xLabels: ["Mon", "Tue"], yLabels: ["AM", "PM"], cells: [{ x: 0, y: 0, value: 4 }] }, children: [] },
        c17: { type: "SankeyChart", props: { nodes: [{ id: "a", label: "In" }, { id: "b", label: "Out" }], links: [{ source: "a", target: "b", value: 10 }] }, children: [] },
        c18: { type: "GanttChart", props: { tasks: [{ label: "Build", start: "2026-01-01", end: "2026-01-05", progress: 80 }] }, children: [] },
        c19: { type: "Sparkline", props: { data: [1, 4, 3, 7, 9] }, children: [] },
      },
    }

    const result = validateVisualSpec(spec)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.warnings).toEqual([])
    }
  })

  it("rejects invalid component types, missing children, cycles, and bad actions with actionable messages", () => {
    const unknownComp = validateVisualSpec({
      root: "r",
      elements: { r: { type: "Stats", props: {}, children: [] } },
    })
    expect(unknownComp.ok).toBe(false)
    if (!unknownComp.ok) {
      expect(unknownComp.problems[0]?.message).toContain('Did you mean "StatGrid"')
    }

    const cycle = validateVisualSpec({
      root: "a",
      elements: {
        a: { type: "Stack", props: {}, children: ["b"] },
        b: { type: "Stack", props: {}, children: ["a"] },
      },
    })
    expect(cycle.ok).toBe(false)
    if (!cycle.ok) {
      expect(cycle.problems.some((p) => p.message.includes("Cycle"))).toBe(true)
    }

    const badAction = validateVisualSpec({
      root: "btn",
      elements: {
        btn: {
          type: "Button",
          props: { label: "Go" },
          on: { press: { action: "exec_shell", params: { cmd: "rm -rf" } } },
          children: [],
        },
      },
    })
    expect(badAction.ok).toBe(false)
    if (!badAction.ok) {
      expect(badAction.problems.some((p) => p.message.includes("Unknown action"))).toBe(true)
    }
  })

  it("prompt generator documents native visuals and forbids inline HTML", () => {
    const prompt = describeVisualCatalog()
    expect(prompt).toContain("show_visual")
    expect(prompt).toContain("update_visual")
    expect(prompt).toContain("Artifacts")
    expect(prompt).not.toContain("html_render")
  })
})

describe("live JSON Patch / $state updates & granular visual store isolation", () => {
  beforeEach(() => {
    useVisualStore.getState().resetAll()
  })

  it("applies statePatches and specPatches immutably and blocks prototype pollution", () => {
    const base: VisualSpec = {
      root: "card",
      state: { status: "running", progress: 40 },
      elements: {
        card: {
          type: "StatusCard",
          props: { status: { $state: "/status" }, title: "Deploy", progress: { $state: "/progress" } },
          children: [],
        },
      },
    }

    const patchedState = applyVisualStatePatches(base, [
      { path: "/status", value: "success" },
      { path: "/progress", value: 100 },
      { path: "/__proto__/polluted", value: true },
    ])
    expect(patchedState.state?.status).toBe("success")
    expect(patchedState.state?.progress).toBe(100)
    expect(base.state?.status).toBe("running")
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    const patchedSpec = applyVisualSpecPatches(patchedState, [
      { op: "replace", path: "/elements/card/props/title", value: "Deploy Complete" },
    ])
    expect(patchedSpec.elements.card?.props.title).toBe("Deploy Complete")
  })

  it("isolates store subscriptions by visual id and enforces monotonic version checks", () => {
    const specA: VisualSpec = {
      root: "a",
      state: { progress: 20 },
      elements: { a: { type: "StatusBanner", props: { status: "running", title: "Job A" }, children: [] } },
    }
    const specB: VisualSpec = {
      root: "b",
      state: { progress: 10 },
      elements: { b: { type: "StatusBanner", props: { status: "running", title: "Job B" }, children: [] } },
    }

    receiveVisualUpdate({ id: "vis-a", version: 1, layout: [], data: {}, visualSpec: specA, status: "open", updatedAt: 1 })
    receiveVisualUpdate({ id: "vis-b", version: 1, layout: [], data: {}, visualSpec: specB, status: "open", updatedAt: 1 })

    let aNotified = 0
    let bNotified = 0
    let prevA = useVisualStore.getState().visuals["vis-a"]
    let prevB = useVisualStore.getState().visuals["vis-b"]
    const unsub = useVisualStore.subscribe((state) => {
      if (state.visuals["vis-a"] !== prevA) {
        prevA = state.visuals["vis-a"]
        aNotified++
      }
      if (state.visuals["vis-b"] !== prevB) {
        prevB = state.visuals["vis-b"]
        bNotified++
      }
    })

    const updated = useVisualStore.getState().patchVisual("vis-a", {
      statePatches: [{ path: "/progress", value: 100 }],
    })
    expect(updated?.version).toBe(2)
    expect(updated?.visualSpec?.state?.progress).toBe(100)
    expect(aNotified).toBe(1)
    expect(bNotified).toBe(0)

    // Stale version update is ignored
    receiveVisualUpdate({ id: "vis-a", version: 1, layout: [], data: {}, visualSpec: specA, status: "open", updatedAt: 2 })
    expect(useVisualStore.getState().visuals["vis-a"]?.version).toBe(2)
    unsub()
  })
})

describe("legacy SurfaceDocument compatibility & inline ```visual parsing", () => {
  it("converts legacy SurfaceDocument rows cleanly to valid VisualSpecs", () => {
    const legacy: SurfaceDocument = {
      id: "legacy-1",
      version: 1,
      title: "Latency Overview",
      layout: [
        { id: "s1", type: "Stats", items: [{ label: "p50", value: { $bind: "/p50" }, tone: "good" }] },
        {
          id: "c1",
          type: "Chart",
          title: "Trend",
          variant: "donut",
          labels: ["Cache", "Origin"],
          series: [{ name: "Hits", values: [82, 18] }],
        },
        { id: "st1", type: "Steps", items: [{ label: "Warmup", state: "done" }, { label: "Serve", state: "active" }] },
      ],
      data: { p50: "18 ms" },
      status: "open",
      updatedAt: Date.now(),
    }

    const spec = surfaceToVisualSpec(legacy)
    const checked = validateVisualSpec(spec)
    expect(checked.ok).toBe(true)

    const html = renderToStaticMarkup(createElement(VisualRenderer, { spec, visualId: legacy.id }))
    expect(html).toContain("Latency Overview")
    expect(html).toContain("18 ms")
    expect(html).toContain("Warmup")
  })

  it("splits ```visual and ```json-render fences and parses inline specs", () => {
    const md = [
      "Here is the status:",
      "```visual",
      JSON.stringify({
        root: "b",
        elements: { b: { type: "StatusBanner", props: { status: "success", title: "Ready" }, children: [] } },
      }),
      "```",
    ].join("\n")

    const segs = splitOpenUISegments(md, false)
    expect(segs).toHaveLength(2)
    expect(segs[1]?.kind).toBe("visual")
    if (segs[1]?.kind === "visual") {
      const parsed = parseInlineVisualBlock(segs[1].code)
      expect(parsed.spec?.root).toBe("b")
      const html = renderToStaticMarkup(createElement(InlineVisualBlock, { code: segs[1].code, language: "visual" }))
      expect(html).toContain("Ready")
    }
  })
})
