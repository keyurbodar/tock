import type { ToolResultMessage } from "../index"

/**
 * Answers to ask_owner, ported from t3code work-log/userInput: what the owner answered, flattened to one line whatever
 * shape it was stored in (a string, a list of choices, or a nested {answers}).
 */
function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

export function getQuestionAnswerText(value: unknown): string {
  if (typeof value === "string") return value
  if (Array.isArray(value)) return value.map(getQuestionAnswerText).filter(Boolean).join(", ")
  const nested = record(value)
  return nested ? getQuestionAnswerText(nested.answer ?? nested.answers) : ""
}

/** The answer an ask_owner result carries (`{"answer": …}`, or plain text), on one line. */
export function getQuestionAnswerPreview(result: ToolResultMessage | undefined): string {
  const text = (result?.content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
  // Older results were JSON-encoded twice ("{\"answer\": …}" inside a string), so unwrap until it stops parsing.
  let parsed: unknown = text
  for (let pass = 0; pass < 2 && typeof parsed === "string"; pass++) {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      // Some tools wrote raw line breaks inside the JSON string; read those too.
      try {
        parsed = JSON.parse((parsed as string).replace(/\r?\n/g, "\\n"))
      } catch {
        break
      }
    }
  }
  return getQuestionAnswerText(parsed).replace(/\s+/g, " ").trim()
}

export function getQuestionTextPreview(args: Readonly<Record<string, unknown>>): string {
  const asked = Array.isArray(args.questions) ? args.questions.map((entry) => record(entry)?.question) : [args.question]
  return asked
    .filter((text): text is string => typeof text === "string")
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" · ")
}

export function hasQuestionAnswer(result: ToolResultMessage | undefined): boolean {
  return getQuestionAnswerPreview(result) !== ""
}
