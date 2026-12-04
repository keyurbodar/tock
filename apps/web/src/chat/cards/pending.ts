import { createSignal } from "solid-js"
import type { PendingQuestion } from "@tock/client/tock/turnItems"

/**
 * The ask each chat's transcript found waiting, read by the composer that docks it. The transcript already derives it
 * (tockTimelineInput's pendingQuestions); this hands it across without deriving the transcript twice.
 */
const [pending, setPending] = createSignal<Readonly<Record<string, PendingQuestion | undefined>>>({})

export const pendingQuestion = (sessionId: string) => pending()[sessionId]

export const setPendingQuestion = (sessionId: string, ask: PendingQuestion | undefined) => {
  if (pending()[sessionId]?.requestId === ask?.requestId) return
  setPending((all) => ({ ...all, [sessionId]: ask }))
}

/** The docked question's free-text answer: the composer's send goes here first while a question waits. */
const textAnswerers = new Map<string, (text: string) => boolean>()
export const registerTextAnswer = (sessionId: string, answer: ((text: string) => boolean) | undefined) =>
  answer ? textAnswerers.set(sessionId, answer) : textAnswerers.delete(sessionId)
export const answerWithText = (sessionId: string, text: string) => textAnswerers.get(sessionId)?.(text) ?? false
