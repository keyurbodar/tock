import * as Schema from "effect/Schema"
import { Fallback, LenientArray } from "./lenient"
import { AssistantMessage, Entries, LiveState, QueuedSend, StepRecord } from "./schema"

/** A send the server placed into the transcript: the operationId the client minted, and the entry that carries it. */
export const Placed = Schema.Struct({ operationId: Schema.String, entryId: Schema.String })
export type Placed = typeof Placed.Type

const Seq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/**
 * Everything a client needs to render one chat, at one sequence of its stream (t3code's thread snapshot). Sent first on a
 * subscribe whose cursor the server cannot resume, and after a gap. `streaming` is the answer being generated, which the
 * logged events never carry.
 */
export const ChatSnapshot = Schema.Struct({
  type: Schema.Literal("snapshot"),
  streamId: Schema.String,
  seq: Seq,
  entries: Entries,
  live: Fallback(Schema.NullOr(LiveState), null),
  streaming: Fallback(Schema.NullOr(AssistantMessage), null),
  /** The streamed answer's revision, so the appends after the snapshot apply on top of it. */
  rev: Fallback(Seq, 0),
  steps: LenientArray(StepRecord),
  queued: LenientArray(QueuedSend),
  placed: LenientArray(Placed),
})
export type ChatSnapshot = typeof ChatSnapshot.Type

/**
 * One logged change to a chat, at the next sequence of its stream: entries that are new, the run's live state (without the
 * answer being generated), the step records that changed, the queue, the sends placed into the transcript, and an error.
 * A field that is absent did not change.
 */
export const ChatUpdate = Schema.Struct({
  type: Schema.Literal("update"),
  seq: Seq,
  entries: Schema.optional(Entries),
  live: Schema.optional(Schema.NullOr(LiveState)),
  steps: Schema.optional(LenientArray(StepRecord)),
  queued: Schema.optional(LenientArray(QueuedSend)),
  placed: Schema.optional(LenientArray(Placed)),
  error: Schema.optional(Schema.NullOr(Schema.String)),
})
export type ChatUpdate = typeof ChatUpdate.Type

/**
 * The answer being generated and running tool output, never logged (t3code streams provider deltas the same way). It
 * carries the stream's current sequence and applies only on it; `rev` orders these within it. `message` replaces the
 * answer, `append` adds text to its blocks, `outputs` replaces running tool output by call id.
 */
export const ChatStreaming = Schema.Struct({
  type: Schema.Literal("streaming"),
  seq: Seq,
  rev: Seq,
  message: Schema.optional(Schema.NullOr(AssistantMessage)),
  append: Schema.optional(Schema.Array(Schema.Struct({ index: Seq, text: Schema.String }))),
  outputs: Schema.optional(Schema.Record(Schema.String, Schema.String)),
})
export type ChatStreaming = typeof ChatStreaming.Type

/** The stored events after the client's cursor have all been sent: from here on the stream is live. */
export const ChatSynced = Schema.Struct({ type: Schema.Literal("synced"), seq: Seq })
export type ChatSynced = typeof ChatSynced.Type

export const ChatEvent = Schema.Union([ChatSnapshot, ChatUpdate, ChatStreaming, ChatSynced])
export type ChatEvent = typeof ChatEvent.Type
