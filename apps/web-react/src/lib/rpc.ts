import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as FiberHandle from "effect/FiberHandle"
import * as FiberMap from "effect/FiberMap"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as PubSub from "effect/PubSub"
import * as RpcClient from "effect/rpc/RpcClient"
import * as RpcClientError from "effect/rpc/RpcClientError"
import * as RpcSerialization from "effect/rpc/RpcSerialization"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Socket from "effect/socket/Socket"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import { KIKO_API, RpcProtocol, type AppEvent, type ChatEvent, type PayloadOf, type RequestTag, type ResponseOf } from "@kiko/protocol"
import { backendFetch, fetchCrossOriginWsTicket, resolveBackendWsUrl, subscribeBackendConfig } from "./backend-config"

export type ConnectionState = "connecting" | "open" | "closed" | "unauthorized"

/** A call the server refused or the socket lost, in the shape the app already reads (`code` first). */
export class RequestError extends Schema.TaggedError<RequestError, { readonly brand: unique symbol }>()("RequestError", {
  code: Schema.String,
  message: Schema.String,
}) {}

const RECONNECT_SCHEDULE = Schedule.min([
  Schedule.exponential("400 millis"),
  Schedule.spaced("8 seconds"),
]).pipe(Schedule.jittered)

const STREAM_RETRY_SCHEDULE = Schedule.min([
  Schedule.exponential("1 second"),
  Schedule.spaced("30 seconds"),
]).pipe(Schedule.jittered)

const PING_INTERVAL = "15 seconds"
const PING_TIMEOUT = "15 seconds"
const CALL_TIMEOUT_MS = 15_000
const WAIT_OPEN_TIMEOUT_MS = 5_000
const LIVENESS_TIMEOUT = "8 seconds"

/** The methods whose answer is a stream, and what each stream carries. */
interface Streamed {
  readonly "chat.subscribe": ChatEvent
  readonly "events.subscribe": AppEvent
}
export type EventOf<Tag extends RequestTag> = Tag extends keyof Streamed ? Streamed[Tag] : never

/** A method of the group's client: unary methods answer an effect, the two subscriptions answer a stream. */
type Method = (
  payload: never,
) => Effect.Effect<unknown, RpcClientError.RpcClientError | RequestError> | Stream.Stream<unknown, RpcClientError.RpcClientError | RequestError>

/** One connection's client, published for as long as its socket lives (t3code's `RpcSession`). */
interface Session {
  readonly id: number
  readonly client: Record<string, Method>
  readonly closing: { value: boolean }
}

export interface RpcTransport {
  readonly stateRef: SubscriptionRef.SubscriptionRef<ConnectionState>
  readonly appEvents: PubSub.PubSub<AppEvent>
  readonly state: ConnectionState
  start(): void
  reconnectNow(force?: boolean): void
  onState(listener: (state: ConnectionState) => void): () => void
  call<Tag extends RequestTag>(tag: Tag, payload: PayloadOf<Tag>): Promise<ResponseOf<Tag>>
  subscribe<Tag extends RequestTag>(
    key: string,
    tag: Tag,
    payload: PayloadOf<Tag> | (() => PayloadOf<Tag>),
    onEvent: (event: EventOf<Tag>) => void,
  ): () => void
}

const asError = (cause: unknown): RequestError => {
  if (Schema.is(RequestError)(cause)) return cause
  if (typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string") {
    const message = "message" in cause && typeof cause.message === "string" ? cause.message : String(cause)
    return new RequestError({ code: cause.code, message })
  }
  return new RequestError({ code: "failed", message: cause instanceof Error ? cause.message : String(cause) })
}

/** A transport failure is not a refusal: the caller keeps what it was doing and the next session carries it. */
const connectionLost = () => new RequestError({ code: "disconnected", message: "Connection lost" })

const isTransportFailure = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.length > 0 && cause.reasons.every((reason) => reason._tag === "Fail" && Schema.is(RpcClientError.RpcClientError)(reason.error))

/** A server refusal (`RpcFailure`) is terminal for a stream: retrying re-asks the same refusal forever. */
const isRpcFailure = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.some(
    (reason) =>
      reason._tag === "Fail" &&
      typeof reason.error === "object" &&
      reason.error !== null &&
      (reason.error as { _tag?: unknown })._tag === "RpcFailure",
  )

const RETRY_STREAM = Symbol("retry-stream")

const probeUnauthorized = (): Promise<boolean> =>
  backendFetch(KIKO_API.auth(), { redirect: "manual", signal: AbortSignal.timeout(5_000) })
    .then(async (res) => {
      if (res.type === "opaqueredirect") return true
      if (res.status !== 401) return false
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null
      // Transient JWKS cert fetch failure is retryable; never wedge the client in "unauthorized".
      return body?.error !== "access_certs_unavailable"
    })
    .catch(() => false)

/**
 * Time the tab has been visible since a mark. Background tabs throttle or freeze timers (Chrome to about once a minute,
 * Safari entirely), so a deadline measured in wall time expires while a healthy socket waits for the tab to come back.
 */
let hiddenTotal = 0
let hiddenAt: number | undefined = typeof document !== "undefined" && document.hidden ? performance.now() : undefined
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt ??= performance.now()
    else if (hiddenAt !== undefined) (hiddenTotal += performance.now() - hiddenAt), (hiddenAt = undefined)
  })
}
const hiddenSoFar = () => hiddenTotal + (hiddenAt === undefined ? 0 : performance.now() - hiddenAt)

/** Calls `expired` once `ms` of visible time has passed since now; returns a cancel. */
export function visibleTimeout(ms: number, expired: () => void): () => void {
  const at = performance.now()
  const hidden = hiddenSoFar()
  let timer: ReturnType<typeof setTimeout>
  const check = () => {
    const left = ms - (performance.now() - at - (hiddenSoFar() - hidden))
    if (left > 0 || (typeof document !== "undefined" && document.hidden)) {
      timer = setTimeout(check, Math.max(left, ms / 4))
      return
    }
    expired()
  }
  timer = setTimeout(check, ms)
  return () => clearTimeout(timer)
}

/** Effect that completes once `ms` of visible tab time has elapsed, cleanly cancelling on interruption. */
const waitVisible = (ms: number): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    const cancel = visibleTimeout(ms, () => resume(Effect.void))
    return Effect.sync(cancel)
  })

/** Races an effect against `ms` of visible tab time so background tabs never false-reconnect. */
const timeoutVisibleOrElse = <A, E, R, A2, E2, R2>(
  effect: Effect.Effect<A, E, R>,
  ms: number,
  orElse: () => Effect.Effect<A2, E2, R2>,
): Effect.Effect<A | A2, E | E2, R | R2> =>
  typeof document === "undefined"
    ? Effect.timeoutOrElse(effect, { duration: `${ms} millis`, orElse })
    : Effect.raceFirst(
        effect,
        waitVisible(ms).pipe(Effect.flatMap(() => orElse())),
      )

/**
 * The one connection to the durable object, as an Effect RPC client (`RpcClient.makeProtocolSocket` over
 * `Socket.layerWebSocket`, with JSON frames).
 *
 * Each attempt runs inside its own `Scope` managed by a `FiberHandle` supervisor; the live `Session` is published to a
 * `SubscriptionRef`, and every subscription switches cleanly across sessions via `Stream.switchMap` + `Stream.retry`.
 */
class Connection implements RpcTransport {
  private readonly scope = Scope.makeUnsafe()
  private readonly supervisorHandle = Effect.runSync(FiberHandle.make<void, never>().pipe(Scope.provide(this.scope)))
  private readonly livenessHandle = Effect.runSync(FiberHandle.make<void, never>().pipe(Scope.provide(this.scope)))
  private readonly subscriptionFibers = Effect.runSync(FiberMap.make<string, void, never>().pipe(Scope.provide(this.scope)))
  private readonly session = Effect.runSync(SubscriptionRef.make<Option.Option<Session>>(Option.none()))
  private client: Record<string, Method> | null = null
  private sessionSeq = 0
  private listenerSeq = 0
  private subToken = 0
  private readonly subTokens = new Map<string, number>()
  private lastHiddenAt: number | null = typeof document !== "undefined" && document.hidden ? Date.now() : null

  constructor(
    private readonly url: string,
    readonly stateRef: SubscriptionRef.SubscriptionRef<ConnectionState>,
    readonly appEvents: PubSub.PubSub<AppEvent>,
    private readonly makeSocketLayer?: () => Layer.Layer<Socket.Socket>,
  ) {
    if (typeof window !== "undefined") {
      addEventListener("online", () => this.reconnectNow(true))
      addEventListener("pageshow", (event) => {
        if ((event as PageTransitionEvent).persisted) this.reconnectNow(true)
      })
      subscribeBackendConfig(() => this.reconnectNow(true))
    }
    if (typeof document !== "undefined") {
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
          this.probeLiveness()
        }
      })
    }
  }

  get state(): ConnectionState {
    return SubscriptionRef.getUnsafe(this.stateRef)
  }

  private probeLiveness(): void {
    const method = this.state === "open" ? this.client?.["owner.get"] : undefined
    if (method === undefined) return
    const current = SubscriptionRef.getUnsafe(this.session)
    const sessionId = Option.isSome(current) ? current.value.id : null
    const probe = (method({} as never) as Effect.Effect<unknown, RpcClientError.RpcClientError | RequestError>).pipe(
      Effect.timeoutOrElse({
        duration: LIVENESS_TIMEOUT,
        orElse: () => Effect.fail(connectionLost()),
      }),
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.sync(() => {
              // Only a probe against the still-current session may force a reconnect; a stale
              // probe finishing late must not tear down the healthy session that replaced it.
              const now = SubscriptionRef.getUnsafe(this.session)
              if (sessionId !== null && Option.isSome(now) && now.value.id === sessionId) {
                this.reconnectNow(true)
              }
            }),
      ),
    )
    Effect.runFork(FiberHandle.run(this.livenessHandle, probe, { onlyIfMissing: true }))
  }

  start(): void {
    const resumingAuth = this.state === "unauthorized"
    Effect.runFork(FiberHandle.run(this.supervisorHandle, this.supervise(), resumingAuth ? undefined : { onlyIfMissing: true }))
    Effect.runFork(
      FiberMap.run(this.subscriptionFibers, "__events_hub__", this.watchAppEvents(), { onlyIfMissing: true }),
    )
  }

  /** Drops whatever is held and dials at once, for a retry the person asked for or a network that came back. */
  reconnectNow(force = false): void {
    if (this.state === "unauthorized" && !force) return
    if (!force && this.state === "open") return
    Effect.runFork(FiberHandle.run(this.supervisorHandle, this.supervise()))
  }

  onState(listener: (state: ConnectionState) => void): () => void {
    const key = `__state:${++this.listenerSeq}`
    const stream = SubscriptionRef.changes(this.stateRef).pipe(
      Stream.drop(1),
      Stream.runForEach((next) =>
        Effect.sync(() => listener(next)).pipe(
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) => Effect.logError("[rpc] onState listener failed", cause),
          ),
        ),
      ),
    )
    Effect.runFork(FiberMap.run(this.subscriptionFibers, key, stream))
    return () => void Effect.runFork(FiberMap.remove(this.subscriptionFibers, key))
  }

  private waitForOpen(timeoutMs = WAIT_OPEN_TIMEOUT_MS): Effect.Effect<boolean> {
    if (this.state === "open" && this.client) return Effect.succeed(true)
    if (this.state === "unauthorized") return Effect.succeed(false)
    return SubscriptionRef.changes(this.stateRef).pipe(
      Stream.filter((next) => (next === "open" && this.client !== null) || next === "unauthorized"),
      Stream.runHead,
      Effect.map((opt) => Option.isSome(opt) && opt.value === "open" && this.client !== null),
      Effect.timeoutOrElse({
        duration: `${timeoutMs} millis`,
        orElse: () => Effect.sync(() => this.state === "open" && this.client !== null),
      }),
    )
  }

  async call<Tag extends RequestTag>(tag: Tag, payload: PayloadOf<Tag>): Promise<ResponseOf<Tag>> {
    if (this.state !== "open" || !this.client) {
      const ready = await Effect.runPromise(this.waitForOpen())
      if (!ready) throw connectionLost()
    }
    const method = this.state === "open" ? this.client?.[tag] : undefined
    if (method === undefined) throw connectionLost()
    const raw = method(payload as never) as Effect.Effect<ResponseOf<Tag>, RpcClientError.RpcClientError | RequestError>
    const guarded = timeoutVisibleOrElse(raw, CALL_TIMEOUT_MS, () =>
      Effect.sync(() => this.probeLiveness()).pipe(Effect.andThen(Effect.fail(connectionLost()))),
    )
    const exit = await Effect.runPromiseExit(guarded)
    if (Exit.isSuccess(exit)) return exit.value
    if (Cause.hasInterruptsOnly(exit.cause) || isTransportFailure(exit.cause)) throw connectionLost()
    throw asError(Cause.squash(exit.cause))
  }

  /**
   * Starts a subscription now, and again on every reconnect; returns a cancel that stops it for good.
   * `events.subscribe` fans out from the single shared `appEvents` PubSub instead of opening duplicate streams.
   */
  subscribe<Tag extends RequestTag>(
    key: string,
    tag: Tag,
    payload: PayloadOf<Tag> | (() => PayloadOf<Tag>),
    onEvent: (event: EventOf<Tag>) => void,
  ): () => void {
    const token = ++this.subToken
    this.subTokens.set(key, token)
    const cancel = () => {
      if (this.subTokens.get(key) !== token) return
      this.subTokens.delete(key)
      void Effect.runFork(FiberMap.remove(this.subscriptionFibers, key))
    }
    if (tag === "events.subscribe") {
      const program = Stream.fromPubSub(this.appEvents).pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => onEvent(event as EventOf<Tag>)).pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) => Effect.logError("[rpc:events.subscribe] listener failed", cause),
            ),
          ),
        ),
      )
      Effect.runFork(FiberMap.run(this.subscriptionFibers, key, program))
      return cancel
    }
    const read = typeof payload === "function" ? (payload as () => unknown) : () => payload
    const program = this.watchSessionStream(tag, read, (event) => onEvent(event as EventOf<Tag>))
    Effect.runFork(FiberMap.run(this.subscriptionFibers, key, program))
    return cancel
  }

  /** One shared `events.subscribe` stream per connection fanning every app announcement into `appEvents`. */
  private watchAppEvents(): Effect.Effect<void> {
    return this.watchSessionStream("events.subscribe", () => ({}), (event) => {
      Effect.runSync(PubSub.publish(this.appEvents, event as AppEvent))
    })
  }

  private watchSessionStream(
    tag: RequestTag,
    read: () => unknown,
    onEvent: (event: unknown) => void,
  ): Effect.Effect<void> {
    const subscribeTo = (session: Session): Stream.Stream<void> => {
      const method = session.client[tag]
      if (method === undefined) return Stream.empty
      const isCurrentSession = (): boolean => {
        if (session.closing.value) return false
        const cur = SubscriptionRef.getUnsafe(this.session)
        return Option.isSome(cur) && cur.value.id === session.id
      }
      const singleRun = Stream.suspend(() => {
        if (!isCurrentSession()) return Stream.empty
        return (method(read() as never) as Stream.Stream<unknown, unknown>).pipe(
          Stream.tap((event) =>
            Effect.sync(() => onEvent(event)).pipe(
              Effect.catchCauseIf(
                (cause) => !Cause.hasInterruptsOnly(cause),
                (cause) => Effect.logError(`[rpc:${tag}] onEvent failed`, cause),
              ),
            ),
          ),
          Stream.drain,
          // A clean server-side EOF while this session is still open must retry rather than silently dying.
          Stream.concat(Stream.suspend(() => (isCurrentSession() ? Stream.fail(RETRY_STREAM) : Stream.empty))),
        )
      })
      return singleRun.pipe(
        Stream.catchCause((cause) => {
          // RpcClient scope teardown interrupts open streams on disconnect/reconnect; exit cleanly so switchMap stays alive.
          if (!isCurrentSession()) return Stream.empty
          if (Cause.hasInterruptsOnly(cause)) return Stream.failCause(cause)
          // A terminal RpcFailure refusal is not a transport/EOF error: end this session's
          // stream instead of retrying the same refusal forever. The next session re-subscribes.
          if (isRpcFailure(cause)) return Stream.empty
          return Stream.fail(RETRY_STREAM)
        }),
        Stream.retry(STREAM_RETRY_SCHEDULE),
        Stream.catch(() => Stream.empty),
      )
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

  /** One attempt per iteration in its own Scope; backoff resets whenever a session successfully opened. */
  private supervise(): Effect.Effect<void> {
    const oneCycle = Effect.gen({ self: this }, function* () {
      let opened = false
      let openedAt: number | null = null
      yield* SubscriptionRef.set(this.stateRef, "connecting")
      yield* this
        .attempt(() => {
          opened = true
          openedAt = Date.now()
        })
        .pipe(
          Effect.scoped,
          Effect.ensuring(
            Effect.sync(() => {
              this.client = null
            }).pipe(Effect.andThen(SubscriptionRef.set(this.session, Option.none()))),
          ),
          Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.void)),
        )
      if (!opened) {
        const unauth = yield* Effect.tryPromise({
          try: probeUnauthorized,
          catch: () => false,
        }).pipe(Effect.orElseSucceed(() => false))
        if (unauth) {
          yield* SubscriptionRef.set(this.stateRef, "unauthorized")
          return yield* Effect.fail("unauthorized" as const)
        }
        yield* SubscriptionRef.set(this.stateRef, "closed")
        return yield* Effect.fail("disconnected" as const)
      }
      yield* SubscriptionRef.set(this.stateRef, "closed")
      // A socket that opens and drops within 5s takes the retry schedule's exponential
      // backoff instead of succeeding (which would reset it) and tight-looping every 400ms.
      const livedMs = openedAt === null ? 0 : (yield* Clock.currentTimeMillis) - openedAt
      if (livedMs < 5_000) {
        return yield* Effect.fail("disconnected" as const)
      }
      yield* Effect.sleep("400 millis")
    })
    return oneCycle.pipe(
      Effect.retry({ schedule: RECONNECT_SCHEDULE, while: (err) => err === "disconnected" }),
      Effect.repeat({ while: () => this.state !== "unauthorized" }),
      Effect.ignore,
    )
  }

  /** One socket, its protocol and its client, published only once the WebSocket actually connects. */
  private attempt(onOpen: () => void): Effect.Effect<void, never, Scope.Scope> {
    return Effect.gen({ self: this }, function* () {
      const ended = yield* Deferred.make<never, RequestError>()
      const sessionId = ++this.sessionSeq
      const closing = { value: false }
      let connected = false
      let disconnected = false
      let published = false
      let builtClient: Record<string, Method> | null = null
      const teardownSession = Effect.suspend(() => {
        closing.value = true
        const current = SubscriptionRef.getUnsafe(this.session)
        if (Option.isSome(current) && current.value.id === sessionId) {
          this.client = null
          return SubscriptionRef.set(this.session, Option.none())
        }
        return Effect.void
      })
      const publishConnected = Effect.gen({ self: this }, function* () {
        if (published || disconnected || !connected || !builtClient) return
        published = true
        this.client = builtClient
        yield* SubscriptionRef.set(this.session, Option.some({ id: sessionId, client: builtClient, closing }))
        onOpen()
        yield* SubscriptionRef.set(this.stateRef, "open")
      })
      const hooks = RpcClient.ConnectionHooks.of({
        onConnect: Effect.suspend(() => {
          connected = true
          return publishConnected
        }),
        onDisconnect: Effect.suspend(() => {
          disconnected = true
          return teardownSession.pipe(Effect.andThen(Deferred.fail(ended, connectionLost())), Effect.asVoid)
        }),
      })
      const socketLayer = this.makeSocketLayer
        ? this.makeSocketLayer()
        : Socket.layerWebSocket(this.url, { openTimeout: "10 seconds" }).pipe(
            Layer.provide(Socket.layerWebSocketConstructorGlobal),
          )
      const protocol = Layer.effect(
        RpcClient.Protocol,
        RpcClient.makeProtocolSocket({
          pingInterval: PING_INTERVAL,
          pingTimeout: PING_TIMEOUT,
          retryTransientErrors: false,
          retryPolicy: Schedule.recurs(0),
        }),
      ).pipe(
        Layer.provide(socketLayer),
        Layer.provide(RpcSerialization.layerJson),
        Layer.provide(Layer.succeed(RpcClient.ConnectionHooks, hooks)),
      )
      const built = yield* Layer.build(protocol)
      const client = yield* RpcClient.make(RpcProtocol).pipe(Effect.provide(built))
      // LIFO finalizer: clear `this.session` and set `closing.value = true` BEFORE RpcClient's finalizer interrupts open stream queues.
      yield* Effect.addFinalizer(() => teardownSession)
      builtClient = client as unknown as Record<string, Method>
      yield* publishConnected
      return yield* Deferred.await(ended).pipe(Effect.ignore)
    })
  }
}

/**
 * Delegating RPC facade: production uses `Connection` directly with zero fixture imports; `workspace/boot.ts` can swap
 * in `FixtureConnection` when `VITE_FIXTURES` is set, keeping the same `stateRef` and `appEvents` PubSub.
 */
class RpcFacade implements RpcTransport {
  readonly stateRef: SubscriptionRef.SubscriptionRef<ConnectionState>
  readonly appEvents: PubSub.PubSub<AppEvent>
  private readonly scope = Scope.makeUnsafe()
  private readonly bridgeHandle = Effect.runSync(FiberHandle.make<void, never>().pipe(Scope.provide(this.scope)))
  private active: RpcTransport

  constructor(defaultTransport: (stateRef: SubscriptionRef.SubscriptionRef<ConnectionState>, appEvents: PubSub.PubSub<AppEvent>) => RpcTransport) {
    this.stateRef = Effect.runSync(SubscriptionRef.make<ConnectionState>("closed"))
    this.appEvents = Effect.runSync(PubSub.unbounded<AppEvent>())
    this.active = defaultTransport(this.stateRef, this.appEvents)
  }

  get state(): ConnectionState {
    return SubscriptionRef.getUnsafe(this.stateRef)
  }

  /** Replaces the backing transport (used exclusively by `workspace/boot.ts` in fixture mode before `start()`). */
  setTransport(next: RpcTransport): void {
    this.active = next
    Effect.runSync(SubscriptionRef.set(this.stateRef, next.state))
    const bridge = Effect.all(
      [
        SubscriptionRef.changes(next.stateRef).pipe(
          Stream.runForEach((state) => SubscriptionRef.set(this.stateRef, state)),
        ),
        Stream.fromPubSub(next.appEvents).pipe(
          Stream.runForEach((event) => PubSub.publish(this.appEvents, event)),
        ),
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.asVoid)
    Effect.runFork(FiberHandle.run(this.bridgeHandle, bridge))
  }

  start(): void {
    this.active.start()
  }

  reconnectNow(force = false): void {
    this.active.reconnectNow(force)
  }

  onState(listener: (state: ConnectionState) => void): () => void {
    const fiber = Effect.runFork(
      SubscriptionRef.changes(this.stateRef).pipe(
        Stream.drop(1),
        Stream.runForEach((next) =>
          Effect.sync(() => listener(next)).pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) => Effect.logError("[rpc] onState listener failed", cause),
            ),
          ),
        ),
      ),
    )
    return () => void Effect.runFork(Fiber.interrupt(fiber))
  }

  call<Tag extends RequestTag>(tag: Tag, payload: PayloadOf<Tag>): Promise<ResponseOf<Tag>> {
    return this.active.call(tag, payload)
  }

  subscribe<Tag extends RequestTag>(
    key: string,
    tag: Tag,
    payload: PayloadOf<Tag> | (() => PayloadOf<Tag>),
    onEvent: (event: EventOf<Tag>) => void,
  ): () => void {
    if (tag === "events.subscribe") {
      const fiber = Effect.runFork(
        Stream.fromPubSub(this.appEvents).pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => onEvent(event as EventOf<Tag>)).pipe(
              Effect.catchCauseIf(
                (cause) => !Cause.hasInterruptsOnly(cause),
                (cause) => Effect.logError("[rpc:events.subscribe] listener failed", cause),
              ),
            ),
          ),
        ),
      )
      return () => void Effect.runFork(Fiber.interrupt(fiber))
    }
    return this.active.subscribe(key, tag, payload, onEvent)
  }
}

/** Factory for tests to instantiate an isolated RPC connection over a custom Socket layer. */
export function createRpcConnection(makeSocketLayer: () => Layer.Layer<Socket.Socket>): RpcTransport {
  const stateRef = Effect.runSync(SubscriptionRef.make<ConnectionState>("closed"))
  const appEvents = Effect.runSync(PubSub.unbounded<AppEvent>())
  return new Connection("ws://test.local/ws", stateRef, appEvents, makeSocketLayer)
}

const wsUrl = () => resolveBackendWsUrl()

const makeCrossOriginSocketLayer = () =>
  Layer.unwrap(
    Effect.promise(async () => {
      const ticket = await fetchCrossOriginWsTicket().catch(() => null)
      return Socket.layerWebSocket(resolveBackendWsUrl(ticket), { openTimeout: "10 seconds" }).pipe(
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
      )
    }),
  )

const facade = new RpcFacade(
  (stateRef, appEvents) => new Connection(wsUrl(), stateRef, appEvents, makeCrossOriginSocketLayer),
)

export const rpc: RpcTransport = facade

export const setRpcTransport = (transport: RpcTransport): void => facade.setTransport(transport)

/** Dev-only handle for journeys that probe the live connection (tabhide). */
if (import.meta.env.DEV && typeof window !== "undefined") Object.assign(window, { __kikoRpc: rpc })
