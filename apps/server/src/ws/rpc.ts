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
    RpcServer.make(RpcProtocol, { disableTracing: true }).pipe(Effect.provide(Context.merge(handlerContext, Context.make(RpcServer.Protocol, protocol)))),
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
        Effect.succeed(ws as unknown as Socket.WebSocketLike),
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
