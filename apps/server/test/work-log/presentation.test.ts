import { describe, expect, it } from "vitest"
import { fillSentence, liveThoughtLine, presentStep, stepSentence, summarize, TOOL_SENTENCES, type ToolCallBlock, type ToolResultMessage } from "@tock/protocol"

const call = (name: string, args: Record<string, unknown> = {}): ToolCallBlock => ({ type: "toolCall", id: "c1", name, arguments: args })
const result = (text: string, isError = false): ToolResultMessage => ({ role: "toolResult", toolCallId: "c1", toolName: "x", content: [{ type: "text", text }], isError })

describe("tool sentences", () => {
  it("has a sentence for every status of every Tock tool, with or without an object", () => {
    for (const [name, entry] of Object.entries(TOOL_SENTENCES))
      for (const status of ["inProgress", "completed", "failed", "declined", "stopped"] as const) {
        const bare = fillSentence(entry.status[status], undefined)
        expect(bare, `${name} ${status}`).toMatch(/^[A-Z][^[\]{}]*[^ ]$/)
      }
  })

  it("fills the object only where the sentence has a place for it", () => {
    expect(stepSentence(call("memory_search", { query: "rain" }), "completed")).toBe("Searched memory for rain")
    expect(stepSentence(call("memory_search"), "completed")).toBe("Searched memory")
    expect(stepSentence(call("file_write", { name: "a.md" }), "stopped")).toBe("Stopped writing")
  })

  it("names a shell command by its program, and falls back when it can't", () => {
    expect(presentStep(call("terminal", { command: "bash -lc 'git status'" }), undefined, "running").sentence).toBe("Running git")
    expect(presentStep(call("terminal", { command: "npm test" }), result("ok\n3 passed"), "done")).toMatchObject({ sentence: "Ran npm", detail: "2 lines of output" })
    expect(presentStep(call("terminal", { command: "if true; then x; fi" }), undefined, "running").sentence).toBe("Running command")
    expect(presentStep(call("terminal", { command: "npm test" }), result("exit 1", true), "failed").sentence).toBe("Couldn't finish running npm")
  })

  it("counts JSON search results", () => {
    expect(presentStep(call("memory_search", { query: "x" }), result('[{"id":1},{"id":2}]'), "done").detail).toBe("2 matches")
    expect(presentStep(call("memory_search", { query: "x" }), result("[]"), "done").detail).toBe("no matches")
  })
})

describe("summarize", () => {
  it("keeps the two highest-priority groups in the order they happened and counts the rest", () => {
    expect(summarize([call("file_read"), call("file_read"), call("http_request"), call("codemode")])).toBe("Read 2 files, ran code and performed 1 other action")
    expect(summarize([call("http_request", { url: "https://a.dev" }), call("memory_search", { query: "q" })])).toBe("Searched memory for q and fetched a.dev")
  })
})

describe("liveThoughtLine", () => {
  it("shows a thought's bold heading, else its first sentence, without markdown", () => {
    expect(liveThoughtLine("**Checking the build**\nThen more")).toBe("Checking the build")
    expect(liveThoughtLine("Look at `main.ts` and [docs](https://x). Then go.")).toBe("Look at main.ts and docs.")
    expect(liveThoughtLine("计划先读文件。然后写")).toBe("计划先读文件。")
  })
})
