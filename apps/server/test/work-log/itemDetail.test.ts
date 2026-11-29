import { describe, expect, it } from "vitest"
import { formatToolValue, isJsonToolText, prettyJsonText, stepHasDetail, stepInputLines, toolCallLines, type ToolCallBlock } from "@tock/protocol"

const call = (name: string, args: Record<string, unknown>): ToolCallBlock => ({ type: "toolCall", id: "c", name, arguments: args })

describe("tool detail text", () => {
  it("recognises JSON documents, including newline-delimited ones", () => {
    expect(isJsonToolText('{"a":1}')).toBe(true)
    expect(isJsonToolText('{"a":1}\n{"b":2}')).toBe(true)
    expect(isJsonToolText("plain")).toBe(false)
  })

  it("pretty-prints JSON only when no number would change", () => {
    expect(prettyJsonText('{"a":1}')).toBe('{\n  "a": 1\n}')
    expect(prettyJsonText('{"id":12345678901234567890}')).toBe('{"id":12345678901234567890}')
    expect(prettyJsonText('{"tiny":1e-400}')).toBe('{"tiny":1e-400}')
    expect(prettyJsonText("not json")).toBe("not json")
  })

  it("flattens content blocks and shows images as a marker", () => {
    expect(formatToolValue([{ type: "text", text: "one" }, { type: "image", data: "x" }, { type: "text", text: "two" }])).toBe("one\n[image]\ntwo")
    expect(formatToolValue({ content: [{ type: "text", text: "" }], structuredContent: { ok: true } })).toBe('{\n  "ok": true\n}')
    expect(formatToolValue({})).toBeNull()
  })

  it("shows a command on its own line and other arguments one per line", () => {
    expect(toolCallLines({ command: "  git status  " })).toEqual({ command: "git status", args: null, argsText: null })
    expect(toolCallLines({ args: { query: "rain", limit: 3, clear: "" } }).args).toEqual([["query", "rain"], ["limit", "3"], ["clear", '""']])
    expect(stepInputLines(call("codemode", { code: "return 1" })).command).toBe("return 1")
    expect(stepHasDetail(call("routine_list", {}), undefined)).toBe(false)
  })
})
