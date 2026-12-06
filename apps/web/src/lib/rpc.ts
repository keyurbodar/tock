import * as Cause from "effect/Cause"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Random from "effect/Random"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import { RpcClient, RpcClientError, RpcSerialization } from "effect/rpc"
import { Socket } from "effect/socket"
import { FixtureConnection } from "~/fixtures/connection"
import { RpcProtocol, type AppEvent, type ChatEvent, type PayloadOf, type RequestTag, type ResponseOf } from "@tock/protocol"

export type ConnectionState = "connecting" | "open" | "closed" | "unauthorized"

/** A call the server refused or the socket lost, in the shape the app already reads (`code` first). */
export class RequestError extends Schema.TaggedError<RequestError, { readonly brand: unique symbol }>()("RequestError", {
  code: Schema.String,
  message: Schema.String,
}) {}

const RECONNECT_BASE_MS = 400
const RECONNECT_MAX_MS = 8000
const STREAM_RETRY_BASE_MS = 1000
const STREAM_RETRY_MAX_MS = 30_000
const PING_INTERVAL = "15 seconds"
const PING_TIMEOUT = "15 seconds"

/** A method of the group's client: unary methods answer an effect, the two subscriptions answer a stream. */
type Method = (payload: never) => Effect.Effect<unknown, RpcClientError.RpcClientError | RequestError> | Stream.Stream<unknown, RpcClientError.RpcClientError | RequestError>

/** One connection's client, published for as long as its socket lives (t3code's `RpcSession`). */
interface Session {
  readonly client: Record<string, Method>
}

/** One subscription, registered once and run against every session the supervisor publishes. */
interface Subscription {
  readonly tag: RequestTag
  /** The payload as it stands at each (re)subscribe: a chat resumes from the cursor it holds now. */
  readonly read: () => unknown
  readonly onEvent: (event: never) => void
  fiber: Fiber.Fiber<unknown, unknown> | null
}

const asError = (cause: unknown): RequestError =>
  Schema.is(RequestError)(cause) ? cause : new RequestError({ code: "failed", message: cause instanceof Error ? cause.message : String(cause) })

/** A transport failure is not a refusal: the caller keeps what it was doing and the next session carries it. */
const connectionLost = () => new RequestError({ code: "disconnected", message: "Connection lost" })

const isTransportOrInterrupt = (cause: unknown): boolean => {
  if (Schema.is(RpcClientError.RpcClientError)(cause)) return true
  if (Cause.isCause(cause) && (Cause.hasInterruptsOnly(cause) || isTransportFailure(cause))) return true
  if (cause instanceof Error) {
    if (cause.name === "FiberFailure" && /interrupt|disconnect|closed|socket/i.test(cause.message)) return true
    if (/all fibers interrupted|fiber interrupted|socket closed|connection lost/i.test(cause.message)) return true
  }
  return false
}

const isTransportFailure = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.length > 0 && cause.reasons.every((reason) => reason._tag === "Fail" && Schema.is(RpcClientError.RpcClientError)(reason.error))

/** One stream chunk that failed to decode ends only that request; the socket stays open (t3code's chunk-decode branch). */
const isDecodeDefect = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.length > 0 && cause.reasons.every((reason) => reason._tag === "Die" && Schema.isSchemaError(reason.defect))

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
 * `Socket.layerWebSocket`, with JSON frames).
 *
 * t3code `connection/supervisor.ts:1222-1237`: each attempt runs in its own scope, which is closed before the next one is
 * built, and the session it produced is published to a `SubscriptionRef`. t3code `rpc/client.ts:316-330`: every
 * subscription is a `Stream.switchMap` over those session changes, so a dead socket interrupts its streams and the next
 * session starts them again from the cursors they read then. Nothing interrupts the fiber that owns the socket, so a
 * teardown always runs the socket layer's finalizers.
 */
class Connection {
  private client: Record<string, Method> | null = null
  private supervisor: Fiber.Fiber<unknown, unknown> | null = null
  private generation = 0
  private attempts = 0
  private readonly stateListeners = new Set<(state: ConnectionState) => void>()
  private readonly subscriptions = new Map<string, Subscription>()
  /** Publishes each live session in turn; `None` while there is none. */
  private readonly session = Effect.runSync(SubscriptionRef.make<Option.Option<Session>>(Option.none()))
  state: ConnectionState = "closed"

  private lastHiddenAt: number | null = document.hidden ? Date.now() : null

  constructor(private readonly url: string) {
    addEventListener("online", () => this.reconnectNow(true))
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.lastHiddenAt = Date.now()
        return
      }
      const hiddenMs = this.lastHiddenAt === null ? 0 : Date.now() - this.lastHiddenAt
      this.lastHiddenAt = null
      if (this.state !== "open") {
        this.reconnectNow()
      } else if (hiddenMs >= 15_000) {
        void this.probeLiveness()
      }
    })
  }

  private async probeLiveness(): Promise<void> {
    if (this.state !== "open" || !this.client) return
    const method = this.client["owner.get"]
    if (method === undefined) return
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Effect.runPromise(method({} as never) as Effect.Effect<unknown, RpcClientError.RpcClientError | RequestError>),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(connectionLost()), 3_000)
        }),
      ])
    } catch {
      this.reconnectNow(true)
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  start(): void {
    if (this.supervisor) return
    this.restart()
  }

  /** Drops whatever is held and dials at once, for a retry the person asked for or a network that came back. */
  reconnectNow(force = false): void {
    if (this.state === "unauthorized") return
    if (!force && this.state === "open") return
    this.attempts = 0
    this.restart()
  }

  onState(listener: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  private waitForOpen(timeoutMs = 5000): Promise<boolean> {
    if (this.state === "open" && this.client) return Promise.resolve(true)
    if (this.state === "unauthorized") return Promise.resolve(false)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        off()
        resolve(this.state === "open" && this.client !== null)
      }, timeoutMs)
      const off = this.onState((next) => {
        if (next === "open" && this.client) {
          clearTimeout(timer)
          off()
          resolve(true)
        } else if (next === "unauthorized") {
          clearTimeout(timer)
          off()
          resolve(false)
        }
      })
    })
  }

  async call<Tag extends RequestTag>(tag: Tag, payload: PayloadOf<Tag>): Promise<ResponseOf<Tag>> {
    if (this.state !== "open" || !this.client) {
      const ready = await this.waitForOpen()
      if (!ready) throw connectionLost()
    }
    const method = this.state === "open" ? this.client?.[tag] : undefined
    if (method === undefined) throw connectionLost()
    const effect = method(payload as never) as Effect.Effect<ResponseOf<Tag>, RpcClientError.RpcClientError | RequestError>
    const timeoutMs = 15_000
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        Effect.runPromise(effect),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            this.reconnectNow(true)
            reject(connectionLost())
          }, timeoutMs)
        }),
      ])
    } catch (cause: unknown) {
      if (isTransportOrInterrupt(cause)) throw connectionLost()
      throw asError(cause)
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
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
    entry.fiber = Effect.runFork(this.watch(entry))
    return () => {
      const held = this.subscriptions.get(key)
      if (!held || held !== entry) return
      this.subscriptions.delete(key)
      if (held.fiber) Effect.runFork(Fiber.interrupt(held.fiber))
    }
  }

  /** t3code `rpc/client.ts:326-471`: switch on each session, then subscribe, retry or park on the cause. */
  private watch(entry: Subscription): Effect.Effect<void> {
    const subscribeTo = (session: Session): Stream.Stream<unknown> => {
      let retries = 0
      const once = (): Stream.Stream<unknown> => {
        const method = session.client[entry.tag]
        return Stream.suspend(() => (method === undefined ? Stream.empty : (method(entry.read() as never) as Stream.Stream<unknown, unknown>))).pipe(
          Stream.onFirst(() => Effect.sync(() => void (retries = 0))),
          Stream.tap((event) => Effect.sync(() => entry.onEvent(event as never))),
          Stream.catchCause((cause) => {
            if (!isTransportFailure(cause) && !isDecodeDefect(cause)) return Stream.empty
            const delay = Math.min(STREAM_RETRY_MAX_MS, STREAM_RETRY_BASE_MS * 2 ** retries++) + Math.random() * 250
            return Stream.fromEffect(Effect.sleep(delay)).pipe(Stream.drain, Stream.concat(once()))
          }),
        )
      }
      return once()
    }
    return SubscriptionRef.changes(this.session).pipe(
      Stream.switchMap(
        Option.match({
          onNone: () => Stream.empty,
          onSome: subscribeTo,
        }),
      ),
      Stream.runDrain,
    )
  }

  private setState(state: ConnectionState): void {
    if (this.state === state) return
    this.state = state
    for (const listener of this.stateListeners) listener(state)
  }

  private restart(): void {
    this.generation += 1
    const generation = this.generation
    const previous = this.supervisor
    this.supervisor = Effect.runFork(this.supervise(generation))
    if (previous) Effect.runFork(Fiber.interrupt(previous))
  }

  /** t3code `supervisor.ts:1189-1237`: one attempt per iteration, its own scope, backoff between them. */
  private supervise(generation: number): Effect.Effect<void> {
    // oxlint-disable-next-line typescript/no-this-alias
    const self = this
    return Effect.gen(function* () {
      while (generation === self.generation) {
        self.setState("connecting")
        yield* Effect.acquireUseRelease(
          Scope.make(),
          (scope) =>
            self.attempt(generation).pipe(
              Scope.provide(scope),
              // An interrupted supervisor stops the loop; a failed attempt is one more retry.
              Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.void)),
            ),
          (scope, exit) => Scope.close(scope, exit).pipe(Effect.ignoreCause()),
        )
        if (generation !== self.generation) return
        yield* SubscriptionRef.set(self.session, Option.none())
        self.client = null
        self.setState("closed")
        const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** self.attempts++) + (yield* Random.next) * 200
        yield* Effect.sleep(delay)
      }
    })
  }

  /** One socket, its protocol and its client, published until its transport ends. */
  private attempt(generation: number): Effect.Effect<void, never, Scope.Scope> {
    // oxlint-disable-next-line typescript/no-this-alias
    const self = this
    return Effect.gen(function* () {
      const ended = yield* Deferred.make<never, RequestError>()
      const hooks = RpcClient.ConnectionHooks.of({
        onConnect: Effect.sync(() => {
          if (generation !== self.generation) return
          self.attempts = 0
          if (self.client) self.setState("open")
        }),
        onDisconnect: Effect.suspend(() => Deferred.fail(ended, connectionLost())).pipe(Effect.asVoid),
      })
      const protocol = Layer.effect(
        RpcClient.Protocol,
        RpcClient.makeProtocolSocket({
          pingInterval: PING_INTERVAL,
          pingTimeout: PING_TIMEOUT,
          retryTransientErrors: false,
        }),
      ).pipe(
        Layer.provide(Socket.layerWebSocket(self.url, { openTimeout: "10 seconds" })),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
        Layer.provide(RpcSerialization.layerJson),
        Layer.provide(Layer.succeed(RpcClient.ConnectionHooks, hooks)),
      )
      const built = yield* Layer.build(protocol)
      const client = yield* RpcClient.make(RpcProtocol).pipe(Effect.provide(built))
      if (generation === self.generation) {
        self.client = client as unknown as Record<string, Method>
        yield* SubscriptionRef.set(self.session, Option.some({ client: self.client }))
        self.attempts = 0
        self.setState("open")
      }
      // The socket's own end is the attempt's end: hooks fail this the moment the transport stops.
      return yield* Deferred.await(ended).pipe(Effect.ignore)
    })
  }
}

/** The methods whose answer is a stream, and what each stream carries. */
interface Streamed {
  readonly "chat.subscribe": ChatEvent
  readonly "events.subscribe": AppEvent
}
type EventOf<Tag extends RequestTag> = Tag extends keyof Streamed ? Streamed[Tag] : never

const scheme = location.protocol === "https:" ? "wss" : "ws"
/** On fixtures (`VITE_FIXTURES=1`) the app talks to fixtures/connection.ts instead of a server. */
export const rpc: Connection = import.meta.env.VITE_FIXTURES ? (new FixtureConnection() as unknown as Connection) : new Connection(`${scheme}://${location.host}/ws`)

/** Dev-only handle for journeys that probe the live connection (tabhide). */
if (import.meta.env.DEV) Object.assign(window, { __tockRpc: rpc })
