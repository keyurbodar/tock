import * as Schema from "effect/Schema"
import { RpcProtocol, type AppEvent, type ChatEvent, type RequestTag } from "@kiko/protocol"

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

export interface HibernatableRpcCommands {
  readonly request: (tag: RequestTag, payload: Record<string, unknown>) => Promise<unknown>
  readonly subscribeChat: (ws: WebSocket, requestId: RpcRequestId, payload: ChatSubscribePayload) => Promise<void>
  readonly subscribeEvents: (ws: WebSocket, requestId: RpcRequestId) => void
  readonly unsubscribe: (ws: WebSocket, requestId: RpcRequestId) => void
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

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null

const isRequestId = (value: unknown): value is RpcRequestId =>
  typeof value === "string" || typeof value === "number"

const frameProblem = (frame: unknown): { readonly id: RpcRequestId } | null => {
  const value = asRecord(frame)
  if (value === null) return { id: "invalid_frame" }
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

export const dispatchWebSocketMessage = async (
  ws: WebSocket,
  raw: string | ArrayBuffer,
  commands: HibernatableRpcCommands,
): Promise<void> => {
  const text = asText(raw)
  if (text === null) {
    safeSend(ws, encodeRefused("invalid_frame"))
    return
  }
  if (text === "ping") {
    safeSend(ws, "pong")
    return
  }

  let decoded: unknown
  try {
    decoded = JSON.parse(text)
  } catch {
    safeSend(ws, encodeRefused("invalid_frame"))
    return
  }

  const frames = Array.isArray(decoded) ? decoded : [decoded]
  const problem = frames.map(frameProblem).find((held) => held !== null)
  if (problem) {
    safeSend(ws, encodeRefused(problem.id))
    return
  }

  for (const rawFrame of frames) {
    const frame = rawFrame as Record<string, unknown>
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
          commands.unsubscribe(ws, frame.requestId)
          safeSend(ws, encodeInterruptExit(frame.requestId))
        }
        break
      }
      case "Request": {
        const id = frame.id as RpcRequestId
        const tag = frame.tag as RequestTag
        const isNotification = frame.isNotification === true
        const discard = frame.discard === true
        const decodePayload = payloadDecoders.get(tag)
        let payload: Record<string, unknown>
        try {
          const parsed = decodePayload ? decodePayload(frame.payload ?? {}) : (frame.payload ?? {})
          const record = asRecord(parsed)
          if (record === null) throw new Error("RPC payload must be an object")
          payload = record
        } catch (cause) {
          if (!isNotification) {
            safeSend(ws, encodeFailure(id, "invalid_payload", cause instanceof Error ? cause.message : String(cause)))
          }
          break
        }

        if (tag === "chat.subscribe") {
          try {
            await commands.subscribeChat(ws, id, payload as ChatSubscribePayload)
          } catch (cause) {
            const err = errorDetails(cause)
            safeSend(ws, encodeFailure(id, err.code, err.message))
          }
          break
        }

        if (tag === "events.subscribe") {
          try {
            commands.subscribeEvents(ws, id)
          } catch (cause) {
            const err = errorDetails(cause)
            safeSend(ws, encodeFailure(id, err.code, err.message))
          }
          break
        }

        try {
          const result = await commands.request(tag, payload)
          if (!isNotification) {
            safeSend(ws, encodeSuccess(id, discard ? undefined : result))
          }
        } catch (cause) {
          if (!isNotification) {
            const err = errorDetails(cause)
            safeSend(ws, encodeFailure(id, err.code, err.message))
          }
        }
        break
      }
    }
  }
}
