import { createThreadNotificationGate, type ThreadNotificationKind, type ThreadNotificationObservation } from "@tock/client/ThreadNotificationCoordinator.logic"
import { flush } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { toast } from "~/components/ui/toast"
import { app, selectedChat, titleOf } from "../state/app"

/**
 * t3code's ThreadNotificationCoordinator (t3code:apps/web/src/components/ThreadNotificationCoordinator.tsx @f0a25747) for
 * the in-app toast: thread status transitions run through its notification gate, and a completion, a failure or a
 * question waiting on you raises t3code's toast while the window is visible and focused and the chat is not the open
 * one. Opening the chat closes its toasts. Tock's statuses map onto t3code's: a pending approval ask is "approval", any
 * other pending ask (question, secret, feedback) is "input", a run that ended with a failure is "failed". Tock has no
 * usage limits or guest requests. Sounds, desktop notifications and the dock badge are left out (Tock's notification
 * centre keeps its own notes).
 */
type Status = "approval" | "input" | "working" | "failed" | "ready"

interface NotificationState extends ThreadNotificationObservation {
  readonly status: Status
  readonly title: string
}

/** How each chat's latest run ended, by the time it ended; a stopped run is quiet. */
const runs = new Map<string, { readonly at: number; readonly failed: boolean; readonly quiet: boolean }>()
const previous = new Map<string, NotificationState>()
/** The chats with a toast up. One toast per chat (id thread:<chat>), so a newer state replaces the older one. */
const openToasts = new Set<string>()
const toastId = (threadId: string) => `thread:${threadId}`

const closeToasts = (shouldClose: (key: string) => boolean) => {
  for (const key of openToasts) {
    if (!shouldClose(key)) continue
    toast.dismiss(toastId(key))
    openToasts.delete(key)
  }
}

const activeThread = () => selectedChat()

/** Closes the toasts of the chat a route change opened. */
export const closeOpenedThreadToasts = (pathname: string) => {
  const opened = /^\/t\/([^/]+)/.exec(pathname)?.[1]
  if (opened !== undefined) closeToasts((key) => key === opened)
}

/** Raised by the latest present() call, so a finished run that toasted is not also announced. */
let raised = false

function present(threadId: string, state: NotificationState, kind: ThreadNotificationKind) {
  if (document.visibilityState !== "visible" || !document.hasFocus() || activeThread() === threadId) return
  const attention = kind === "input"
  const title = !attention ? "Channel finished" : state.status === "approval" ? "Approval needed" : state.status === "failed" ? "Channel failed" : "Input needed"
  toast({
    id: toastId(threadId),
    onDismiss: () => openToasts.delete(threadId),
    type: !attention ? "success" : state.status === "failed" ? "error" : "warning",
    title,
    description: state.title,
    ...(attention && state.status !== "failed" ? { duration: Infinity } : {}),
    data: {
      hideCopyButton: true,
      leadingIcon: () =>
        !attention ? (
          <Icon name="check-circle" class="size-4 text-success" />
        ) : state.status === "approval" ? (
          <Icon name="hand" class="size-4 text-warning" />
        ) : state.status === "failed" ? (
          <Icon name="warning-circle" class="size-4 text-danger" />
        ) : (
          <Icon name="question" class="size-4 text-info" />
        ),
    },
    action: { label: "Open channel", href: `/t/${threadId}` },
  })
  openToasts.add(threadId)
  raised = true
}

const gate = createThreadNotificationGate<string>((threadId, kind) => {
  const state = previous.get(threadId)
  if (state) present(threadId, state, kind)
})

/** Observes one chat as it stands in app.sessions; the first sighting only records it. */
export function observeThread(threadId: string) {
  // The event that called this has just written the store; Solid applies writes on flush, so read what it wrote.
  flush()
  const session = app.sessions.find((item) => item.id === threadId)
  if (!session) return
  const run = runs.get(threadId)
  const status: Status = session.needs ? (session.needsKind === "approval" ? "approval" : "input") : session.busy ? "working" : run?.failed ? "failed" : "ready"
  const requestId = status === "input" || status === "approval" ? (session.needs ?? null) : null
  const attention = requestId !== null ? `${status}:${requestId}` : status === "failed" ? `${run?.at ?? ""}:failed` : null
  const settled = status === "ready" && run !== undefined
  const state: NotificationState = {
    status,
    title: titleOf(session),
    attention,
    requestId,
    settled,
    completedAt: settled ? run.at : null,
    backgroundWake: false,
  }
  const prior = previous.get(threadId)
  previous.set(threadId, state)
  // An attention toast stays until the chat stops waiting on you.
  if (prior?.requestId && state.requestId === null && openToasts.has(threadId)) closeToasts((key) => key === threadId)
  const now = Date.now()
  gate.observe(threadId, prior, state, {
    archived: session.meta.archived,
    quiet: run?.quiet === true && !session.busy,
    snoozed: session.meta.snoozedUntil !== null && session.meta.snoozedUntil > now,
  })
}

/** A run ended: completed, failed, or stopped by you (quiet). Returns whether that raised a toast. */
export function threadRunEnded(threadId: string, failure: { readonly reason: string } | undefined): boolean {
  runs.set(threadId, { at: Date.now(), failed: failure !== undefined && failure.reason !== "aborted", quiet: failure?.reason === "aborted" })
  raised = false
  observeThread(threadId)
  return raised
}

/** Observes every chat in the list and forgets the ones that left it. */
export function observeThreads() {
  flush()
  const ids = new Set(app.sessions.map((session) => session.id))
  for (const id of previous.keys()) if (!ids.has(id)) previous.delete(id)
  for (const id of runs.keys()) if (!ids.has(id)) runs.delete(id)
  gate.retain(ids)
  closeToasts((key) => !ids.has(key))
  for (const id of ids) observeThread(id)
}
