export * from "./channels"
export * from "./lenient"
export * from "./schema"
export * from "./requests"
export * from "./rpc"
export * from "./chat"
export * from "./mentions"
export * from "./work-log/codeRun"
export * from "./work-log/sentences"
export * from "./surface/index"
export * from "./html-render"
import type { EntryRecord, LiveState, QueuedSend, StepsById, ThreadRow } from "./schema"

export interface FileMeta {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly sessionId: string | null
  readonly createdAt: number
}

/**
 * Where a chat's stream stands: the sequence of the last update a socket has, and the id of the stream that produced it.
 * Both come back on every update, so a client knows it is continuous (t3code's `snapshotSequence` + `afterSequence`) and
 * a restarted durable object (a new stream id) forces one resync instead of a silent stale view.
 */
export interface SessionStream {
  readonly streamId: string
  readonly seq: number
}

/** One chat's change since the previous frame: the entries that are new, and the documents that changed (pi.live). */
export interface ConversationDelta extends SessionStream {
  readonly entries: readonly EntryRecord[]
  readonly docs: Readonly<Record<string, unknown>>
}

/** Everything a socket needs to render one chat, sent once on subscribe and after a gap (t3code's thread snapshot). */
export interface SessionSnapshot extends SessionStream {
  readonly sessionId: string
  readonly subscribed: true
  readonly replayed?: number
  /** The socket already held this exact stream state, so no entries are sent (an unchanged chat costs no bytes). */
  readonly unchanged?: true
  readonly messages?: readonly EntryRecord[]
  readonly live?: LiveState | null
  readonly steps?: StepsById
  readonly queued?: readonly QueuedSend[]
  readonly ask?: unknown
}

export type SessionSummary = Omit<ThreadRow, "meta">

export interface ServerEvent {
  readonly seq: number
  readonly event: string
  readonly payload: unknown
}

/** TDS KbSugg: up to three next steps the agent proposes for its turn, through the suggest_followups tool. The call is part of the turn's transcript, so they survive a reload. */
export const FOLLOWUPS_TOOL = "suggest_followups"
export const FOLLOWUPS_MAX = 3

export interface Followup {
  /** One emoji shown before the label. */
  readonly emoji: string
  /** A short label, two to four words. */
  readonly label: string
  /** The full prompt sent when the chip is picked; the hover tooltip shows it. */
  readonly prompt: string
}

/** Reads a suggest_followups call's arguments, dropping malformed entries and keeping at most three. */
export const followupsOf = (args: Record<string, unknown>): readonly Followup[] =>
  (Array.isArray(args.suggestions) ? args.suggestions : [])
    .flatMap((entry: unknown) => {
      if (typeof entry !== "object" || entry === null) return []
      const { emoji, label, prompt } = entry as Record<string, unknown>
      return typeof label === "string" && label.trim() && typeof prompt === "string" && prompt.trim()
        ? [{ emoji: typeof emoji === "string" ? emoji.trim() : "", label: label.trim(), prompt: prompt.trim() }]
        : []
    })
    .slice(0, FOLLOWUPS_MAX)

/** The main toast chat (Duet's "Claude" row): one fixed thread the agent row opens; it never shows in the channel list. */
export const MAIN_THREAD_ID = "00000000-0000-4000-8000-000000000001"
