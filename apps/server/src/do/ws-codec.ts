import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { RpcProtocol, type AppEvent, type ChatEvent, type RequestTag, type UnaryTag } from "@kiko/protocol"
import type { PiError } from "./DoInstance.js"

export const OWNER_WS_TAG = "kiko-owner"

export type RpcRequestId = string | number

export interface ChatSubEntry {
  readonly requestId: RpcRequestId
  readonly threadId: string
  readonly seenSeq: number
  readonly seenRev: number
}

export interface SocketAttachment {
  readonly owner: string
  readonly chatSubs: readonly ChatSubEntry[]
  readonly appSubIds: readonly RpcRequestId[]
}

export interface ChatSubscribePayload {
  readonly sessionId?: string
  readonly cursor?: number
  readonly streamId?: string
  readonly seq?: number
}

/** What a socket's frames ask the DO for; each may fail with anything, which the socket gets back as a failure frame. */
export interface HibernatableRpcCommands {
  /** A unary method; a refusal arrives as a defect carrying the Error the RPC server answered with. */
  readonly request: (tag: UnaryTag, payload: Record<string, unknown>) => Effect.Effect<unknown>
  readonly subscribeChat: (ws: WebSocket, requestId: RpcRequestId, payload: ChatSubscribePayload) => Effect.Effect<void, PiError>
  readonly subscribeEvents: (ws: WebSocket, requestId: RpcRequestId) => Effect.Effect<void>
  readonly unsubscribe: (ws: WebSocket, requestId: RpcRequestId) => Effect.Effect<void>
}

const ENVELOPE = new Set(["Request", "Ack", "Interrupt", "Ping", "Eof"])
const decoder = new TextDecoder()

const payloadDecoders = new Map<string, (input: unknown) => unknown>()
for (const [tag, rpc] of RpcProtocol.requests.entries()) {
  payloadDecoders.set(tag, Schema.decodeUnknownSync(Schema.toCodecJson(rpc.payloadSchema as Schema.Codec<unknown, unknown, never, never>)))
}

const asText = (data: unknown): string | null => {
  if (typeof data === "string") return data
  if (data instanceof Uint8Array) return decoder.decode(data)
  if (data instanceof ArrayBuffer) return decoder.decode(new Uint8Array(data))
  return null
}

const isRequestId = (value: unknown): value is RpcRequestId =>
  typeof value === "string" || typeof value === "number"

const frameProblem = (frame: unknown): { readonly id: RpcRequestId } | null => {
  if (!Predicate.isObject(frame)) return { id: "invalid_frame" }
  const value = frame
  const id: RpcRequestId = isRequestId(value.id) ? value.id : "invalid_frame"
  if (typeof value._tag !== "string" || !ENVELOPE.has(value._tag)) return { id }
  if (value._tag === "Request" && (!isRequestId(value.id) || typeof value.tag !== "string" || !RpcProtocol.requests.has(value.tag))) {
    return { id }
  }
  return null
}

// Wire frames match effect/rpc's FromServerEncoded JSON codec (RpcSerialization.layerJson) so RpcClient decodes them unchanged.
const encodeSuccess = (requestId: RpcRequestId, value: unknown): string =>
  JSON.stringify({
    _tag: "Exit",
    requestId,
    exit: { _tag: "Success", value },
  })

const encodeFailure = (requestId: RpcRequestId, code: string, message: string): string =>
  JSON.stringify({
    _tag: "Exit",
    requestId,
    exit: {
      _tag: "Failure",
      cause: [{ _tag: "Fail", error: { _tag: "RpcFailure", code, message } }],
    },
  })

const encodeInterruptExit = (requestId: RpcRequestId): string =>
  JSON.stringify({
    _tag: "Exit",
    requestId,
    exit: {
      _tag: "Failure",
      cause: [{ _tag: "Interrupt", fiberId: null }],
    },
  })

export const encodeChunk = (requestId: RpcRequestId, values: readonly (ChatEvent | AppEvent)[]): string =>
  JSON.stringify({
    _tag: "Chunk",
    requestId,
    values,
  })

export const encodeChunkPreSerialized = (requestId: RpcRequestId, valuesJson: string): string =>
  `{"_tag":"Chunk","requestId":${JSON.stringify(requestId)},"values":${valuesJson}}`

const encodePong = (): string => JSON.stringify({ _tag: "Pong" })

const encodeRefused = (requestId: RpcRequestId): string =>
  encodeFailure(requestId, "invalid_frame", "Not a Kiko RPC frame")

export const safeSend = (ws: WebSocket, data: string): boolean => {
  if (ws.readyState !== 1) return false
  try {
    ws.send(data)
    return true
  } catch {
    try {
      ws.close(1011)
    } catch {
      return false
    }
    return false
  }
}

/** Cloudflare WebSocket serializeAttachment hard limit is 2,048 bytes (structured clone); stay comfortably under it. */
const MAX_ATTACHMENT_JSON_BYTES = 1_750

const compactAttachment = (attachment: SocketAttachment): SocketAttachment => {
  // Deduplicate chatSubs by threadId (keeping newest entry) and appSubIds.
  const byThread = new Map<string, ChatSubEntry>()
  for (const sub of attachment.chatSubs) byThread.set(sub.threadId, sub)
  let chatSubs = [...byThread.values()]
  const appSubIds = [...new Set(attachment.appSubIds)].slice(-4)
  let next: SocketAttachment = { owner: attachment.owner, chatSubs, appSubIds }
  while (chatSubs.length > 1 && JSON.stringify(next).length > MAX_ATTACHMENT_JSON_BYTES) {
    chatSubs = chatSubs.slice(1)
    next = { owner: attachment.owner, chatSubs, appSubIds }
  }
  return next
}

export const readAttachment = (ws: WebSocket): SocketAttachment => {
  try {
    const raw = ws.deserializeAttachment() as Partial<SocketAttachment> | null | undefined
    if (raw && typeof raw === "object") {
      return {
        owner: typeof raw.owner === "string" ? raw.owner : "",
        chatSubs: Array.isArray(raw.chatSubs) ? raw.chatSubs : [],
        appSubIds: Array.isArray(raw.appSubIds) ? raw.appSubIds : [],
      }
    }
  } catch {
    // Corrupted or closed socket attachment falls back cleanly to empty state.
  }
  return { owner: "", chatSubs: [], appSubIds: [] }
}

export const writeAttachment = (ws: WebSocket, attachment: SocketAttachment): void => {
  if (ws.readyState !== 1) return
  const compacted = compactAttachment(attachment)
  let persisted: SocketAttachment | null = compacted
  try {
    ws.serializeAttachment(compacted)
  } catch {
    // Last-resort minimal write keeping only the most recent sub so we never crash broadcasts or onView.
    persisted = {
      owner: compacted.owner.slice(0, 128),
      chatSubs: compacted.chatSubs.slice(-1),
      appSubIds: compacted.appSubIds.slice(-1),
    }
    try {
      ws.serializeAttachment(persisted)
    } catch {
      persisted = null
      // Socket closed or unrecoverable; ignore.
    }
  }
  if (persisted === null) return
  if (attachment.appSubIds.length > persisted.appSubIds.length) {
    for (const id of new Set(attachment.appSubIds)) {
      if (!persisted.appSubIds.includes(id)) safeSend(ws, encodeSuccess(id, undefined))
    }
  }
  // Any chatSub dropped by compaction must get a terminal Exit for its
  // requestId, otherwise the client's stream starves silently instead of
  // completing (which is its cue to resubscribe).
  const keptRequestIds = new Set(persisted.chatSubs.map((sub) => sub.requestId))
  for (const sub of attachment.chatSubs) {
    if (!keptRequestIds.has(sub.requestId)) {
      safeSend(ws, encodeSuccess(sub.requestId, undefined))
    }
  }
}

const errorDetails = (cause: unknown): { readonly code: string; readonly message: string } => ({
  code: cause instanceof Error && "code" in cause && typeof cause.code === "string" ? cause.code : "request_failed",
  message: cause instanceof Error ? cause.message : String(cause),
})

/** The frames a socket message carries, or undefined when it was answered already (ping, garbage, a bad envelope). */
const readFrames = (ws: WebSocket, raw: string | ArrayBuffer): ReadonlyArray<Record<string, unknown>> | undefined => {
  const text = asText(raw)
  if (text === null) {
    safeSend(ws, encodeRefused("invalid_frame"))
    return undefined
  }
  if (text === "ping") {
    safeSend(ws, "pong")
    return undefined
  }
  let decoded: unknown
  try {
    decoded = JSON.parse(text)
  } catch {
    safeSend(ws, encodeRefused("invalid_frame"))
    return undefined
  }
  const frames = Array.isArray(decoded) ? decoded : [decoded]
  const problem = frames.map(frameProblem).find((held) => held !== null)
  if (problem) {
    safeSend(ws, encodeRefused(problem.id))
    return undefined
  }
  return frames as ReadonlyArray<Record<string, unknown>>
}

/** A request frame's payload, decoded with its method's schema, or why it could not be. */
const decodePayload = (tag: RequestTag, raw: unknown): { readonly payload: Record<string, unknown> } | { readonly problem: string } => {
  try {
    const decode = payloadDecoders.get(tag)
    const parsed = decode ? decode(raw ?? {}) : (raw ?? {})
    if (!Predicate.isObject(parsed)) throw new Error("RPC payload must be an object")
    return { payload: parsed }
  } catch (cause) {
    return { problem: cause instanceof Error ? cause.message : String(cause) }
  }
}

/** Answers a request with its exit: the value it succeeded with, or the code and message of what failed (or died). */
const answer = <A, E>(ws: WebSocket, id: RpcRequestId, exit: Exit.Exit<A, E>, encode: (value: A) => string): void => {
  if (Exit.isSuccess(exit)) {
    safeSend(ws, encode(exit.value))
    return
  }
  const err = errorDetails(Cause.squash(exit.cause))
  safeSend(ws, encodeFailure(id, err.code, err.message))
}

export const dispatchWebSocketMessage = Effect.fn("Socket.dispatch")(function* (
  ws: WebSocket,
  raw: string | ArrayBuffer,
  commands: HibernatableRpcCommands,
) {
  const frames = readFrames(ws, raw)
  if (frames === undefined) return
  for (const frame of frames) {
    switch (frame._tag) {
      case "Ping": {
        safeSend(ws, encodePong())
        break
      }
      case "Ack":
      case "Eof": {
        break
      }
      case "Interrupt": {
        if (isRequestId(frame.requestId)) {
          yield* commands.unsubscribe(ws, frame.requestId)
          safeSend(ws, encodeInterruptExit(frame.requestId))
        }
        break
      }
      case "Request": {
        const id = frame.id as RpcRequestId
        const tag = frame.tag as RequestTag
        const isNotification = frame.isNotification === true
        const discard = frame.discard === true
        const decoded = decodePayload(tag, frame.payload)
        if ("problem" in decoded) {
          if (!isNotification) safeSend(ws, encodeFailure(id, "invalid_payload", decoded.problem))
          break
        }
        if (tag === "chat.subscribe") {
          const exit = yield* Effect.exit(commands.subscribeChat(ws, id, decoded.payload as ChatSubscribePayload))
          if (Exit.isFailure(exit)) answer(ws, id, exit, () => "")
          break
        }
        if (tag === "events.subscribe") {
          const exit = yield* Effect.exit(commands.subscribeEvents(ws, id))
          if (Exit.isFailure(exit)) answer(ws, id, exit, () => "")
          break
        }
        const exit = yield* Effect.exit(commands.request(tag, decoded.payload))
        if (!isNotification) answer(ws, id, exit, (result) => encodeSuccess(id, discard ? undefined : result))
        break
      }
    }
  }
})
