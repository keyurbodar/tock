import * as Rpc from "effect/rpc/Rpc"
import * as RpcGroup from "effect/rpc/RpcGroup"
import * as Schema from "effect/Schema"
import { ChatEvent } from "./chat"
import { Open } from "./lenient"
import { Requests, type RequestTag } from "./requests"
import { Entries, FileRows, QueuedSend, SessionList, ThreadMeta, ThreadPage } from "./schema"

/**
 * A request the server refused, with the code it used to answer a socket frame and the sentence the UI shows
 * (t3code's per-method error schemas, one error for the methods that fail the same way).
 */
export class RpcFailure extends Schema.TaggedError<RpcFailure, { readonly brand: unique symbol }>()("RpcFailure", {
  code: Schema.String,
  message: Schema.String,
}) {}

/** What this client's asks can answer: the response schema per tag, and `unknown` where one is not written yet. */
export const ResponseSchemas = {
  "chat.send": Open({
    accepted: Schema.optional(Schema.Boolean),
    operationId: Schema.optional(Schema.String),
    queued: Schema.optional(Schema.Array(QueuedSend)),
  }),
  "chat.abort": Schema.Struct({ aborted: Schema.Boolean, queued: Schema.optional(Schema.Array(QueuedSend)) }),
  "ask.answer": Schema.Struct({ answered: Schema.Boolean }),
  "session.list": SessionList,
  "session.settled": ThreadPage,
  "session.search": ThreadPage,
  "session.create": Schema.Struct({ id: Schema.String }),
  "owner.get": Schema.Struct({ email: Schema.String, name: Schema.String }),
  "thread.update": Schema.Struct({ threadId: Schema.String, meta: Schema.NullOr(ThreadMeta) }),
  "file.list": FileRows,
  "session.messages": Entries,
  "thread.delete": Schema.Struct({ deleted: Schema.Boolean }),
  "thread.read": Schema.Struct({ threadId: Schema.String, meta: Schema.NullOr(ThreadMeta) }),
  "file.delete": Schema.Struct({ deleted: Schema.Boolean }),
  "surface.action": Schema.Struct({
    ok: Schema.Boolean,
    event: Schema.optional(Schema.String),
    surfaceId: Schema.optional(Schema.String),
    version: Schema.optional(Schema.Int),
    error: Schema.optional(Schema.String),
  }),
} as const

export type ResponseOf<Tag extends RequestTag> = Tag extends keyof typeof ResponseSchemas ? (typeof ResponseSchemas)[Tag]["Type"] : unknown
export type PayloadOf<Tag extends RequestTag> = Schema.Struct<(typeof Requests)[Tag]>["Type"]

/** One app-wide announcement (a thread row, a note, a run starting): outside any chat's stream, and never replayed. */
export const AppEvent = Schema.Struct({ seq: Schema.Int, event: Schema.String, payload: Schema.Unknown })
export type AppEvent = typeof AppEvent.Type

const STREAMED_SCHEMAS = {
  "chat.subscribe": ChatEvent,
  "events.subscribe": AppEvent,
} as const

const unary = <Tag extends RequestTag, Success extends Schema.Top = typeof Schema.Unknown>(
  tag: Tag,
  success: Success = Schema.Unknown as unknown as Success,
) => Rpc.make(tag, { payload: Schema.Struct(Requests[tag]), success, error: RpcFailure })

const streamed = <Tag extends RequestTag, Success extends Schema.Top>(tag: Tag, success: Success) =>
  Rpc.make(tag, { payload: Schema.Struct(Requests[tag]), success, error: RpcFailure, stream: true })

type UnaryRpc<Tag extends RequestTag, Success extends Schema.Top> = ReturnType<typeof unary<Tag, Success>>
type StreamedRpc<Tag extends RequestTag, Success extends Schema.Top> = ReturnType<typeof streamed<Tag, Success>>

type RpcFor<Tag extends RequestTag> = Tag extends keyof typeof STREAMED_SCHEMAS
  ? StreamedRpc<Tag, (typeof STREAMED_SCHEMAS)[Tag]>
  : Tag extends keyof typeof ResponseSchemas
    ? UnaryRpc<Tag, (typeof ResponseSchemas)[Tag]>
    : Tag extends "chat.steer"
      ? UnaryRpc<Tag, (typeof ResponseSchemas)["chat.send"]>
      : UnaryRpc<Tag, typeof Schema.Unknown>

/**
 * Every method a client calls, derived directly from `Requests` so a new request tag can never be left out of
 * `RpcProtocol` (the chat and app-event subscriptions stream; everything else uses its `ResponseSchemas` entry or `unknown`).
 */
const allRpcs = (Object.keys(Requests) as RequestTag[]).map((tag) => {
  if (tag in STREAMED_SCHEMAS) {
    return streamed(tag, STREAMED_SCHEMAS[tag as keyof typeof STREAMED_SCHEMAS])
  }
  if (tag === "chat.steer") {
    return unary(tag, ResponseSchemas["chat.send"])
  }
  if (tag in ResponseSchemas) {
    return unary(tag, ResponseSchemas[tag as keyof typeof ResponseSchemas])
  }
  return unary(tag)
})

export const RpcProtocol = RpcGroup.make(...(allRpcs as unknown as [RpcFor<RequestTag>, ...RpcFor<RequestTag>[]])) as RpcGroup.RpcGroup<RpcFor<RequestTag>>

export type RpcProtocol = typeof RpcProtocol
