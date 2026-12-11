// @vitest-environment happy-dom
import { kikoWsProtocols, type AppEvent } from "@kiko/protocol"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as PubSub from "effect/PubSub"
import type * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as AuthSession from "./AuthSession"
import * as BackendConfig from "./BackendConfig"
import type { ConnectionPhase } from "./connection-model"
import { ConnectionSupervisor, layer } from "./ConnectionSupervisor"

const KEY = `pk_test_${btoa("clerk.example.test$")}`
const ORIGIN = "https://kiko.user.workers.dev"
const HEALTHY = { ok: true, version: "0.4.0", protocol: 3, capabilities: { r2: false, maxFileBytes: 1, email: false, headless: false } }

type Reply = { readonly value: unknown } | { readonly failure: { readonly code: string; readonly message: string } } | "hang"

/** The backend on the far side: HTTP routes by path, and an Effect RPC server over a fake WebSocket. */
class FakeBackend {
  readonly sockets: FakeWebSocket[] = []
  readonly requests: string[] = []
  refuseSocket = false
  http: (url: URL, init: { readonly authorization?: string; readonly noCors: boolean }) => Response | "network" = (url) =>
    url.pathname === "/api/v1/health" ? json(HEALTHY) : new Response(null, { status: 404 })
  rpc: (tag: string, payload: unknown) => Reply = (tag) => ({ value: { tag } })
  /** Sends one app event to every open `events.subscribe`. */
  emit(event: AppEvent) {
    for (const socket of this.sockets) for (const id of socket.eventStreams) socket.reply({ _tag: "Chunk", requestId: id, values: [event] })
  }
  get open() {
    return this.sockets.filter((socket) => socket.readyState === 1)
  }
}

let backend: FakeBackend

class FakeWebSocket extends EventTarget {
  readyState = 0
  readonly eventStreams: Array<string | number> = []
  constructor(
    readonly url: string,
    readonly protocols?: string | string[],
  ) {
    super()
    backend.sockets.push(this)
    setTimeout(() => {
      if (backend.refuseSocket) {
        this.readyState = 3
        this.dispatchEvent(new Event("error"))
        this.dispatchEvent(Object.assign(new Event("close"), { code: 1006, reason: "" }))
        return
      }
      this.readyState = 1
      this.dispatchEvent(new Event("open"))
    }, 0)
  }
  reply(message: unknown) {
    setTimeout(() => {
      if (this.readyState === 1) this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(message) }))
    }, 0)
  }
  send(data: string) {
    const decoded: unknown = JSON.parse(data)
    for (const message of (Array.isArray(decoded) ? decoded : [decoded]) as Array<{ _tag: string; id: string; tag: string; payload: unknown }>) {
      if (message._tag === "Ping") this.reply({ _tag: "Pong" })
      if (message._tag !== "Request") continue
      backend.requests.push(message.tag)
      if (message.tag === "events.subscribe") {
        this.eventStreams.push(message.id)
        continue
      }
      const answer = backend.rpc(message.tag, message.payload)
      if (answer === "hang") continue
      this.reply({
        _tag: "Exit",
        requestId: message.id,
        exit:
          "value" in answer
            ? { _tag: "Success", value: answer.value }
            : { _tag: "Failure", cause: [{ _tag: "Fail", error: { _tag: "RpcFailure", ...answer.failure } }] },
      })
    }
  }
  close(code = 1000) {
    if (this.readyState >= 2) return
    this.readyState = 3
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason: "" }))
  }
  /** The backend drops the connection. */
  drop() {
    this.close(1006)
  }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })

const httpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const answer = backend.http(url, {
        ...(request.headers.authorization ? { authorization: request.headers.authorization } : {}),
        noCors: false,
      })
      if (answer === "network")
        return yield* new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request, description: "offline" }) })
      return HttpClientResponse.fromWeb(request, answer)
    }),
  ),
)

const stored = (clerkUserId = "user_1"): BackendConfig.StoredBackend => ({
  backendOrigin: ORIGIN,
  accessKey: "key-1",
  clerkUserId,
  cfAccountId: null,
  cfSubdomain: null,
  workerName: null,
  r2Enabled: false,
  maxFileBytes: 1,
  deployedVersion: null,
  latestVersion: null,
  updateAvailable: false,
})

type Services = ConnectionSupervisor | AuthSession.AuthSession | BackendConfig.BackendConfig | Scope.Scope

const run = <A, E>(program: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(
    program.pipe(
      Effect.provide(layer.pipe(Layer.provideMerge(Layer.mergeAll(AuthSession.layer, BackendConfig.layer, httpLayer)))),
      Effect.scoped,
    ),
  )

/** Waits (real time) until the connection reaches a phase `match` accepts, and answers it. */
const phaseWhere = (match: (phase: ConnectionPhase) => boolean, ms = 3_000) =>
  Effect.flatMap(ConnectionSupervisor, (connection) =>
    SubscriptionRef.changes(connection.phase).pipe(
      Stream.filter(match),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.timeoutOrElse({ duration: ms, orElse: () => Effect.flatMap(SubscriptionRef.get(connection.phase), (last) => Effect.die(new Error(`phase stayed ${JSON.stringify(last)}`))) }),
    ),
  )
const phaseTag = (tag: ConnectionPhase["_tag"], ms?: number) => phaseWhere((phase) => phase._tag === tag, ms)

/** Waits until the open socket carries an `events.subscribe`. */
const subscribed = Effect.gen(function* () {
  while (!backend.open.some((socket) => socket.eventStreams.length > 0)) yield* Effect.sleep("5 millis")
})

const requestErrorOf = (error: unknown) => {
  const { _tag, code, message } = error as { _tag: string; code: string; message: string }
  return { _tag, code, message }
}

const signedInWithBackend = Effect.gen(function* () {
  const config = yield* BackendConfig.BackendConfig
  const auth = yield* AuthSession.AuthSession
  yield* config.set(Option.some(stored()))
  yield* auth.publish({ _tag: "SignedIn", user: { id: "user_1", name: null, email: null } })
})

beforeEach(() => {
  backend = new FakeBackend()
  vi.stubGlobal("WebSocket", FakeWebSocket)
  vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", KEY)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe("ConnectionSupervisor endpoint", () => {
  it("dials the signed-in user's backend with its access key", async () => {
    const phase = await run(Effect.andThen(signedInWithBackend, phaseTag("Connected")))
    expect(phase).toEqual({ _tag: "Connected", generation: 1 })
    expect(backend.sockets.map((socket) => [socket.url, socket.protocols])).toEqual([["wss://kiko.user.workers.dev/ws", [...kikoWsProtocols("key-1")]]])
  })

  it("dials its own origin without a key when sign-in is off (self-hosted)", async () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "")
    backend.http = (url) => (url.origin === location.origin && url.pathname === "/api/v1/health" ? json(HEALTHY) : new Response(null, { status: 404 }))
    await run(phaseTag("Connected"))
    expect(backend.sockets.map((socket) => [socket.url, socket.protocols])).toEqual([[`ws://${location.host}/ws`, undefined]])
  })

  it("blocks without a backend, signed out, or with another user's backend", async () => {
    const blocked = await run(
      Effect.gen(function* () {
        const config = yield* BackendConfig.BackendConfig
        const auth = yield* AuthSession.AuthSession
        const noBackend = yield* phaseTag("Blocked")
        yield* config.set(Option.some(stored()))
        yield* auth.publish({ _tag: "SignedOut" })
        const signedOut = yield* phaseWhere((phase) => phase._tag === "Blocked" && phase.error.reason === "signed_out")
        yield* auth.publish({ _tag: "SignedIn", user: { id: "user_2", name: null, email: null } })
        const foreign = yield* phaseWhere((phase) => phase._tag === "Blocked" && phase.error.reason === "foreign_backend")
        return [noBackend, signedOut, foreign].map((phase) => (phase._tag === "Blocked" ? phase.error.reason : phase._tag))
      }),
    )
    expect(blocked).toEqual(["no_backend", "signed_out", "foreign_backend"])
    expect(backend.sockets).toEqual([])
  })

  it("dials before Clerk answers only for the user whose session cookie owns the backend", async () => {
    const cookie = (sub: string) =>
      `__session=h.${btoa(JSON.stringify({ sub })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.s`
    localStorage.setItem(BackendConfig.BACKEND_CONFIG_KEY, JSON.stringify(stored()))
    document.cookie = cookie("user_1")
    expect(await run(phaseTag("Connected"))).toEqual({ _tag: "Connected", generation: 1 })
    document.cookie = cookie("user_2")
    const phase = await run(phaseTag("Blocked"))
    expect(phase._tag === "Blocked" && phase.error.reason).toBe("foreign_backend")
    document.cookie = "__session=; expires=Thu, 01 Jan 1970 00:00:00 GMT"
    const unknown = await run(phaseTag("Blocked"))
    expect(unknown._tag === "Blocked" && unknown.error.reason).toBe("signed_out")
  })

  it("dials once a backend is stored", async () => {
    const phases = await run(
      Effect.gen(function* () {
        const auth = yield* AuthSession.AuthSession
        yield* auth.publish({ _tag: "SignedIn", user: { id: "user_1", name: null, email: null } })
        yield* phaseTag("Blocked")
        yield* (yield* BackendConfig.BackendConfig).set(Option.some(stored()))
        return yield* phaseTag("Connected")
      }),
    )
    expect(phases).toEqual({ _tag: "Connected", generation: 1 })
  })
})

describe("ConnectionSupervisor health check", () => {
  const blockedOrBackoff = (phase: ConnectionPhase) => phase._tag === "Blocked" || phase._tag === "Backoff"
  const settleOn = (health: (url: URL) => Response | "network") => {
    backend.http = (url) => health(url)
    return run(Effect.andThen(signedInWithBackend, phaseWhere(blockedOrBackoff)))
  }
  const errorOf = (phase: ConnectionPhase) => (phase._tag === "Blocked" || phase._tag === "Backoff" ? { ...phase.error } : null)

  it("waits out a starting backend for its Retry-After", async () => {
    const before = Date.now()
    const phase = await settleOn(() => json({}, 503, { "retry-after": "3" }))
    expect(errorOf(phase)).toEqual({ _tag: "ConnectionTransientError", reason: "backend_starting", httpStatus: 503, retryAfterMs: 3_000 })
    expect(phase._tag === "Backoff" && phase.retryAtMs - before).toBeGreaterThanOrEqual(3_000)
    expect(phase._tag === "Backoff" && phase.retryAtMs - before).toBeLessThan(4_000)
    const bad = await settleOn(() => json({}, 503, { "retry-after": "soon" }))
    expect(errorOf(bad)).toMatchObject({ reason: "backend_starting", retryAfterMs: 1_000 })
    const none = await settleOn(() => json({}, 503))
    expect(errorOf(none)).toMatchObject({ reason: "backend_starting", retryAfterMs: 1_000 })
  })

  it("blocks on a refused key or an old protocol", async () => {
    expect(errorOf(await settleOn(() => json({}, 401)))).toEqual({ _tag: "ConnectionBlockedError", reason: "unauthorized", httpStatus: 401 })
    expect(errorOf(await settleOn(() => json({}, 426)))).toEqual({ _tag: "ConnectionBlockedError", reason: "unsupported_version", httpStatus: 426 })
    expect(errorOf(await settleOn(() => json({ ok: true, version: "0.2.9" })))).toEqual({ _tag: "ConnectionBlockedError", reason: "unsupported_version" })
    expect(errorOf(await settleOn(() => json({ ...HEALTHY, protocol: 2 })))).toEqual({
      _tag: "ConnectionBlockedError",
      reason: "unsupported_version",
      backendProtocol: 2,
    })
  })

  it("blocks on an origin that is not a backend", async () => {
    expect(errorOf(await settleOn(() => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })))).toEqual({
      _tag: "ConnectionBlockedError",
      reason: "not_a_backend",
      httpStatus: 200,
    })
    expect(errorOf(await settleOn(() => json({ hello: "world" })))).toEqual({ _tag: "ConnectionBlockedError", reason: "not_a_backend", httpStatus: 200 })
  })

  it("backs off on a server error", async () => {
    expect(errorOf(await settleOn(() => json({}, 500)))).toEqual({ _tag: "ConnectionTransientError", reason: "network", httpStatus: 500 })
  })

  it("diagnoses an unreachable backend: unpublished DNS, a CORS refusal, or the network", async () => {
    const health = (url: URL) => url.pathname === "/api/v1/health"
    const dnsPending = await settleOn((url) => (url.hostname === "cloudflare-dns.com" ? json({ Status: 3 }) : health(url) ? "network" : json({}, 404)))
    expect(errorOf(dnsPending)).toEqual({ _tag: "ConnectionTransientError", reason: "dns_pending" })
    const noAnswer = await settleOn((url) => (url.hostname === "cloudflare-dns.com" ? json({ Status: 0, Answer: [] }) : health(url) ? "network" : json({}, 404)))
    expect(errorOf(noAnswer)).toMatchObject({ reason: "dns_pending" })
    let healthCalls = 0
    const cors = await settleOn((url) => {
      if (url.hostname === "cloudflare-dns.com") return json({ Status: 0, Answer: [{}] })
      return health(url) && healthCalls++ === 0 ? "network" : new Response(null, { status: 200 })
    })
    expect(errorOf(cors)).toEqual({ _tag: "ConnectionBlockedError", reason: "cors_blocked" })
    const offline = await settleOn(() => "network")
    expect(errorOf(offline)).toEqual({ _tag: "ConnectionTransientError", reason: "network" })
  })

  it("skips the DNS check for a loopback backend", async () => {
    const asked: string[] = []
    backend.http = (url) => {
      asked.push(url.hostname)
      return "network"
    }
    await run(
      Effect.gen(function* () {
        const config = yield* BackendConfig.BackendConfig
        yield* config.set(Option.some({ ...stored(), backendOrigin: "http://localhost:8787" }))
        yield* (yield* AuthSession.AuthSession).publish({ _tag: "SignedIn", user: { id: "user_1", name: null, email: null } })
        yield* phaseTag("Backoff")
      }),
    )
    expect(asked).not.toContain("cloudflare-dns.com")
  })
})

describe("ConnectionSupervisor socket", () => {
  it("blocks as unauthorized when a socket never opens and the key is refused", async () => {
    backend.refuseSocket = true
    backend.http = (url) => (url.pathname === "/api/v1/auth" ? new Response(null, { status: 401 }) : json(HEALTHY))
    const phase = await run(Effect.andThen(signedInWithBackend, phaseTag("Blocked")))
    expect(phase._tag === "Blocked" && { ...phase.error }).toEqual({ _tag: "ConnectionBlockedError", reason: "unauthorized", httpStatus: 401 })
  })

  it("backs off as a closed socket when the key is fine", async () => {
    backend.refuseSocket = true
    let authHeader: string | undefined
    backend.http = (url, init) => {
      if (url.pathname === "/api/v1/auth") authHeader = init.authorization
      return url.pathname === "/api/v1/auth" ? new Response(null, { status: 200 }) : json(HEALTHY)
    }
    const phase = await run(Effect.andThen(signedInWithBackend, phaseTag("Backoff")))
    expect(phase._tag === "Backoff" && phase.error.reason).toBe("socket_closed")
    expect(phase._tag === "Backoff" && phase.attempt).toBe(1)
    expect(authHeader).toBe("Bearer key-1")
  })

  it("reconnects after the backend drops the socket, with a new generation", async () => {
    const generations = await run(
      Effect.gen(function* () {
        yield* signedInWithBackend
        const first = yield* phaseTag("Connected")
        backend.open[0]!.drop()
        const second = yield* phaseWhere((phase) => phase._tag === "Connected" && phase.generation === 2, 5_000)
        return [first, second].map((phase) => (phase._tag === "Connected" ? phase.generation : 0))
      }),
    )
    expect(generations).toEqual([1, 2])
    expect(backend.sockets).toHaveLength(2)
  })

  it("dials again at once when woken during a backoff", async () => {
    backend.refuseSocket = true
    const sockets = await run(
      Effect.gen(function* () {
        yield* signedInWithBackend
        yield* phaseTag("Backoff")
        const before = backend.sockets.length
        backend.refuseSocket = false
        yield* (yield* ConnectionSupervisor).wake
        yield* phaseTag("Connected", 1_000)
        return [before, backend.sockets.length]
      }),
    )
    expect(sockets).toEqual([1, 2])
  })
})

describe("ConnectionSupervisor calls and streams", () => {
  it("answers a call on the live session", async () => {
    backend.rpc = (tag) => ({ value: { theme: "dark", tag } })
    const answer = await run(Effect.andThen(signedInWithBackend, Effect.flatMap(ConnectionSupervisor, (c) => c.call("settings.get", {}))))
    expect(answer).toEqual({ theme: "dark", tag: "settings.get" })
  })

  it("waits briefly for a socket before calling", async () => {
    const answer = await run(
      Effect.gen(function* () {
        const pending = yield* Effect.forkScoped(Effect.flatMap(ConnectionSupervisor, (c) => c.call("settings.get", {})))
        yield* signedInWithBackend
        return yield* Fiber.join(pending)
      }),
    )
    expect(answer).toEqual({ tag: "settings.get" })
  })

  it("passes the backend's refusal through as a RequestError", async () => {
    backend.rpc = () => ({ failure: { code: "not_found", message: "No such thread" } })
    const exit = await run(Effect.andThen(signedInWithBackend, Effect.exit(Effect.flatMap(ConnectionSupervisor, (c) => c.call("settings.get", {})))))
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" && requestErrorOf(exit.cause.reasons[0].error)).toEqual({
      _tag: "RequestError",
      code: "not_found",
      message: "No such thread",
    })
  })

  it("fails a call as disconnected when the socket drops under it", async () => {
    backend.rpc = () => "hang"
    const exit = await run(
      Effect.gen(function* () {
        yield* signedInWithBackend
        yield* phaseTag("Connected")
        const pending = yield* Effect.forkScoped(Effect.flatMap(ConnectionSupervisor, (c) => c.call("settings.get", {})))
        yield* Effect.sleep("30 millis")
        backend.open[0]!.drop()
        return yield* Fiber.await(pending)
      }),
    )
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" && requestErrorOf(exit.cause.reasons[0].error)).toEqual({
      _tag: "RequestError",
      code: "disconnected",
      message: "Connection lost",
    })
  })

  it("publishes app events from the session's subscription, across reconnects", async () => {
    const events = await run(
      Effect.gen(function* () {
        const connection = yield* ConnectionSupervisor
        const subscription = yield* PubSub.subscribe(connection.appEvents)
        yield* signedInWithBackend
        yield* phaseTag("Connected")
        yield* subscribed
        backend.emit({ seq: 1, event: "thread.created", payload: { id: "t1" } } as AppEvent)
        const first = yield* PubSub.take(subscription)
        backend.open[0]!.drop()
        yield* phaseWhere((phase) => phase._tag === "Connected" && phase.generation === 2, 5_000)
        yield* subscribed
        backend.emit({ seq: 2, event: "thread.created", payload: { id: "t2" } } as AppEvent)
        const second = yield* PubSub.take(subscription)
        return [first, second].map((event) => event.seq)
      }),
    )
    expect(events).toEqual([1, 2])
    expect(backend.requests.filter((tag) => tag === "events.subscribe")).toHaveLength(2)
  })
})
