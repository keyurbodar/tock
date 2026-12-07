import { describe, expect, it } from "bun:test"
import { formatPageDataForPrompt, splitPageData, type PageDataAttachment } from "../lib/page-data-codec"

describe("page-data codec", () => {
  it("extracts [Page data] metadata block cleanly from user messages and preserves prompt text", () => {
    const attachment: PageDataAttachment = {
      id: "pd-1",
      capturedAt: 1000,
      title: "Weekly Metrics — Sample Dashboard",
      kind: "dashboard",
      slug: "weekly-metrics",
      selectionKind: "element",
      selector: "main.tock-artifact > header.tock-artifact-header",
      text: "Weekly Metrics — Sample Dashboard",
      sources: ["weekly"],
      visible: true,
      childCount: 2,
      box: { w: 420, h: 64 },
    }
    const outgoing = `[Page data]\n${formatPageDataForPrompt(attachment)}\n\nare you able to see what i attached`
    const parsed = splitPageData(outgoing)

    expect(parsed.text).toBe("are you able to see what i attached")
    expect(parsed.pageData).not.toBeNull()
    expect(parsed.pageData?.title).toBe("Weekly Metrics — Sample Dashboard")
    expect(parsed.pageData?.kindLabel).toBe("Selected element")
    expect(parsed.pageData?.raw).toContain("WriteTo: artifacts/weekly-metrics")
    expect(parsed.pageData?.raw).toContain("Element diagnostics: visible=true, children=2, box=420x64px")
  })

  it("passes ordinary messages through untouched", () => {
    const plain = "hello world"
    expect(splitPageData(plain)).toEqual({ pageData: null, text: plain })
  })
})
