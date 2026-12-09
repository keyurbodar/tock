import {
  describeVisualCatalog,
  KIKO_COMPONENT_SCHEMAS,
  mergeOpenUI,
  parseInlineVisualBlock,
  validateOpenUI,
} from "@kiko/protocol/visual"
import { describe, expect, it } from "bun:test"
import { splitOpenUISegments } from "~/chat/markdown/splitOpenUISegments"
import { kikoOpenUILibrary } from "./registry"
import { createKikoToolProvider } from "./tool-provider"
import { receiveVisualUpdate, useVisualStore } from "./visual-store"

const KIKO_COMPONENT_NAMES = Object.keys(KIKO_COMPONENT_SCHEMAS)

describe("Kiko OpenUI Generative UI System", () => {
  it("registers every protocol component in kikoOpenUILibrary", () => {
    for (const name of KIKO_COMPONENT_NAMES) {
      expect(kikoOpenUILibrary.components[name]).toBeDefined()
    }
    expect(KIKO_COMPONENT_NAMES.length).toBeGreaterThanOrEqual(60)
  })

  it("validates OpenUI Lang programs including reactive state, built-in functions, and new OpenUI components", () => {
    const program = [
      `root = Card([header, metrics, form, followups], "Q3 Revenue", "Interactive dashboard")`,
      `header = CardHeader("Overview", "Live metrics")`,
      `$filter = "all"`,
      `metrics = Grid([m1, m2], 2, "sm")`,
      `m1 = AnimatedMetric("MRR", 124500, "$", "", "+14%", "good")`,
      `m2 = AnimatedMetric("Margin", @Percent(42, 100), "", "", "+2.1%", "good")`,
      `form = Form("feedback", [fc, btn], "Feedback")`,
      `fc = FormControl("Notes", TextArea("notes", "Add context..."))`,
      `btn = Button("Submit", @ToAssistant("Submitted feedback"), "primary", "sm")`,
      `followups = FollowUpBlock(["Drill into Q3 churn", "Compare with Q2"])`,
    ].join("\n")

    const result = validateOpenUI(program)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.parsed.root).not.toBeNull()
    }
  })

  it("rejects empty or invalid OpenUI code cleanly", () => {
    const empty = validateOpenUI("   ")
    expect(empty.ok).toBe(false)

    const unknown = validateOpenUI(`root = DoesNotExist("hello")`)
    expect(unknown.ok).toBe(false)
  })

  it("generates an OpenUI Lang system prompt with catalog components, functions, and live tools", () => {
    const prompt = describeVisualCatalog()
    expect(prompt).toContain("AnimatedMetric")
    expect(prompt).toContain("AreaChart")
    expect(prompt).toContain("FormControl")
    expect(prompt).toContain("Carousel")
    expect(prompt).toContain("FollowUpBlock")
    expect(prompt).toContain("list_routines")
    expect(prompt).toContain("show_visual")
  })

  it("merges partial OpenUI Lang updates by statement name via mergeOpenUI", () => {
    const base = [
      `root = StatusCard("running", "Deploy", "v1 · Building", 30, "Step 1")`,
    ].join("\n")
    const patch = `root = StatusCard("success", "Deploy", "v1 · Live", 100, "Done")`
    const merged = mergeOpenUI(base, patch)
    expect(merged).toContain("success")
    expect(merged).toContain("100")
    expect(validateOpenUI(merged).ok).toBe(true)
  })

  it("updates visual-store granularly by id without touching sibling visuals", () => {
    useVisualStore.getState().resetAll()

    const codeA = `root = Text("Alpha")`
    const codeB = `root = Text("Beta")`

    receiveVisualUpdate({
      id: "vis-a",
      version: 1,
      openui: codeA,
      layout: [],
      data: {},
      status: "open",
      updatedAt: 1,
    })
    receiveVisualUpdate({
      id: "vis-b",
      version: 1,
      openui: codeB,
      layout: [],
      data: {},
      status: "open",
      updatedAt: 1,
    })

    const beforeB = useVisualStore.getState().visuals["vis-b"]
    useVisualStore.getState().patchVisual("vis-a", {
      patch: `root = Text("Alpha v2")`,
      state: { $count: 2 },
    })

    const afterA = useVisualStore.getState().visuals["vis-a"]
    const afterB = useVisualStore.getState().visuals["vis-b"]

    expect(afterB).toBe(beforeB)
    expect(afterA?.version).toBe(2)
    expect(afterA?.openui).toContain("Alpha v2")
    expect(afterA?.data?.$count).toBe(2)

    // Out-of-order stale version is ignored
    receiveVisualUpdate({
      id: "vis-a",
      version: 1,
      openui: codeA,
      layout: [],
      data: {},
      status: "open",
      updatedAt: 2,
    })
    expect(useVisualStore.getState().visuals["vis-a"]?.version).toBe(2)
  })

  it("splits ```openui fences and classifies inline OpenUI vs historical JSON blocks", () => {
    const md = [
      "Here is the live breakdown:",
      "",
      "```openui",
      `root = Metric("Latency", "42ms")`,
      "```",
      "",
      "Let me know if you want to drill in.",
    ].join("\n")

    const segments = splitOpenUISegments(md, false)
    expect(segments.length).toBe(3)
    expect(segments[0]?.kind).toBe("prose")
    expect(segments[1]?.kind).toBe("openui")
    expect(segments[2]?.kind).toBe("prose")

    if (segments[1]?.kind === "openui") {
      const parsed = parseInlineVisualBlock(segments[1].code, "openui")
      expect(parsed.openui).toContain("Latency")
    }

    const legacyJson = parseInlineVisualBlock(
      `{"root":"a","elements":{"a":{"type":"Text","props":{"text":"hi"}}}}`,
      "visual",
    )
    expect(legacyJson.legacySpec?.root).toBe("a")
  })

  it("exposes live Kiko RPC toolProvider functions for OpenUI Query()/Mutation()", () => {
    const provider = createKikoToolProvider()
    expect(typeof provider.list_files).toBe("function")
    expect(typeof provider.list_routines).toBe("function")
    expect(typeof provider.list_mcp_servers).toBe("function")
    expect(typeof provider.list_plugins).toBe("function")
    expect(typeof provider.list_skills).toBe("function")
    expect(typeof provider.toggle_routine).toBe("function")
    expect(typeof provider.run_routine).toBe("function")
    expect(typeof provider.list_workspace_files).toBe("function")
    expect(typeof provider.read_workspace_file).toBe("function")
    expect(typeof provider.search_workspace).toBe("function")
    expect(typeof provider.list_mcp_tools).toBe("function")
  })
})
