import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import { RpcClient, RpcClientError, RpcSerialization } from "effect/rpc"
import { Socket } from "effect/socket"
import { RpcProtocol, type AppEvent, type ChatEvent, type PayloadOf, type RequestTag, type ResponseOf } from "@tock/protocol"

export type ConnectionState = "connecting" | "open" | "closed" | "unauthorized"

/** A call the server refused or the socket lost, in the shape the app already reads (`code` first). */
export class RequestError extends Schema.TaggedError<RequestError, { readonly brand: unique symbol }>()("RequestError", {
  code: Schema.String,
  message: Schema.String,
}) {}

const RECONNECT_BASE_MS = 400
const RECONNECT_MAX_MS = 8000
const PING_INTERVAL = "15 seconds"
const PING_TIMEOUT = "15 seconds"

/** A method of the group's client: unary methods answer an effect, the two subscriptions answer a stream. */
type Method = (payload: never) => Effect.Effect<unknown, RpcClientError.RpcClientError | RequestError> | Stream.Stream<unknown, RpcClientError.RpcClientError | RequestError>

/** One subscription, registered once and started again on every connection. */
interface Subscription {
  readonly tag: RequestTag
  /** The payload as it stands at each (re)subscribe: a chat resumes from the cursor it holds now. */
  readonly read: () => unknown
  readonly onEvent: (event: never) => void
  fiber: Fiber.Fiber<unknown, unknown> | null
}

const asError = (cause: unknown): RequestError =>
  Schema.is(RequestError)(cause) ? cause : new RequestError({ code: "failed", message: cause instanceof Error ? cause.message : String(cause) })

/**
 * Time the tab has been visible since a mark. Background tabs throttle or freeze timers (Chrome to about once a minute,
 * Safari entirely), so a deadline measured in wall time expires while a healthy socket waits for the tab to come back.
 */
let hiddenTotal = 0
let hiddenAt: number | undefined = document.hidden ? performance.now() : undefined
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt ??= performance.now()
  else if (hiddenAt !== undefined) (hiddenTotal += performance.now() - hiddenAt), (hiddenAt = undefined)
})
const hiddenSoFar = () => hiddenTotal + (hiddenAt === undefined ? 0 : performance.now() - hiddenAt)

/** Calls `expired` once `ms` of visible time has passed since now; returns a cancel. */
export function visibleTimeout(ms: number, expired: () => void): () => void {
  const at = performance.now()
  const hidden = hiddenSoFar()
  let timer: ReturnType<typeof setTimeout>
  const check = () => {
    const left = ms - (performance.now() - at - (hiddenSoFar() - hidden))
    if (left > 0 || document.hidden) return void (timer = setTimeout(check, Math.max(left, ms / 4)))
    expired()
  }
  timer = setTimeout(check, ms)
  return () => clearTimeout(timer)
}

/**
 * The one connection to the durable object, as an effect RPC client (t3code's `RpcClient.makeProtocolSocket` over
 * `Socket.layerWebSocket`, with JSON frames). A dropped socket fails the client; this module tears the protocol down,
 * moves to `closed` and dials again, and every subscription registers again so a chat resumes from its cursor
 * (`streamId` + `seq`) instead of re-reading its transcript.
 */
class Connection {
  private client: Record<string, Method> | null = null
  private running: Fiber.Fiber<unknown, unknown> | null = null
  private retry: ReturnType<typeof setTimeout> | undefined
  private attempt = 0
  private ticking: ReturnType<typeof setInterval> | undefined
  private readonly stateListeners = new Set<(state: ConnectionState) => void>()
  private readonly subscriptions = new Map<string, Subscription>()
  state: ConnectionState = "closed"

  constructor(private readonly url: string) {
    addEventListener("online", () => this.reconnectNow())
    addEventListener("offline", () => this.lost())
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return clearInterval(this.ticking)
      if (this.state === "open") this.watch()
      this.reconnectNow()
    })
  }

  start(): void {
    if (this.running || this.state === "open" || this.state === "connecting") return
    this.connect()
  }

  reconnectNow(): void {
    if (this.state !== "closed") return
    clearTimeout(this.retry)
    this.attempt = 0
    this.connect()
  }

  onState(listener: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  call<Tag extends RequestTag>(tag: Tag, payload: PayloadOf<Tag>): Promise<ResponseOf<Tag>> {
    const method = this.client?.[tag]
    if (method === undefined) return Promise.reject(new RequestError({ code: "disconnected", message: "Connection lost" }))
    const effect = method(payload as never) as Effect.Effect<ResponseOf<Tag>, RpcClientError.RpcClientError | RequestError>
    return Effect.runPromise(effect).catch((cause: unknown) => {
      throw asError(cause)
    })
  }

  /**
   * Starts a subscription now, and again on every reconnect; returns a cancel that stops it for good. The payload is read
   * at each start when it is given as a function, so a chat resumes from the cursor it holds then instead of the one it
   * held when the socket dropped.
   */
  subscribe<Tag extends RequestTag>(key: string, tag: Tag, payload: PayloadOf<Tag> | (() => PayloadOf<Tag>), onEvent: (event: EventOf<Tag>) => void): () => void {
    // A replaced subscription stops talking first: two streams on one chat apply every event twice and pay for it twice.
    const replaced = this.subscriptions.get(key)
    if (replaced?.fiber) Effect.runFork(Fiber.interrupt(replaced.fiber))
    const read = typeof payload === "function" ? (payload as () => PayloadOf<Tag>) : () => payload
    const entry: Subscription = { tag, read: read as () => unknown, onEvent: onEvent as (event: never) => void, fiber: null }
    this.subscriptions.set(key, entry)
    this.startOne(entry)
    return () => {
      const held = this.subscriptions.get(key)
      if (!held || held !== entry) return
      this.subscriptions.delete(key)
      if (held.fiber) Effect.runFork(Fiber.interrupt(held.fiber))
    }
  }

  private startOne(entry: Subscription): void {
    const method = this.client?.[entry.tag]
    if (method === undefined) return
    const stream = method(entry.read() as never) as Stream.Stream<never, RpcClientError.RpcClientError | RequestError>
    entry.fiber = Effect.runFork(
      // A stream ends with the socket it ran on, so the subscription stays registered: the next connection starts it
      // again, from the cursor it reads then.
      Stream.runForEach(stream, (event) => Effect.sync(() => entry.onEvent(event))).pipe(Effect.catchCause(() => Effect.sync(() => void (entry.fiber = null)))),
    )
  }

  private setState(state: ConnectionState): void {
    if (this.state === state) return
    this.state = state
    for (const listener of this.stateListeners) listener(state)
  }

  private connect(): void {
    // oxlint-disable-next-line typescript/no-this-alias
    const self = this
    this.setState("connecting")
    const protocol = Layer.effect(
      RpcClient.Protocol,
      RpcClient.makeProtocolSocket({
        pingInterval: PING_INTERVAL,
        pingTimeout: PING_TIMEOUT,
        retryTransientErrors: false,
        onPingTimeout: Effect.sync(() => this.lost()),
      }),
    ).pipe(
      Layer.provide(Socket.layerWebSocket(this.url, { openTimeout: "10 seconds" })),
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
      Layer.provide(RpcSerialization.layerJson),
    )
    this.running = Effect.runFork(
      Effect.scoped(
        Effect.gen(function* () {
          const built = yield* Layer.build(protocol)
          const client = yield* RpcClient.make(RpcProtocol).pipe(Effect.provide(built))
          self.client = client as unknown as Record<string, Method>
          self.attempt = 0
          self.setState("open")
          for (const entry of self.subscriptions.values()) self.startOne(entry)
          self.watch()
          return yield* Effect.never
        }),
      ).pipe(Effect.ensuring(Effect.sync(() => self.lost()))),
    )
  }

  /** Visible time only: a hidden tab's timers are frozen, so its socket must not be declared dead while it sleeps. */
  private watch(): void {
    clearInterval(this.ticking)
    if (document.hidden) return
    this.ticking = setInterval(() => !document.hidden && this.alive(), 25_000)
  }

  /** The protocol pings on its own clock; this only asks the browser whether the network is still there. */
  private alive(): void {
    if (this.state === "open" && !navigator.onLine) this.lost()
  }

  private lost(): void {
    if (this.running) {
      const running = this.running
      this.running = null
      Effect.runFork(Fiber.interrupt(running))
    }
    for (const entry of this.subscriptions.values()) {
      if (entry.fiber) Effect.runFork(Fiber.interrupt(entry.fiber))
      entry.fiber = null
    }
    this.client = null
    clearInterval(this.ticking)
    clearTimeout(this.retry)
    if (this.state !== "open" && this.state !== "connecting") return
    this.setState("closed")
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.attempt++) + Math.random() * 200
    this.retry = setTimeout(() => this.connect(), delay)
  }
}

/** The methods whose answer is a stream, and what each stream carries. */
interface Streamed {
  readonly "chat.subscribe": ChatEvent
  readonly "events.subscribe": AppEvent
}
type EventOf<Tag extends RequestTag> = Tag extends keyof Streamed ? Streamed[Tag] : never

const scheme = location.protocol === "https:" ? "wss" : "ws"
export const rpc = new Connection(`${scheme}://${location.host}/ws`)

/** Dev-only handle for journeys that freeze or probe the live connection (tabhide). */
if (import.meta.env.DEV) Object.assign(window, { __tockRpc: rpc })
