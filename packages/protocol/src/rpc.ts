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

/**
 * An ask and its answer travel one at a time: the method answers when the server has taken it, everything after that
 * is the chat's stream.
 */
const unary = <Tag extends RequestTag, Success extends Schema.Top = typeof Schema.Unknown>(
  tag: Tag,
  success: Success = Schema.Unknown as unknown as Success,
) => Rpc.make(tag, { payload: Schema.Struct(Requests[tag]), success, error: RpcFailure })

/** A method that answers with a stream: its values arrive in order, and its failure ends the stream (t3code's `stream: true`). */
const streamed = <Tag extends RequestTag, Success extends Schema.Top>(tag: Tag, success: Success) =>
  Rpc.make(tag, { payload: Schema.Struct(Requests[tag]), success, error: RpcFailure, stream: true })

/**
 * Every method a client calls, built from the one `Requests` table (phase 1). The chat subscription is a stream of
 * `ChatEvent`s in the reducer's own vocabulary, so the wire and the fold cannot disagree; the app's announcements are
 * a second stream. Everything else answers what its `ResponseSchemas` entry declares, or `unknown` where the client
 * decodes at the point it renders (`LenientArray`).
 */
export const RpcProtocol = RpcGroup.make(
  unary("chat.send", ResponseSchemas["chat.send"]),
  streamed("chat.subscribe", ChatEvent),
  streamed("events.subscribe", AppEvent),
  unary("session.configure"),
  unary("chat.abort", ResponseSchemas["chat.abort"]),
  unary("chat.steer", ResponseSchemas["chat.send"]),
  unary("ask.answer", ResponseSchemas["ask.answer"]),
  unary("session.list", ResponseSchemas["session.list"]),
  unary("session.settled", ResponseSchemas["session.settled"]),
  unary("session.search", ResponseSchemas["session.search"]),
  unary("owner.get", ResponseSchemas["owner.get"]),
  unary("session.create", ResponseSchemas["session.create"]),
  unary("thread.update", ResponseSchemas["thread.update"]),
  unary("thread.configure"),
  unary("thread.delete", ResponseSchemas["thread.delete"]),
  unary("thread.read", ResponseSchemas["thread.read"]),
  unary("session.messages", ResponseSchemas["session.messages"]),
  unary("settings.get"),
  unary("settings.update"),
  unary("models.list"),
  unary("models.refresh"),
  unary("vault.list"),
  unary("vault.set"),
  unary("vault.update"),
  unary("vault.delete"),
  unary("mcp.list"),
  unary("mcp.upsert"),
  unary("mcp.delete"),
  unary("mcp.test"),
  unary("mcp.enable"),
  unary("mcp.connectOAuth"),
  unary("mcp.freshSignIn"),
  unary("mcp.reconnect"),
  unary("mcp.tools"),
  unary("mcp.catalog"),
  unary("mcp.registrySearch"),
  unary("routine.list"),
  unary("routine.runs"),
  unary("routine.upsert"),
  unary("routine.delete"),
  unary("pipeline.list"),
  unary("pipeline.upsert"),
  unary("pipeline.delete"),
  unary("pipeline.run"),
  unary("pipeline.runs"),
  unary("workspace.list"),
  unary("workspace.read"),
  unary("workspace.write"),
  unary("workspace.delete"),
  unary("surface.list"),
  unary("surface.get"),
  unary("surface.action", ResponseSchemas["surface.action"]),
  unary("surface.close"),
  unary("surface.delete"),
  unary("task.list"),
  unary("task.decide"),
  unary("task.delete"),
  unary("deliverable.list"),
  unary("deliverable.delete"),
  unary("proactive.sync"),
  unary("notifications.list"),
  unary("notifications.flush"),
  unary("skill.list"),
  unary("skill.upsert"),
  unary("skill.update"),
  unary("skill.import"),
  unary("skill.delete"),
  unary("file.list", ResponseSchemas["file.list"]),
  unary("file.delete", ResponseSchemas["file.delete"]),
  unary("push.subscribe"),
  unary("push.list"),
  unary("push.unsubscribe"),
  unary("notes.list"),
  unary("notes.put"),
  unary("notes.read"),
  unary("notes.drop"),
  unary("memory.get"),
  unary("memory.search"),
  unary("memory.topics"),
  unary("memory.deleteTopic"),
)

export type RpcProtocol = typeof RpcProtocol
