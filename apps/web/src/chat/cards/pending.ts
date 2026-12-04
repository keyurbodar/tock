import { createSignal } from "solid-js"
import type { PendingQuestion } from "@tock/client/tock/turnItems"
import type { ThreadPendingApproval } from "@tock/client/state/threadRequests"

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

/** The approval each chat's transcript found waiting, docked by the composer (t3code's activePendingApproval). */
const [approvals, setApprovals] = createSignal<Readonly<Record<string, ThreadPendingApproval | undefined>>>({})

export const pendingApproval = (sessionId: string) => approvals()[sessionId]

export const setPendingApproval = (sessionId: string, approval: ThreadPendingApproval | undefined) => {
  // An approval can arrive twice (live, then saved with its arguments whole): only an unchanged one is skipped.
  if (JSON.stringify(approvals()[sessionId]) === JSON.stringify(approval)) return
  setApprovals((all) => ({ ...all, [sessionId]: approval }))
}

/**
 * t3code's PendingActionState: where the docked question stands, read by the composer's primary action, which shows
 * Previous and Next question or Submit in place of Send while a question waits.
 */
export interface PendingAction {
  readonly questionIndex: number
  readonly isLastQuestion: boolean
  readonly canAdvance: boolean
  readonly isComplete: boolean
  readonly isResponding: boolean
  readonly onPrevious: () => void
}

const [actions, setActions] = createSignal<Readonly<Record<string, PendingAction | undefined>>>({})

export const pendingAction = (sessionId: string) => actions()[sessionId]

export const setPendingAction = (sessionId: string, action: PendingAction | undefined) => setActions((all) => ({ ...all, [sessionId]: action }))

/**
 * The composer's send while a question waits. An empty send submits the picks (true). A typed message always goes out as
 * a message: when picks were made they are answered first (the returned promise settles once the answer landed), and
 * with no picks the server declines the question on the send itself (false).
 */
type TextAnswer = (text: string) => boolean | Promise<unknown>
const textAnswerers = new Map<string, TextAnswer>()
/** Registers a dock's answerer and returns its release, which leaves alone an answerer a newer dock registered since. */
export const registerTextAnswer = (sessionId: string, answer: TextAnswer) => {
  textAnswerers.set(sessionId, answer)
  return () => void (textAnswerers.get(sessionId) === answer && textAnswerers.delete(sessionId))
}
export const answerWithText = (sessionId: string, text: string) => textAnswerers.get(sessionId)?.(text) ?? false
