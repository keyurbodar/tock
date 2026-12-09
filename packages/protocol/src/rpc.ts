import * as Option from "effect/Option"
import * as Rpc from "effect/rpc/Rpc"
import * as RpcGroup from "effect/rpc/RpcGroup"
import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import * as SchemaTransformation from "effect/SchemaTransformation"
import { ChatEvent } from "./chat"
import { Fallback, Open } from "./lenient"
import { Requests, type RequestTag } from "./requests"
import {
  ArtifactRecordSchema,
  ArtifactRecords,
  ArtifactRefreshResultSchema,
  ArtifactUpdatedPayload,
  ArtifactVersionSchema,
  ArtifactVersions,
  CatalogExploreResponse,
  CatalogSourceRecord,
  CatalogSourceRecords,
  DomainChangedPayload,
  Entries,
  FileRows,
  McpServerViews,
  NeedsKind,
  PluginRecord,
  PluginRecords,
  QueuedSend,
  RoutineRecordSchema,
  RoutineRecords,
  RunFailure,
  SessionList,
  SkillRecords,
  SubagentRecord,
  SubagentRecords,
  ThreadMeta,
  ThreadPage,
  WorkspaceFileEntries,
  WorkspaceFileEntry,
  WorkspaceFolderEntries,
  WorkspaceFolderEntry,
  WorkspaceMoveResult,
  WorkspaceReadResult,
  WorkspaceRollbackResult,
  WorkspaceSearchHits,
  WorkspaceUpdatedPayload,
} from "./schema"
import type { SurfaceDocument } from "./surface/types"

/**
 * A request the server refused, with the code it used to answer a socket frame and the sentence the UI shows
 * (t3code's per-method error schemas, one error for the methods that fail the same way).
 */
class RpcFailure extends Schema.TaggedError<RpcFailure, { readonly brand: unique symbol }>()("RpcFailure", {
  code: Schema.String,
  message: Schema.String,
}) {}

/** What this client's asks can answer: the response schema per tag, and `unknown` where one is not written yet. */
const ResponseSchemas = {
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
  "thread.configure": Open({
    brief: Schema.NullOr(Schema.String),
    model: Schema.NullOr(Schema.String),
    thinkingLevel: Schema.NullOr(Schema.String),
    allowedMcp: Schema.NullOr(Schema.Array(Schema.String)),
    allowedSkills: Schema.NullOr(Schema.Array(Schema.String)),
    emailAlias: Schema.NullOr(Schema.String),
  }),
  "file.list": FileRows,
  "session.messages": Entries,
  "thread.delete": Schema.Struct({ deleted: Schema.Boolean }),
  "thread.read": Schema.Struct({ threadId: Schema.String, meta: Schema.NullOr(ThreadMeta) }),
  "file.delete": Schema.Struct({ deleted: Schema.Boolean }),
  "workspace.list": Schema.Struct({
    files: WorkspaceFileEntries,
    folders: Schema.optional(WorkspaceFolderEntries),
  }),
  "workspace.read": WorkspaceReadResult,
  "workspace.write": WorkspaceFileEntry,
  "workspace.delete": Schema.Struct({
    deleted: Schema.Boolean,
    deletedCount: Schema.optional(Schema.Int),
  }),
  "workspace.move": WorkspaceMoveResult,
  "workspace.mkdir": WorkspaceFolderEntry,
  "workspace.rollback": WorkspaceRollbackResult,
  "workspace.search": Schema.Struct({ hits: WorkspaceSearchHits }),
  "subagent.list": Schema.Struct({
    subagents: SubagentRecords,
    parent: Schema.NullOr(Schema.Struct({ id: Schema.String, title: Schema.String })),
  }),
  "subagent.stop": Schema.Struct({ stopped: Schema.Boolean, taskId: Schema.String }),
  "subagent.stopAll": Schema.Struct({ stoppedIds: Schema.Array(Schema.String) }),
  "surface.action": Schema.Struct({
    ok: Schema.Boolean,
    event: Schema.optional(Schema.String),
    surfaceId: Schema.optional(Schema.String),
    version: Schema.optional(Schema.Int),
    error: Schema.optional(Schema.String),
  }),
  "artifact.list": Schema.Struct({ artifacts: ArtifactRecords }),
  "artifact.get": Schema.Struct({ artifact: Schema.NullOr(ArtifactRecordSchema) }),
  "artifact.theme.update": Schema.Struct({ artifact: ArtifactRecordSchema }),
  "artifact.refresh": ArtifactRefreshResultSchema,
  "artifact.publish": Schema.Struct({ version: ArtifactVersionSchema, artifact: ArtifactRecordSchema }),
  "artifact.versions": Schema.Struct({ versions: ArtifactVersions }),
  "artifact.rollback": Schema.Struct({ version: ArtifactVersionSchema, artifact: ArtifactRecordSchema }),
  "artifact.delete": Schema.Struct({ deleted: Schema.Boolean }),
  "catalog.sources.list": CatalogSourceRecords,
  "catalog.sources.add": CatalogSourceRecord,
  "catalog.sources.toggle": CatalogSourceRecord,
  "catalog.sources.remove": Schema.Struct({ deleted: Schema.Boolean }),
  "catalog.explore": CatalogExploreResponse,
  "catalog.refresh": Schema.Struct({ refreshed: Schema.Int, sources: CatalogSourceRecords }),
  "catalog.tools": Schema.Struct({
    tools: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        slug: Schema.optionalKey(Schema.String),
        description: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
  "plugin.list": PluginRecords,
  "plugin.install": PluginRecord,
  "plugin.toggle": PluginRecord,
  "plugin.uninstall": Schema.Struct({ deleted: Schema.Boolean }),
  "plugin.refresh": PluginRecord,
  "plugin.readFile": Schema.Struct({ path: Schema.String, content: Schema.String }),
  "plugin.upload": Schema.Struct({
    kind: Schema.Literals(["plugin", "skill"]),
    slug: Schema.String,
    name: Schema.String,
  }),
  "routine.list": RoutineRecords,
  "routine.upsert": RoutineRecordSchema,
  "routine.runNow": Schema.Struct({ started: Schema.Boolean, routineId: Schema.String }),
  "skill.list": SkillRecords,
  "mcp.list": McpServerViews,
  "mcp.composioToolkit": Schema.Struct({
    hubConnected: Schema.Boolean,
    connected: Schema.Boolean,
    status: Schema.String,
    redirectUrl: Schema.optionalKey(Schema.String),
    accountId: Schema.optionalKey(Schema.String),
    accounts: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          label: Schema.optionalKey(Schema.String),
          status: Schema.optionalKey(Schema.String),
        }),
      ),
    ),
    manageUrl: Schema.optionalKey(Schema.String),
    message: Schema.optionalKey(Schema.String),
  }),
} as const

export type ResponseOf<Tag extends RequestTag> = Tag extends keyof typeof ResponseSchemas ? (typeof ResponseSchemas)[Tag]["Type"] : unknown
export type PayloadOf<Tag extends RequestTag> = Schema.Struct<(typeof Requests)[Tag]>["Type"]

const SurfaceDocumentPayload = Schema.declare<SurfaceDocument>(
  (value): value is SurfaceDocument =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "string" &&
    Array.isArray((value as { layout?: unknown }).layout),
)

const OtherServerEvent = Schema.Literals([
  "thread.created",
  "thread.configured",
  "threads.settled",
  "deliverable.published",
  "task.updated",
  "notification.queued",
  "notification.push",
  "notification.digest",
  "mcp.failure",
  "subagent.status",
  "notes.sync",
])

const UnknownAppEvent = Schema.Struct({
  seq: Schema.Int,
  event: Schema.String,
  payload: Schema.Unknown,
}).pipe(
  Schema.decodeTo(
    Schema.Struct({
      seq: Schema.Int,
      event: Schema.Literal("unknown"),
      name: Schema.String,
      payload: Schema.Unknown,
    }),
    SchemaTransformation.transform({
      decode: (raw) => ({ seq: raw.seq, event: "unknown" as const, name: raw.event, payload: raw.payload }),
      encode: (decoded) => ({ seq: decoded.seq, event: decoded.name, payload: decoded.payload }),
    }),
  ),
)

const LenientOptional = <S extends Schema.Codec<any, any, never, never>>(schema: S) => {
  const decodeValue = Schema.decodeUnknownOption(schema)
  const encodeValue = Schema.encodeUnknownOption(schema)
  return Schema.optional(
    Schema.Unknown.pipe(
      Schema.decodeTo(Schema.UndefinedOr(Schema.toType(schema)), {
        decode: SchemaGetter.transform((value: unknown) =>
          value === undefined || value === null ? undefined : Option.getOrUndefined(decodeValue(value)),
        ),
        encode: SchemaGetter.transform((value: S["Type"] | undefined) =>
          value === undefined ? undefined : Option.getOrElse(encodeValue(value), () => value as unknown),
        ),
      }),
    ),
  )
}

const emptyThreadMeta: ThreadMeta = {
  title: null,
  titleSource: null,
  icon: null,
  tone: null,
  readAt: 0,
  pinned: false,
  pinnedAt: null,
  archived: false,
  settledAt: null,
  unread: false,
  folder: null,
  snoozedUntil: null,
}

/** One app-wide announcement (a thread row, a surface, a run starting): outside any chat's stream, and never replayed. */
export const AppEvent = Schema.Union([
  Schema.Struct({ seq: Schema.Int, event: Schema.Literal("surface.updated"), payload: SurfaceDocumentPayload }),
  Schema.Struct({
    seq: Schema.Int,
    event: Schema.Literal("thread.meta"),
    payload: Schema.Struct({ threadId: Schema.String, meta: Fallback(ThreadMeta, emptyThreadMeta) }),
  }),
  Schema.Struct({
    seq: Schema.Int,
    event: Schema.Literal("session.needs"),
    payload: Open({
      sessionId: Schema.String,
      needs: Fallback(Schema.NullOr(Schema.String), null),
      needsKind: Fallback(Schema.NullOr(NeedsKind), null),
    }),
  }),
  Schema.Struct({
    seq: Schema.Int,
    event: Schema.Literal("session.status"),
    payload: Open({
      sessionId: Schema.String,
      busy: Fallback(Schema.Boolean, false),
      failure: LenientOptional(RunFailure),
      failureKind: LenientOptional(Schema.String),
      failureHint: LenientOptional(Schema.String),
      retryable: LenientOptional(Schema.Boolean),
    }),
  }),
  Schema.Struct({
    seq: Schema.Int,
    event: Schema.Literal("session.error"),
    payload: Open({ sessionId: Schema.String, error: Fallback(Schema.String, "") }),
  }),
  Schema.Struct({
    seq: Schema.Int,
    event: Schema.Literal("workspace.updated"),
    payload: WorkspaceUpdatedPayload,
  }),
  Schema.Struct({
    seq: Schema.Int,
    event: Schema.Literal("artifact.updated"),
    payload: ArtifactUpdatedPayload,
  }),
  Schema.Struct({
    seq: Schema.Int,
    event: Schema.Literal("domain.changed"),
    payload: DomainChangedPayload,
  }),
  Schema.Struct({
    seq: Schema.Int,
    event: Schema.Literal("subagent.updated"),
    payload: SubagentRecord,
  }),
  Schema.Struct({ seq: Schema.Int, event: OtherServerEvent, payload: Schema.Unknown }),
  UnknownAppEvent,
])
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
