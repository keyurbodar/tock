import { describe, expect, it } from "bun:test"
import { formatSessionVisualContext, reportVisualStateDelta, reportVisualStepsDelta } from "./visual-context"

describe("visual-context", () => {
  it("formats user-modified $state and Steps progress per session and omits unmodified sessions", () => {
    const sid = `sess-${Math.random()}`
    expect(formatSessionVisualContext(sid)).toBeUndefined()

    reportVisualStateDelta(sid, "card-1", "Lisbon Tax Comparison", { $regime: "ifici" })
    reportVisualStepsDelta(sid, "card-1", "Lisbon Tax Comparison", "Move checklist", 2, 3)

    const formatted = formatSessionVisualContext(sid)
    expect(formatted).toContain("Lisbon Tax Comparison")
    expect(formatted).toContain('$regime="ifici"')
    expect(formatted).toContain("Move checklist: 2/3 done")

    // Resetting state leaves Steps if checked, and resetting a pure state card clears it cleanly.
    const sid2 = `sess-${Math.random()}`
    reportVisualStateDelta(sid2, "card-2", "Snapshot", { $selected: "basehub" })
    expect(formatSessionVisualContext(sid2)).toContain('$selected="basehub"')
    reportVisualStateDelta(sid2, "card-2", "Snapshot", {})
    expect(formatSessionVisualContext(sid2)).toBeUndefined()
  })
})
