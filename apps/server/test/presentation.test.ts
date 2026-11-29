import { describe, expect, it } from "vitest"
import { presentStep, summarize, type ToolCallBlock, type ToolResultMessage } from "@tock/protocol"

const call = (name: string, args: Record<string, unknown> = {}): ToolCallBlock => ({ type: "toolCall", id: "c1", name, arguments: args })
const result = (text: string, isError = false): ToolResultMessage => ({ role: "toolResult", toolCallId: "c1", toolName: "x", content: [{ type: "text", text }], isError })

describe("presentStep", () => {
  it("says what a step is doing while it runs, from its own arguments", () => {
    expect(presentStep(call("memory_search", { query: "rain in Tokyo" }), undefined, "running")).toMatchObject({ sentence: "Searching memory for rain in Tokyo", detail: undefined })
    expect(presentStep(call("http_request", { url: "https://www.example.com/weather/" }), undefined, "running").sentence).toBe("Fetching example.com/weather")
    expect(presentStep(call("codemode", { code: "1 + 1" }), undefined, "running").sentence).toBe("Running code")
  })

  it("says what it did once done, with a detail built from the result", () => {
    expect(presentStep(call("memory_search", { query: "rain" }), result("a: one\nb: two\nc: three"), "done")).toMatchObject({ sentence: "Searched memory for rain", detail: "3 matches" })
    expect(presentStep(call("memory_search", { query: "rain" }), result("No matches"), "done").detail).toBe("no matches")
    expect(presentStep(call("file_read", { name: "app.ts" }), result("1\n2\n3"), "done")).toMatchObject({ sentence: "Read a file", detail: "3 lines" })
    expect(presentStep(call("file_read"), result("only"), "done").detail).toBe("1 line")
    expect(presentStep(call("file_write", { name: "notes.md", content: "x".repeat(2048) }), result("ok"), "done")).toMatchObject({ sentence: "Wrote notes.md", detail: "2 KB" })
    expect(presentStep(call("http_request", { url: "https://example.com" }), result("status: 200\nhello"), "done").detail).toBe("200 · 17 B")
    expect(presentStep(call("codemode", { title: "Sum the totals", code: "x" }), result("6"), "done").detail).toBe("Sum the totals")
  })

  it("names failures and stops instead of claiming the past tense", () => {
    expect(presentStep(call("memory_search", { query: "rain" }), result("index offline", true), "failed")).toMatchObject({ sentence: "Couldn't finish searching memory", detail: "index offline" })
    expect(presentStep(call("codemode"), undefined, "cancelled")).toMatchObject({ sentence: "Stopped running code", detail: undefined })
  })

  it("falls back to the tool's own name for tools it does not know", () => {
    const unknown = presentStep(call("weather_lookup", { city: "Tokyo" }), result("sunny"), "done")
    expect(unknown).toMatchObject({ sentence: "Used weather lookup", detail: undefined })
    expect(presentStep(call("weather_lookup"), undefined, "running").sentence).toBe("Using weather lookup")
    expect(presentStep(call("weather_lookup"), undefined, "failed").sentence).toBe("Couldn't use weather lookup")
  })

  it("waits on you for a question, in the present tense", () => {
    expect(presentStep(call("ask_owner", { question: "Ship it?" }), undefined, "needs").sentence).toBe("Waiting on you")
  })
})

describe("summarize", () => {
  it("builds a group sentence from its steps, the two biggest kinds first-come and the rest counted", () => {
    expect(summarize([call("memory_search", { query: "a" }), call("memory_search", { query: "b" }), call("codemode")])).toBe("Searched memory 2 times and ran code")
    expect(summarize([call("file_read"), call("file_read"), call("http_request"), call("codemode")])).toBe("Read 2 files, ran code and performed 1 other action")
  })
})
