// Ported from t3code packages/client-runtime/src/state/subagentDisplay.ts (tests written for Kiko).
import { describe, expect, it } from "vitest"
import {
  formatModelShortLabel,
  formatSubagentDisplayTitle,
  formatSubagentElapsed,
  isActiveSubagentDisplayStatus,
  isTerminalSubagentDisplayStatus,
  subagentCardDetail,
  subagentDetailPreview,
  subagentGroupSummary,
  subagentGroupTiming,
  summarizeSubagentStatuses,
} from "./subagentDisplay"

describe("status buckets", () => {
  it("treats queued and running as active, settled outcomes as terminal", () => {
    expect(isActiveSubagentDisplayStatus("queued")).toBe(true)
    expect(isActiveSubagentDisplayStatus("running")).toBe(true)
    expect(isActiveSubagentDisplayStatus("completed")).toBe(false)
    expect(isTerminalSubagentDisplayStatus("completed")).toBe(true)
    expect(isTerminalSubagentDisplayStatus("failed")).toBe(true)
    expect(isTerminalSubagentDisplayStatus("cancelled")).toBe(true)
    expect(isTerminalSubagentDisplayStatus("running")).toBe(false)
  })
})

describe("formatSubagentDisplayTitle", () => {
  it("strips the subagent prefix and title-cases a worktree path's leaf", () => {
    expect(formatSubagentDisplayTitle("Subagent: /root/worktrees/robin_hub")).toBe("Robin Hub")
    expect(formatSubagentDisplayTitle("/root/a/b/c/draft_notes")).toBe("Draft Notes")
  })

  it("leaves ordinary titles alone", () => {
    expect(formatSubagentDisplayTitle("Subagent: Draft the release notes")).toBe(
      "Draft the release notes",
    )
    expect(formatSubagentDisplayTitle("Fix the bug")).toBe("Fix the bug")
  })
})

describe("subagentGroupSummary", () => {
  it("labels a group by its size and reports active/failed flags", () => {
    expect(
      subagentGroupSummary([{ status: "running" }, { status: "queued" }, { status: "running" }]),
    ).toEqual({ label: "3 agents", active: true, failed: false })
    expect(subagentGroupSummary([{ status: "completed" }])).toEqual({
      label: "1 agent",
      active: false,
      failed: false,
    })
    expect(subagentGroupSummary([{ status: "completed" }, { status: "failed" }])).toEqual({
      label: "2 agents",
      active: false,
      failed: true,
    })
    expect(subagentGroupSummary([])).toEqual({ label: "0 agents", active: false, failed: false })
  })
})

describe("summarizeSubagentStatuses", () => {
  it("joins the non-empty buckets in reading order", () => {
    expect(summarizeSubagentStatuses(["running", "running", "completed"])).toBe(
      "2 working, 1 completed",
    )
    expect(summarizeSubagentStatuses(["completed", "completed", "completed"])).toBe("3 completed")
    expect(summarizeSubagentStatuses(["failed", "completed", "completed"])).toBe(
      "1 failed, 2 completed",
    )
    expect(summarizeSubagentStatuses(["queued"])).toBe("1 working")
    expect(summarizeSubagentStatuses(["cancelled", "failed"])).toBe("1 failed, 1 stopped")
    expect(summarizeSubagentStatuses([])).toBe("")
  })
})

describe("subagentGroupTiming", () => {
  it("uses the earliest start and stays open while a member runs", () => {
    expect(
      subagentGroupTiming([
        { status: "running", startedAt: 100, endedAt: null },
        { status: "completed", startedAt: 50, endedAt: 200 },
      ]),
    ).toEqual({ status: "running", startedAt: 50, endedAt: null })
  })

  it("uses the latest end once every member settled", () => {
    expect(
      subagentGroupTiming([
        { status: "completed", startedAt: 100, endedAt: 200 },
        { status: "failed", startedAt: 150, endedAt: 300 },
      ]),
    ).toEqual({ status: "completed", startedAt: 100, endedAt: 300 })
  })

  it("reports an unknown end when a settled member has none", () => {
    expect(subagentGroupTiming([{ status: "completed", startedAt: 100, endedAt: null }])).toEqual({
      status: "completed",
      startedAt: 100,
      endedAt: null,
    })
    expect(subagentGroupTiming([])).toEqual({
      status: "completed",
      startedAt: null,
      endedAt: null,
    })
  })
})

describe("subagentCardDetail", () => {
  it("strips markdown links, backticks and bullets and collapses whitespace", () => {
    expect(subagentCardDetail("[one](https://example.com/x) and `code`")).toBe("one and code")
    expect(subagentCardDetail("- first\n- second")).toBe("first second")
    expect(subagentCardDetail("  spaced   out  ")).toBe("spaced out")
  })

  it("drops empty details and the internal terminal sentence", () => {
    expect(subagentCardDetail("   ")).toBeNull()
    expect(subagentCardDetail(null)).toBeNull()
    expect(subagentCardDetail("Child task ended with status completed")).toBeNull()
  })
})

describe("subagentDetailPreview", () => {
  it("prefers the result once settled and progress while active", () => {
    expect(
      subagentDetailPreview({
        status: "completed",
        result: "finished the task",
        progress: "working on it",
      }),
    ).toBe("finished the task")
    expect(
      subagentDetailPreview({
        status: "running",
        result: "finished the task",
        progress: "working on it",
      }),
    ).toBe("working on it")
    expect(subagentDetailPreview({ status: "failed", result: null, progress: "last words" })).toBe(
      "last words",
    )
  })

  it("collapses whitespace and never exceeds 280 characters plus an ellipsis", () => {
    expect(subagentDetailPreview({ status: "running", progress: "  hello   world  " })).toBe(
      "hello world",
    )
    const preview = subagentDetailPreview({ status: "running", progress: "x".repeat(300) })
    expect(preview).not.toBeNull()
    expect(preview!.endsWith("…")).toBe(true)
    expect(preview!.length).toBe(281)
    expect(subagentDetailPreview({ status: "running", progress: "" })).toBeNull()
  })
})

describe("formatSubagentElapsed", () => {
  it("matches AgentElapsed's seconds, minutes and hours forms", () => {
    expect(formatSubagentElapsed(42_000)).toBe("42s")
    expect(formatSubagentElapsed(126_000)).toBe("2m 06s")
    expect(formatSubagentElapsed(3_840_000)).toBe("1h 04m")
    expect(formatSubagentElapsed(0)).toBe("0s")
  })

  it("matches the compact forms", () => {
    expect(formatSubagentElapsed(42_000, true)).toBe("42s")
    expect(formatSubagentElapsed(126_000, true)).toBe("2m")
    expect(formatSubagentElapsed(4_320_000, true)).toBe("1.2h")
    expect(formatSubagentElapsed(36_000_000, true)).toBe("10h")
  })
})

describe("formatModelShortLabel", () => {
  it("turns model slugs into short display labels", () => {
    expect(formatModelShortLabel("claude-sonnet-4-5")).toBe("Claude Sonnet 4.5")
    expect(formatModelShortLabel("anthropic/claude-opus-4-1")).toBe("anthropic/Claude Opus 4.1")
    expect(formatModelShortLabel("openai/gpt-5-codex")).toBe("openai/GPT-5-Codex")
    expect(formatModelShortLabel("gemini-2.5-pro")).toBe("Gemini 2.5 Pro")
    expect(formatModelShortLabel("composer-1")).toBe("Composer 1")
  })

  it("passes unknown slugs through and blanks absent ones", () => {
    expect(formatModelShortLabel("deepseek-v4.1-flash")).toBe("deepseek-v4.1-flash")
    expect(formatModelShortLabel(null)).toBe("")
    expect(formatModelShortLabel("   ")).toBe("")
  })
})
