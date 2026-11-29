import { describe, expect, it } from "vitest"
import { getQuestionAnswerPreview, getQuestionAnswerText, getQuestionTextPreview, hasQuestionAnswer, type ToolResultMessage } from "@tock/protocol"

const result = (text: string): ToolResultMessage => ({ role: "toolResult", toolCallId: "a", toolName: "ask_owner", content: [{ type: "text", text }], isError: false })

describe("question answer display", () => {
  it("reads an answer whatever shape it was stored in", () => {
    expect(getQuestionAnswerText(["Tuesday", "", "Friday"])).toBe("Tuesday, Friday")
    expect(getQuestionAnswerText({ answers: ["Yes"] })).toBe("Yes")
    expect(getQuestionAnswerPreview(result('{"answer":"Approve\n  please"}'))).toBe("Approve please")
    expect(getQuestionAnswerPreview(result("plain words"))).toBe("plain words")
    expect(hasQuestionAnswer(undefined)).toBe(false)
  })

  it("previews every question asked on one line", () => {
    expect(getQuestionTextPreview({ questions: [{ question: "When?" }, { question: "Where\nexactly?" }] })).toBe("When? · Where exactly?")
    expect(getQuestionTextPreview({ question: "Ship it?" })).toBe("Ship it?")
  })
})
