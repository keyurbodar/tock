import { createSignal } from "solid-js"
import type { PendingQuestion } from "@tock/client/tock/turnItems"

/**
 * The ask each chat's transcript found waiting, read by the composer that docks it. The transcript already derives it
 * (tockTimelineInput's pendingQuestions); this hands it across without deriving the transcript twice.
 */
const [pending, setPending] = createSignal<Readonly<Record<string, PendingQuestion | undefined>>>({})

export const pendingQuestion = (sessionId: string) => pending()[sessionId]

export const setPendingQuestion = (sessionId: string, ask: PendingQuestion | undefined) => {
  // The same ask can arrive twice (live, then saved with its arguments whole): only an unchanged one is skipped.
  const current = pending()[sessionId]
  if (current?.requestId === ask?.requestId && JSON.stringify(current?.questions) === JSON.stringify(ask?.questions)) return
  setPending((all) => ({ ...all, [sessionId]: ask }))
}

/**
 * The composer's send while a question waits. An empty send submits the picks (true). A typed message always goes out as
 * a message: when picks were made they are answered first (the returned promise settles once the answer landed), and
 * with no picks the server declines the question on the send itself (false).
 */
type TextAnswer = (text: string) => boolean | Promise<unknown>
const textAnswerers = new Map<string, TextAnswer>()
export const registerTextAnswer = (sessionId: string, answer: TextAnswer | undefined) =>
  answer ? textAnswerers.set(sessionId, answer) : textAnswerers.delete(sessionId)
export const answerWithText = (sessionId: string, text: string) => textAnswerers.get(sessionId)?.(text) ?? false
