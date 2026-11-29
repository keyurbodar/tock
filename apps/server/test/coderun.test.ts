import { describe, expect, it } from "vitest"
import { codeRunText, stepOutputText, type ToolCallBlock } from "@tock/protocol"

const printed = 'latest=1.32.2\n  express latest=5.3.0\\\n  say "hi" \\n stays literal'

describe("codeRunText", () => {
  it("renders a returned string once, with its real newlines, quotes and backslashes", () => {
    const text = codeRunText({ ok: true, logs: [], valueJson: JSON.stringify(printed) })
    expect(text).toBe(printed)
    expect(text.split("\n")).toEqual(["latest=1.32.2", "  express latest=5.3.0\\", '  say "hi" \\n stays literal'])
    expect(text).not.toContain('\\"')
  })

  it("puts console lines first and shows other values as indented JSON", () => {
    expect(codeRunText({ ok: true, logs: ["a", 'b "c"'], valueJson: JSON.stringify({ slowest: 210 }) })).toBe('a\nb "c"\n{\n  "slowest": 210\n}')
    expect(codeRunText({ ok: true, logs: ["only logs"] })).toBe("only logs")
  })

  it("says the error after what the run printed", () => {
    expect(codeRunText({ ok: false, logs: ["step 1"], error: "boom" })).toBe("step 1\nError: boom")
  })
})

describe("stepOutputText", () => {
  const call = (name: string): ToolCallBlock => ({ type: "toolCall", id: "c1", name, arguments: {} })
  const result = (text: string) => ({ role: "toolResult" as const, toolCallId: "c1", toolName: "codemode", content: [{ type: "text" as const, text }], isError: false, timestamp: 0 })

  it("unwraps a code run stored before the fix (the whole run JSON-encoded around an already-encoded value)", () => {
    const legacy = JSON.stringify({ ok: true, valueJson: JSON.stringify(printed), logs: ["checking"] })
    expect(legacy).toContain("\\\\n")
    expect(stepOutputText(call("codemode"), result(legacy))).toBe("checking\n" + printed)
  })

  it("shows a fresh code run's text as it is, and other JSON results indented", () => {
    expect(stepOutputText(call("codemode"), result(printed))).toBe(printed)
    expect(stepOutputText(call("memory_search"), result('[{"a":1}]'))).toBe('[\n  {\n    "a": 1\n  }\n]')
  })

  it("shows live output while the step runs", () => {
    expect(stepOutputText(call("codemode"), undefined, "line 1\nline 2")).toBe("line 1\nline 2")
    expect(stepOutputText(call("codemode"), undefined, "")).toBeNull()
  })
})
