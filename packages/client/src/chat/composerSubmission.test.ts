// Ported from t3code:apps/web/src/components/chat/composerSubmission.test.ts. The limit is passed in, as Tock's server
// sets its own; these cases keep t3code's 120,000 so the messages match its test byte for byte.
import { describe, expect, it, vi } from "vitest"

import { getComposerPromptLengthValidationMessage, submitComposerDraft } from "./composerSubmission"

const LIMIT = 120_000

describe("submitComposerDraft", () => {
  it("keeps an oversized draft editable and sends a corrected follow-up", () => {
    let draft = "x".repeat(LIMIT + 1)
    let validationMessage: string | null = null
    const dispatchedDrafts: string[] = []
    const preventDefault = vi.fn()

    const submit = () => {
      const result = submitComposerDraft({
        prompt: draft,
        limit: LIMIT,
        submissionTarget: "provider-turn",
        event: { preventDefault },
        onSend: () => {
          dispatchedDrafts.push(draft)
        },
      })
      validationMessage = result.validationMessage
    }

    submit()

    expect(dispatchedDrafts).toEqual([])
    expect(draft).toHaveLength(LIMIT + 1)
    expect(validationMessage).toBe("Prompt is 1 character over the 120,000-character limit. Shorten or split it before sending.")
    expect(preventDefault).toHaveBeenCalledOnce()

    draft = "Corrected prompt"
    submit()

    expect(dispatchedDrafts).toEqual(["Corrected prompt"])
    expect(validationMessage).toBeNull()
  })

  it("blocks when appended context pushes the provider input over the shared limit", () => {
    const draft = "x".repeat(LIMIT)
    const onSend = vi.fn()

    const result = submitComposerDraft({
      prompt: draft,
      providerInput: `${draft}\n\nTerminal context`,
      limit: LIMIT,
      submissionTarget: "provider-turn",
      event: undefined,
      onSend,
    })

    expect(result).toEqual({
      validationMessage: "Prompt is 18 characters over the 120,000-character limit. Shorten or split it before sending.",
      didDispatch: false,
    })
    expect(draft).toHaveLength(LIMIT)
    expect(onSend).not.toHaveBeenCalled()

    const correctedResult = submitComposerDraft({
      prompt: "Corrected prompt",
      providerInput: "Corrected prompt\n\nShort terminal context",
      limit: LIMIT,
      submissionTarget: "provider-turn",
      event: undefined,
      onSend,
    })

    expect(correctedResult).toEqual({ validationMessage: null, didDispatch: true })
    expect(onSend).toHaveBeenCalledOnce()
  })

  it("does not finish submission when the send boundary rejects composed provider input", () => {
    const preventDefault = vi.fn()

    const result = submitComposerDraft({
      prompt: "Sendable raw draft",
      limit: LIMIT,
      submissionTarget: "provider-turn",
      event: { preventDefault },
      onSend: () => false,
    })

    expect(result).toEqual({ validationMessage: null, didDispatch: false })
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  it("answers a pending question without the prompt limit", () => {
    expect(getComposerPromptLengthValidationMessage("x".repeat(LIMIT + 1), LIMIT)).toBe(
      "Prompt is 1 character over the 120,000-character limit. Shorten or split it before sending.",
    )
    const result = submitComposerDraft({
      prompt: "x".repeat(LIMIT + 1),
      limit: LIMIT,
      submissionTarget: "pending-user-input",
      event: undefined,
      onSend: vi.fn(),
    })
    expect(result).toEqual({ validationMessage: null, didDispatch: true })
  })
})
