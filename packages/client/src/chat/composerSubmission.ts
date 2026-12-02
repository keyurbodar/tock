// Ported from t3code:apps/web/src/components/chat/composerSubmission.ts. The limit is an argument here: t3code reads
// PROVIDER_SEND_TURN_MAX_INPUT_CHARS (120,000) from its contracts, and Tock's server limit is its own (~/lib/limits).
import { expandAssistantCitationsForProvider } from "../shared/assistantCitations"
import { msg, getActiveLocale, m, type MessageResolver } from "../i18n"

type ComposerSubmitEvent = { preventDefault: () => void }

type ComposerSubmissionInput = {
  prompt: string
  providerInput?: string
  submissionTarget: "provider-turn" | "pending-user-input"
}

export function getComposerPromptLengthValidationMessage(
  prompt: string,
  limit: number,
  resolve: MessageResolver = m,
  locale: string = getActiveLocale(),
): string | null {
  const normalizedPrompt = prompt.trim()
  const inputLength = Math.max(normalizedPrompt.length, expandAssistantCitationsForProvider(normalizedPrompt).length)
  const excessCharacters = inputLength - limit
  if (excessCharacters <= 0) return null

  return resolve(
    msg(
      "{count, plural, one {Prompt is {excess} character over the {limit}-character limit. Shorten or split it before sending.} other {Prompt is {excess} characters over the {limit}-character limit. Shorten or split it before sending.}}",
      {
        count: excessCharacters,
        excess: excessCharacters.toLocaleString(locale),
        limit: limit.toLocaleString(locale),
      },
    ),
  )
}

export function getComposerSubmissionValidationMessage(
  options: ComposerSubmissionInput & { limit: number },
  resolve: MessageResolver = m,
): string | null {
  return options.submissionTarget === "provider-turn"
    ? getComposerPromptLengthValidationMessage(options.providerInput ?? options.prompt, options.limit, resolve)
    : null
}

export function submitComposerDraft(
  options: ComposerSubmissionInput & {
    limit: number
    event: ComposerSubmitEvent | undefined
    onSend: (event?: ComposerSubmitEvent) => boolean | void
  },
): { validationMessage: string | null; didDispatch: boolean } {
  const validationMessage = getComposerSubmissionValidationMessage(options)
  if (validationMessage) {
    options.event?.preventDefault()
    return { validationMessage, didDispatch: false }
  }

  if (options.onSend(options.event) === false) {
    options.event?.preventDefault()
    return { validationMessage: null, didDispatch: false }
  }
  return { validationMessage: null, didDispatch: true }
}
