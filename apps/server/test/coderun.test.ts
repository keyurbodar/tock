import { describe, expect, it } from "vitest"
import { codeRunText } from "@kiko/protocol"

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
