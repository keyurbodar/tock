import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Queue from "effect/Queue"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import { RpcSerialization, RpcServer } from "effect/rpc"
import { Socket, SocketServer } from "effect/socket"
import { RpcFailure, RpcProtocol, type AppEvent, type ChatEvent, type RequestTag } from "@tock/protocol"

/** Where an accepted socket's frames go: every method answers what the durable object computes, or a typed refusal. */
export interface TockCommands {
  /** One request, as the socket answered it before the transport moved to RPC. */
  readonly request: (tag: RequestTag, payload: Record<string, unknown>) => Promise<unknown>
  /** One chat's stream: snapshot, the changes after the client's cursor, then live. */
  readonly chatEvents: (payload: { readonly sessionId?: string; readonly cursor?: number; readonly streamId?: string; readonly seq?: number }) => Stream.Stream<ChatEvent, RpcFailure>
  /** The app's announcements (a thread row changed, a note was raised): live only, never replayed. */
  readonly appEvents: () => Stream.Stream<AppEvent, RpcFailure>
}

const failure = (cause: unknown): RpcFailure =>
  new RpcFailure({
    code: cause instanceof Error && "code" in cause && typeof cause.code === "string" ? cause.code : "request_failed",
    message: cause instanceof Error ? cause.message : String(cause),
  })

/** One handler per method: the unary ones ask the durable object, the two streams subscribe to its buses. */
const handlers = (command: TockCommands): Record<string, (payload: unknown) => unknown> =>
  Object.fromEntries(
    [...RpcProtocol.requests.keys()].map((tag) => [
      tag,
      (payload: unknown) =>
        tag === "events.subscribe"
          ? command.appEvents()
          : tag === "chat.subscribe"
            ? command.chatEvents((payload ?? {}) as Parameters<TockCommands["chatEvents"]>[0])
            : Effect.tryPromise({ try: () => command.request(tag as RequestTag, (payload ?? {}) as Record<string, unknown>), catch: failure }),
    ]),
  )

/** A placeholder address: the durable object is not a listening server, it accepts sockets from the platform. */
const address = { _tag: "UnixAddress", path: "tock-durable-object" } as const

/** The envelope tags this transport carries (effect/rpc's `FromClientEncoded`). Everything else is a frame nobody here can read. */
const ENVELOPE = new Set(["Request", "Ack", "Interrupt", "Ping", "Eof"])

const decoder = new TextDecoder()

const asText = (data: unknown): string | null => {
  if (typeof data === "string") return data
  if (data instanceof Uint8Array) return decoder.decode(data)
  if (data instanceof ArrayBuffer) return decoder.decode(new Uint8Array(data))
  return null
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null

/** What is wrong with one frame, and the request id to answer under; null when the transport can decode it. */
const frameProblem = (frame: unknown): { readonly id: string | number } | null => {
  const value = asRecord(frame)
  if (value === null) return { id: "invalid_frame" }
  const id = typeof value.id === "string" || typeof value.id === "number" ? value.id : "invalid_frame"
  if (typeof value._tag !== "string" || !ENVELOPE.has(value._tag)) return { id }
  if (value._tag === "Request" && (typeof value.tag !== "string" || !RpcProtocol.requests.has(value.tag))) return { id }
  return null
}

/**
 * The refusal a frame the server cannot read is answered with, in the shape a method's own failure travels in: a
 * `RpcFailure` with `code: "invalid_frame"`, the code the socket answered a malformed frame with before the transport
 * moved to the group. Small on purpose, so workerd never sees a frame it has to close over.
 */
const refused = (requestId: string | number): string =>
  JSON.stringify({
    _tag: "Exit",
    requestId,
    exit: { _tag: "Failure", cause: [{ _tag: "Fail", error: { _tag: "RpcFailure", code: "invalid_frame", message: "Not a Tock RPC frame" } }] },
  })

/**
 * Reads every frame before the protocol does, and answers one it could not decode itself with a typed refusal. A
 * protocol defect would end the client's whole connection over a single bad frame; a client from before the transport
 * moved to the RPC group (or a tab that raced a deploy) gets one failed request and keeps its socket.
 *
 * The listen starts here, at accept, and holds frames until the protocol's reader arrives: a browser writes its first
 * request as soon as the socket opens, and a frame delivered before any listener is attached is a frame lost.
 */
const guard = (ws: WebSocket): Socket.WebSocketLike => {
  const inner = ws as unknown as Socket.WebSocketLike
  const waiting: Socket.WebSocketEvent[] = []
  let deliver: ((event: Socket.WebSocketEvent) => void) | undefined
  inner.addEventListener("message", (event) => {
    const text = asText(event.data)
    if (text !== null) {
      let decoded: unknown
      try {
        decoded = JSON.parse(text)
      } catch {
        ws.send(refused("invalid_frame"))
        return
      }
      const frames = Array.isArray(decoded) ? decoded : [decoded]
      const problem = frames.map(frameProblem).find((held) => held !== null)
      if (problem) {
        ws.send(refused(problem.id))
        return
      }
    }
    if (deliver === undefined) {
      waiting.push(event)
      return
    }
    deliver(event)
  })
  return {
    get readyState() {
      return inner.readyState
    },
    send: (data) => inner.send(data),
    close: (code, reason) => inner.close(code, reason),
    removeEventListener: (type, listener) => {
      if (type === "message" && deliver === listener) deliver = undefined
      inner.removeEventListener(type, listener)
    },
    addEventListener: (type, listener, options) => {
      if (type !== "message") return inner.addEventListener(type, listener, options)
      deliver = listener
      for (const event of waiting.splice(0)) listener(event)
    },
  } as Socket.WebSocketLike
}

/** Runs `task` after the current fiber step, so a runtime is never torn down from inside itself. */
const queueMicrotaskUnsafe = (task: () => void): void => {
  Effect.runFork(Effect.yieldNow.pipe(Effect.andThen(Effect.sync(task))))
}

export interface RpcHost {
  /** Hands an accepted platform websocket to the protocol; its frames are read until the socket closes. */
  readonly attach: (ws: WebSocket) => void
  readonly open: () => number
  readonly stop: () => void
}

/**
 * Builds the RPC server once per durable object and hands it every accepted websocket: the socket server is a queue of
 * accepted sockets, and the protocol decodes each frame into the method the group declares (t3code's
 * `RpcServer.make(RpcGroup)` over a websocket, with the platform's upgrade replaced by the durable object's `accept()`).
 * The runtime is forked here and lives until the durable object is evicted.
 */
export const start = (command: TockCommands): RpcHost => {
  const sockets = Effect.runSync(Queue.unbounded<Socket.Socket>())
  const scope = Scope.makeUnsafe()
  let open = 0
  let stopped = false
  let scheduled = false

  const server = SocketServer.SocketServer.of({
    address: address as never,
    run: (handler: (socket: Socket.Socket) => Effect.Effect<unknown, never, Scope.Scope>) =>
      Stream.runForEach(Stream.fromQueue(sockets), (socket) => Effect.scoped(handler(socket))).pipe(Effect.orDie, Effect.andThen(Effect.never)),
  } as unknown as Parameters<typeof SocketServer.SocketServer.of>[0])

  const layer = Layer.effect(RpcServer.Protocol)(
    RpcServer.makeProtocolSocketServer.pipe(Effect.provideService(SocketServer.SocketServer, server)),
  ).pipe(Layer.provide(RpcSerialization.layerJson))

  const built = Effect.runSync(Layer.build(layer).pipe(Effect.provideService(Scope.Scope, scope)))
  const protocol = Context.get(built, RpcServer.Protocol)
  const handlerContext = Effect.runSync(RpcProtocol.toHandlers(handlers(command) as never))
  const serving = Effect.runFork(
    // t3code's WS_RPC_SERVER_OPTIONS (apps/server/src/ws.ts:3806-3811: "Default socket-level Defect frames end every
    // pending client request"): one request's defect ends that request, never the connection.
    RpcServer.make(RpcProtocol, { disableTracing: true, disableFatalDefects: true }).pipe(Effect.provide(Context.merge(handlerContext, Context.make(RpcServer.Protocol, protocol)))),
  )

  const stop = (): void => {
    stopped = true
    Effect.runFork(Fiber.interrupt(serving))
    Effect.runSync(Scope.close(scope, Exit.void))
  }

  return {
    open: () => open,
    stop,
    attach: (ws: WebSocket): void => {
      open += 1
      const accept: Effect.Effect<Socket.WebSocketLike, Socket.SocketError, Scope.Scope> = Effect.acquireRelease(
        Effect.succeed(guard(ws)),
        (socket) =>
          Effect.sync(() => {
            try {
              socket.close(1000)
            } catch {
              // already closed
            }
            open -= 1
            // The last socket leaving frees the runtime: a durable object that is done talking holds no fiber. Stopping
            // from a task of its own runtime would close the scope the current fiber runs in, so it is deferred a tick.
            if (open === 0 && !stopped && !scheduled) {
              scheduled = true
              // oxlint-disable-next-line typescript/no-unsafe-type-assertion
              queueMicrotaskUnsafe(() => {
                scheduled = false
                if (open === 0 && !stopped) stop()
              })
            }
          }),
      )
      Queue.offerUnsafe(sockets, Effect.runSync(Socket.fromWebSocket(accept, { disableReconnects: true })))
    },
  }
}
