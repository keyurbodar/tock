import type { AssistantMessage, ChatEvent, EntryRecord, LiveState, QueuedSend, StepRecord } from "@tock/protocol"

/** A send this client made that the transcript does not show yet, keyed by the operationId it minted. */
export interface LocalSend {
  readonly operationId: string
  readonly text: string
  readonly at: number
  /** The server took it (it dedupes by operationId, so a resend after a reload is acked again, never doubled). */
  readonly acked: boolean
}

/** The answer being generated, outside the log: the message, running tool output, and streamed answers whose entry has not landed. */
export interface Streaming {
  readonly rev: number
  readonly message: AssistantMessage | null
  readonly outputs: Readonly<Record<string, string>>
  readonly unsaved: readonly AssistantMessage[]
}

/**
 * One chat as this client holds it: a projection of the chat's sequenced stream (t3code's thread projection) plus the
 * sends this client made. Everything a view shows (working, pending bubbles, the live answer, status) is derived from it
 * by the functions below; nothing is written beside it.
 */
export interface ChatState {
  readonly streamId: string | null
  readonly seq: number
  readonly phase: "loading" | "ready" | "missing"
  /** A logged event skipped a sequence, so the projection must be read again from a snapshot. */
  readonly stale: boolean
  readonly entries: readonly EntryRecord[]
  readonly live: LiveState | null
  readonly streaming: Streaming
  readonly steps: Readonly<Record<string, StepRecord>>
  readonly queued: readonly QueuedSend[]
  /** Sends the server placed into the transcript: operationId to the entry that carries it. */
  readonly placed: Readonly<Record<string, string>>
  readonly sends: readonly LocalSend[]
  readonly error: string | null
}

const noStreaming: Streaming = { rev: 0, message: null, outputs: {}, unsaved: [] }

export const initialChatState: ChatState = { streamId: null, seq: 0, phase: "loading", stale: false, entries: [], live: null, streaming: noStreaming, steps: {}, queued: [], placed: {}, sends: [], error: null }

/** What this client does to a chat, folded by the same reducer as the server's events. */
export type LocalEvent =
  | { readonly type: "send"; readonly operationId: string; readonly text: string; readonly at: number }
  | { readonly type: "acked"; readonly operationId: string; readonly entryId?: string | undefined }
  | { readonly type: "failed"; readonly operationId: string; readonly error: string }
  | { readonly type: "missing" }
  | { readonly type: "dismiss" }
  | { readonly type: "abort" }

/** The run's live state without the answer being generated: that part streams outside the log. */
export const loggedLive = (live: LiveState | null): LiveState | null => {
  if (!live?.generation?.message) return live
  const { message: _message, ...generation } = live.generation
  return { ...live, generation }
}

const failureOf = (live: LiveState | null) => (live?.runFailure && live.runFailure.reason !== "aborted" ? (live.runFailure.detail ?? live.runFailure.reason) : null)

/** Entries only append and keep their identity, so an arriving entry is pushed unless the tail already holds it. */
function appendEntries(entries: readonly EntryRecord[], incoming: readonly EntryRecord[]): readonly EntryRecord[] {
  if (incoming.length === 0) return entries
  const known = new Set<string>()
  for (let at = entries.length - 1, left = 64; at >= 0 && left > 0; at--, left--) known.add(entries[at]!.id)
  const fresh = incoming.filter((entry) => !known.has(entry.id) && (known.add(entry.id), true))
  if (fresh.length === 0) return entries
  if (fresh.length === incoming.length && incoming.length > 64) {
    const all = new Set(entries.map((entry) => entry.id))
    const unseen = fresh.filter((entry) => !all.has(entry.id))
    return unseen.length ? [...entries, ...unseen] : entries
  }
  return [...entries, ...fresh]
}

/** Whether the transcript holds a streamed answer: its assistant entry has the same timestamp. */
export function saved(entries: readonly EntryRecord[], message: AssistantMessage): boolean {
  if (message.timestamp === undefined) return false
  for (let at = entries.length - 1, left = 16; at >= 0 && left > 0; at--, left--)
    if ((entries[at]!.model ?? []).some((m) => m.role === "assistant" && m.timestamp === message.timestamp)) return true
  return false
}

function entryUserText(entry: EntryRecord): string | null {
  const first = (entry.model ?? [])[0]
  if (!first || first.role !== "user") return null
  if (typeof first.content === "string") return first.content
  if (Array.isArray(first.content)) {
    return first.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
  }
  return null
}

/** A send leaves once the entry the server placed it into is in the transcript: from then on the transcript draws it. */
function settleSends(state: ChatState): ChatState {
  if (state.sends.length === 0) return state
  const ids = new Set(state.entries.map((entry) => entry.id))
  const recentTexts = new Set<string>()
  for (let at = state.entries.length - 1, left = 16; at >= 0 && left > 0; at--, left--) {
    const text = entryUserText(state.entries[at]!)
    if (text !== null) recentTexts.add(text)
  }
  const sends = state.sends.filter((send) => {
    const entry = state.placed[send.operationId]
    if (entry !== undefined && ids.has(entry)) return false
    // If a DO restart or snapshot dropped in-memory placements, settle an acked send whose exact text is already in recent entries.
    if (send.acked && entry === undefined && recentTexts.has(send.text)) return false
    return true
  })
  return sends.length === state.sends.length ? state : { ...state, sends }
}

/** Streamed answers drop once saved (matched by timestamp); intermediate entries never evict an unsaved answer early. */
function settleStreaming(state: ChatState): ChatState {
  const { streaming, entries } = state
  const running = state.live?.run !== undefined
  let message = streaming.message
  let unsaved = streaming.unsaved.filter((answer) => !saved(entries, answer))
  if (message && saved(entries, message)) message = null
  if (!running && message) (unsaved = [...unsaved, message]), (message = null)
  if (message === streaming.message && unsaved.length === streaming.unsaved.length) return state
  return { ...state, streaming: { ...streaming, message, unsaved, outputs: running ? streaming.outputs : {} } }
}

/** The one place a chat changes in response to the server: a pure fold over its stream (t3code's applyOrchestrationV2ProjectionEvent). */
export function applyServerEvent(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case "snapshot": {
      const live = loggedLive(event.live)
      const next: ChatState = {
        ...state,
        streamId: event.streamId,
        seq: event.seq,
        phase: "ready",
        stale: false,
        entries: event.entries,
        live,
        streaming: { ...noStreaming, rev: event.rev, message: event.streaming },
        steps: Object.fromEntries(event.steps.map((step) => [step.id, step])),
        queued: event.queued,
        placed: { ...state.placed, ...Object.fromEntries(event.placed.map((send) => [send.operationId, send.entryId])) },
        error: live?.run !== undefined ? null : (state.error ?? failureOf(live)),
      }
      return settleStreaming(settleSends(next))
    }
    case "update": {
      if (event.seq <= state.seq) return state
      if (event.seq !== state.seq + 1 || state.streamId === null) return state.stale ? state : { ...state, stale: true }
      const live = event.live === undefined ? state.live : loggedLive(event.live)
      const entries = event.entries ? appendEntries(state.entries, event.entries) : state.entries
      const steps = event.steps?.length ? { ...state.steps, ...Object.fromEntries(event.steps.map((step) => [step.id, step])) } : state.steps
      const placed = event.placed?.length ? { ...state.placed, ...Object.fromEntries(event.placed.map((send) => [send.operationId, send.entryId])) } : state.placed
      const failure = event.live === undefined ? undefined : failureOf(live)
      const error = event.error !== undefined ? event.error : failure ? failure : live?.run !== undefined ? null : state.error
      const next: ChatState = { ...state, seq: event.seq, phase: "ready", entries, live, steps, placed, queued: event.queued ?? state.queued, error }
      return settleStreaming(settleSends(next))
    }
    case "streaming": {
      if (state.stale || event.seq < state.seq) return state
      const { streaming } = state
      if (event.message === undefined && event.rev <= streaming.rev) return state
      let message = streaming.message
      let unsaved = streaming.unsaved
      if (event.message !== undefined) {
        if (message && event.message?.timestamp !== message.timestamp && !saved(state.entries, message)) unsaved = [...unsaved, message]
        message = event.message
      } else if (event.append?.length) {
        if (!message || event.rev !== streaming.rev + 1) return state.stale ? state : { ...state, stale: true }
        const content = [...message.content]
        for (const { index, text } of event.append) {
          const block = content[index]
          if (block?.type === "text") content[index] = { ...block, text: block.text + text }
          else if (block?.type === "thinking") content[index] = { ...block, thinking: block.thinking + text }
        }
        message = { ...message, content }
      }
      const outputs = event.outputs ? { ...streaming.outputs, ...event.outputs } : streaming.outputs
      return { ...state, streaming: { rev: event.rev, message, outputs, unsaved } }
    }
    case "synced":
      if (event.seq !== state.seq) return state.stale ? state : { ...state, stale: true }
      return state.phase === "ready" ? state : { ...state, phase: "ready" }
  }
}

/** What this client did, folded into the same projection: a send waits for its entry, a refusal leaves with its reason. */
export function applyLocalEvent(state: ChatState, event: LocalEvent): ChatState {
  switch (event.type) {
    case "send":
      if (state.sends.some((send) => send.operationId === event.operationId) || state.placed[event.operationId] !== undefined) return state
      return { ...state, phase: state.phase === "loading" && state.entries.length === 0 ? "ready" : state.phase, error: null, sends: [...state.sends, { operationId: event.operationId, text: event.text, at: event.at, acked: false }] }
    case "acked": {
      const sends = state.sends.map((send) => (send.operationId === event.operationId && !send.acked ? { ...send, acked: true } : send))
      const placed = event.entryId === undefined || state.placed[event.operationId] === event.entryId ? state.placed : { ...state.placed, [event.operationId]: event.entryId }
      return settleSends({ ...state, sends, placed })
    }
    case "failed":
      return { ...state, error: event.error, sends: state.sends.filter((send) => send.operationId !== event.operationId) }
    case "missing":
      return state.phase === "missing" ? state : { ...state, phase: "missing" }
    case "dismiss":
      return state.error === null ? state : { ...state, error: null }
    case "abort": {
      if (state.live?.run === undefined) return state
      const partial = state.streaming.message
      const unsaved = partial && !state.streaming.unsaved.includes(partial) ? [...state.streaming.unsaved, partial] : state.streaming.unsaved
      return { ...state, live: null, streaming: { ...state.streaming, message: null, outputs: {}, unsaved } }
    }
  }
}

/** A run is live, the server holds sends queued, or a send is on its way. A send held while offline isn't work yet. */
export const isWorking = (state: ChatState | undefined, online: boolean): boolean =>
  state !== undefined && (state.live?.run !== undefined || state.queued.length > 0 || state.sends.some((send) => send.acked || online))

export interface PendingSend {
  readonly id: string
  readonly text: string
  readonly status: "sending" | "queued"
}

/** The bubbles a chat draws below its transcript: sends the server holds queued, then this client's sends on their way. */
export function pendingSends(state: ChatState): readonly PendingSend[] {
  const queued = new Set(state.queued.map((send) => send.operationId))
  return [
    ...state.queued.map((send): PendingSend => ({ id: send.operationId, text: send.text, status: "queued" })),
    ...state.sends.filter((send) => !queued.has(send.operationId)).map((send): PendingSend => ({ id: send.operationId, text: send.text, status: "sending" })),
  ]
}

/** pi's live state as a view draws it: the logged run, the answer being generated, and running tool output. */
export function liveView(state: ChatState): LiveState | null {
  const { live, streaming } = state
  if (!live) return null
  const message = streaming.message && !saved(state.entries, streaming.message) ? streaming.message : undefined
  const outputs = streaming.outputs
  const tools = live.tools && Object.keys(outputs).length ? live.tools.map((slot) => (outputs[slot.callId] === undefined ? slot : { ...slot, output: outputs[slot.callId] })) : live.tools
  if (!message && tools === live.tools) return live
  const generation = message ? { ...(live.generation ?? { attempt: 1 }), message } : live.generation
  return { ...live, ...(tools ? { tools } : {}), ...(generation ? { generation } : {}) }
}

/** A streamed answer that finished before its entry landed: drawn where it was until the transcript holds it. */
export function partingAnswer(state: ChatState): AssistantMessage | null {
  const { streaming, live } = state
  if (streaming.message && !live?.generation && !saved(state.entries, streaming.message)) return streaming.message
  return streaming.unsaved.at(-1) ?? null
}

/** The chat as a snapshot at its current sequence: what a cache stores, and what a server would send for it. */
export const snapshotOf = (state: ChatState): Extract<ChatEvent, { type: "snapshot" }> => ({
  type: "snapshot",
  streamId: state.streamId ?? "",
  seq: state.seq,
  entries: state.entries,
  live: state.live,
  streaming: state.streaming.message,
  rev: state.streaming.rev,
  steps: Object.values(state.steps),
  queued: state.queued,
  placed: Object.entries(state.placed).map(([operationId, entryId]) => ({ operationId, entryId })),
})
