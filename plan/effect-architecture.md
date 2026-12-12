# Using Effect properly in Kiko: the t3code way, on Effect v4

Date: 2026-12-11. Companion to `plan/performance-audit.md` §5 (E1–E8).

Sources:
- **t3code** `684a53a7`: `docs/internals/02_effect-services.md` and `09_connection-runtime.md`, `apps/web/src/lib/runtime.ts`, `apps/web/src/rpc/atomRegistry.ts`, `packages/client-runtime/src/connection/{model,supervisor}.ts`, and its `tsconfig.effect.json`.
- **Effect v4** canonical repo, `Effect-TS/effect` main `0029d51`: `LLMS.md` and `packages/effect/src/reactivity/*`.
- Your Effect v4 playbook.

**Every API named below was checked against the `effect@4.2.0` installed in tock**, which is the same version t3code pins. A few things that do *not* exist in 4.2.0 are called out where relevant: `Schema.TaggedErrorClass`, `Predicate.isRecord`, `Layer.scoped`, `Schema.toArbitrary`, and a `@effect/atom-react` package in tock (it would need adding at `4.2.0`).

## 1. The short version

"Using Effect properly" is a shape, not a count of `Effect.gen` calls. t3code's shape has six rules:

1. **Capabilities are services.** A `Context.Service` class holds the interface inline and a `static readonly layer` (or a module-level `layer`). Dependencies come from the environment (`yield* Other`), never as constructor parameters or module globals.
2. **Reusable effectful functions are `Effect.fn("Service.operation")`.** That gives every operation a span for free. Per-event or per-chunk work uses `Effect.fnUntraced`. Never write `(x) => Effect.gen(...)`.
3. **Effects run only at boundaries:** React, DO entry points (`fetch`, `webSocketMessage`, `alarm`), Worker `fetch`, and tests. A boundary uses **one** `ManagedRuntime` built from the app's layer. No `runFork`, `runSync` or `runPromise` inside services, stores or module scope.
4. **Fibers have owners.** Use `Effect.forkScoped` or `Effect.forkChild` inside a layer or scope, and `Effect.forkDetach` only for truly global work. No `Scope.makeUnsafe()` that is never closed.
5. **Failures are typed and structured.** `Schema.TaggedError` classes carry bounded attributes such as stage, reason and status; the raw cause stays in `cause`. Callers recover with `Effect.catchTags({...})` (even for one tag). Retries are `Effect.retry({ schedule, while })` keyed on the tag.
6. **Boundaries are parsed, not trusted.** localStorage, JSON columns, HTTP bodies and WebSocket frames go through `Schema.decodeUnknown*` / `Schema.fromJsonString`. Guards come from `Predicate`. Time comes from `Clock` or `DateTime`. I/O goes through `effect/http/HttpClient` with timeouts.

Kiko today breaks rules 1–4 in the client connection layer, and rule 6 at most boundaries. That is the code behind hangs H4 and H5. The server barely uses Effect, which is acceptable. The fix is to **adopt the shape at the boundaries and in the connection runtime, not to rewrite the DO in Effect**.

## 2. Where tock stands (measured)

| Signal | tock (150k lines) | t3code (977k lines) |
|---|---:|---:|
| `Context.Service` | 0 | 288 |
| `Effect.fn` / `fnUntraced` | 1 / 0 | 3,328 / 674 |
| `ManagedRuntime.make` | 0 | 9 |
| `Effect.runFork` / `runSync` | 22 / 17 (14 and 11 in `lib/rpc.ts`) | 4 / 11 |
| `Scope.makeUnsafe` | 3 (`rpc.ts`, `app-store.ts:1069`) | 2 |
| Layers built per request | 3 (`server/security/access.ts:130`, `control-plane/clerk-auth.ts:121`, `server/automation/push.ts:300`) | 0 |
| Hand-rolled `isRecord`-style guards | 13 | 18 (in a codebase 6.5× larger) |
| Effect language-service diagnostics | **only `apps/server`** extends `tsconfig.effect.json`; web-react, control-plane, `packages/client` and `packages/protocol` extend `tsconfig.base.json`, so the client RPC code is **never checked** | all packages; `globalDate`, `globalFetch`, `globalTimers`, `globalConsole`, `globalRandom` and `nodeBuiltinImport` are `error` |
| RPC server | a hand-written 126-case `switch` in `server/src/do/rpc.ts`, even though `packages/protocol` already defines a typed `RpcGroup` | `RpcServer` with group middleware for auth and instrumentation |

The `as unknown as` in `packages/protocol/src/rpc.ts:348` (building `RpcProtocol`) is also a sign that the group is assembled outside the type system.

## 3. Target architecture

```mermaid
flowchart TB
  subgraph Contracts["packages/protocol (pure: Schema only)"]
    RG[RpcProtocol: RpcGroup]
    ER[Schema.TaggedError classes]
    DM[Domain schemas]
  end
  subgraph Client["apps/web-react"]
    RT["lib/runtime.ts: one ManagedRuntime(AppLayer)"]
    BC[BackendConfig service: parsed localStorage]
    AU[AuthSession service: Clerk adapter]
    SV[ConnectionSupervisor service: typed phases and errors]
    SE[RpcSession service: RpcClient over Socket]
    LS[LiveSync service: events to query invalidation]
    UI[React: atoms or TanStack Query via runtime]
    RT --> BC & AU & SV & SE & LS
    UI -->|useAtomValue / runtime.runPromise| RT
  end
  subgraph Worker["apps/server Worker (stateless)"]
    WR["module-level ManagedRuntime: AccessVerifier, Cors"]
  end
  subgraph DO["TockDO"]
    DR["per-instance ManagedRuntime(DoLayer(ctx, env))"]
    RH["RpcProtocol.toLayer(handlers): thin decode, call, map"]
    SVC[Domain services: Threads, Snapshot, Mcp, Files, ...]
    DR --> RH --> SVC
  end
  Contracts --> Client & DO
  SE <-->|WebSocket| DR
```

## 4. Client: concrete rewrite of the connection layer

This is where Effect earns its keep. It replaces `lib/rpc.ts` (649 lines), the module-scope forks in `lib/live-sync.ts`, and the `appScope` in `state/app-store.ts`. It also closes H4 and H5 from the audit.

### 4.1 One runtime (t3code `apps/web/src/lib/runtime.ts`)

```ts
// apps/web-react/src/lib/runtime.ts
import * as Layer from "effect/Layer"
import * as ManagedRuntime from "effect/ManagedRuntime"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Socket from "effect/socket/Socket"
import * as BackendConfig from "~/backend/BackendConfig"
import * as AuthSession from "~/backend/AuthSession"
import * as ConnectionSupervisor from "~/backend/ConnectionSupervisor"
import * as LiveSync from "~/backend/LiveSync"

const AppLayer = LiveSync.layer.pipe(
  Layer.provideMerge(ConnectionSupervisor.layer),
  Layer.provideMerge(AuthSession.layer),
  Layer.provideMerge(BackendConfig.layer),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
  Layer.provide(FetchHttpClient.layer),
)

export const runtime = ManagedRuntime.make(AppLayer)
// Share the same service instances with atoms (t3code exports this exact bridge).
export const layer = Layer.effectContext(runtime.contextEffect)
```

Rules: nothing else in the app calls `Effect.run*`. Tests swap the layer, not the module. On sign-out, `runtime.dispose()` interrupts every fiber it owns, which removes the zombie loops behind H4.

### 4.2 Parse the boundary: `BackendConfig`

```ts
// apps/web-react/src/backend/BackendConfig.ts
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SubscriptionRef from "effect/SubscriptionRef"

export const StoredBackend = Schema.Struct({
  backendOrigin: Schema.String,
  accessKey: Schema.String,
  clerkUserId: Schema.String,          // required: a config with no owner is never trusted
  maxFileBytes: Schema.Number,
  deployedVersion: Schema.NullOr(Schema.String),
})
export type StoredBackend = typeof StoredBackend.Type

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(StoredBackend))
const KEY = "kiko.backend.config.v1"

export class BackendConfig extends Context.Service<
  BackendConfig,
  {
    readonly current: SubscriptionRef.SubscriptionRef<Option.Option<StoredBackend>>
    readonly set: (next: Option.Option<StoredBackend>) => Effect.Effect<void>
  }
>()("kiko/backend/BackendConfig") {}

export const layer = Layer.effect(
  BackendConfig,
  Effect.gen(function* () {
    // A corrupt or foreign value decodes to None and is dropped, never thrown at boot.
    const initial = decodeStored(globalThis.localStorage?.getItem(KEY) ?? "")
    const current = yield* SubscriptionRef.make(initial)
    const set = Effect.fn("BackendConfig.set")(function* (next: Option.Option<StoredBackend>) {
      yield* Effect.sync(() =>
        Option.match(next, {
          onNone: () => localStorage.removeItem(KEY),
          onSome: (cfg) => localStorage.setItem(KEY, JSON.stringify(cfg)),
        }),
      )
      yield* SubscriptionRef.set(current, next)
    })
    return BackendConfig.of({ current, set })
  }),
)
```

This replaces the hand-rolled `parseStoredConfig` plus listener set plus module cache in `lib/backend-config.ts`. Corrupt local state can no longer take boot down.

### 4.3 Typed connection states (t3code `connection/model.ts`)

H5 exists because every failure becomes `"closed"`. Model the reasons explicitly:

```ts
// apps/web-react/src/backend/connectionModel.ts
import * as Schema from "effect/Schema"

export const TransientReason = Schema.Literals([
  "network", "timeout", "backend_starting", "ticket_failed", "dns_pending",
])
export const BlockedReason = Schema.Literals([
  "signed_out", "no_backend", "foreign_backend", "unauthorized", "cors_blocked", "unsupported_version",
])

export class ConnectionTransientError extends Schema.TaggedError<ConnectionTransientError>()(
  "ConnectionTransientError",
  { reason: TransientReason, httpStatus: Schema.optionalKey(Schema.Number) },
) {}

export class ConnectionBlockedError extends Schema.TaggedError<ConnectionBlockedError>()(
  "ConnectionBlockedError",
  { reason: BlockedReason, httpStatus: Schema.optionalKey(Schema.Number) },
) {}

export type ConnectionPhase =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Connecting"; readonly attempt: number; readonly stage: "preparing" | "opening" | "synchronizing" }
  | { readonly _tag: "Connected"; readonly generation: number }
  | { readonly _tag: "Backoff"; readonly error: ConnectionTransientError; readonly retryAtMs: number }
  | { readonly _tag: "Blocked"; readonly error: ConnectionBlockedError }
```

The UI maps each `Blocked` reason to a sentence and an action, for example "Your backend's address isn't reachable yet (DNS). Retrying in 20 s". There is no generic spinner.

### 4.4 The supervisor: one retry owner, typed recovery

```ts
// apps/web-react/src/backend/ConnectionSupervisor.ts (shape only)
const prepare = Effect.fn("Connection.prepare")(function* () {
  const auth = yield* AuthSession.AuthSession
  const config = yield* BackendConfig.BackendConfig
  const user = yield* auth.currentUserId              // Option<string>
  const cfg = yield* SubscriptionRef.get(config.current)
  if (Option.isNone(cfg)) return yield* new ConnectionBlockedError({ reason: "no_backend" })
  if (Option.isSome(user) && user.value !== cfg.value.clerkUserId)
    return yield* new ConnectionBlockedError({ reason: "foreign_backend" })   // H4: never dial a foreign key
  return cfg.value                                     // never a same-origin fallback
})

const diagnose = Effect.fn("Connection.diagnose")(function* (cfg: StoredBackend) {
  // Simple GET with no custom headers, so there's no preflight. If this works but the ticket POST fails, it's CORS.
  // If it fails, ask DNS-over-HTTPS whether the host resolves: dns_pending vs network.
})

const attempt = Effect.fn("Connection.attempt")(function* () {
  const cfg = yield* prepare()
  const ticket = yield* fetchTicket(cfg).pipe(
    Effect.timeout("5 seconds"),
    Effect.catchTags({ TimeoutError: () => new ConnectionTransientError({ reason: "timeout" }) }),
  )
  // open the socket with RpcClient.makeProtocolSocket, publish the session, await its end ...
})

const supervise = attempt().pipe(
  Effect.retry({ schedule: reconnectSchedule, while: (e) => e._tag === "ConnectionTransientError" }),
  Effect.catchTags({
    ConnectionBlockedError: (error) =>
      SubscriptionRef.set(phase, { _tag: "Blocked", error }).pipe(Effect.andThen(awaitWakeup)),
  }),
  Effect.forever,
)

// inside the layer:
yield* Effect.forkScoped(supervise)        // owned by the runtime; dispose() stops it
```

These are the same rules t3code follows (`09_connection-runtime.md`):
- The supervisor is the **only** retry owner.
- Endpoint resolution and opening are single attempts.
- Blocked and offline states wait for an explicit wakeup: sign-in, config change, the online event, or the user pressing Retry.
- An open socket does not mean the backend is usable; subscriptions report their own sync state.

### 4.5 Feeding React

Two options. Both go through the same runtime.

- **Option A, incremental (recommended first).** Keep zustand and TanStack Query. A `queryFn` becomes `() => runtime.runPromise(RpcSession.call("providers.list", {}))`. Connection phase reaches React through one `useSyncExternalStore` over `SubscriptionRef.changes(phase)`. `LiveSync` is a service whose layer forks its `appEvents` consumer with `Effect.forkScoped`, which replaces the two module-scope `Effect.runFork` calls in `live-sync.ts:285,299`.
- **Option B, t3code's end state.** Add `@effect/atom-react@4.2.0` and keep one registry, as in t3code's `rpc/atomRegistry.ts` (`AtomRegistry.make()` plus `RegistryContext.Provider`). Create `const runtimeAtom = Atom.runtime(layer)` from the `layer` exported in §4.1. Then use `runtimeAtom.subscriptionRef(...)` for the connection phase, `runtimeAtom.atom(effect)` for reads, and `runtimeAtom.fn(...)` for mutations. `effect/reactivity/AtomRpc.Service` can generate query and mutation atoms straight from `RpcProtocol`, with `reactivityKeys` for invalidation, which replaces the hand-written `invalidateQueries` fan-out in `live-sync.ts`. All of these exist in 4.2.0.

## 5. Server: where Effect fits in a Worker and a Durable Object

### 5.1 Stateless Worker: one runtime per isolate, no per-request layers

```ts
// apps/server/src/security/AccessVerifier.ts
export class AccessVerifier extends Context.Service<
  AccessVerifier,
  { readonly verify: (request: Request) => Effect.Effect<Owner, AccessDenied> }
>()("kiko/security/AccessVerifier") {}

export const layer = Layer.effect(
  AccessVerifier,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient
    // Fetched at most once per TTL per isolate; keys are imported once, not per request.
    const keys = yield* Effect.cachedWithTTL(loadAndImportJwks(http), "10 minutes")
    const verify = Effect.fn("AccessVerifier.verify")(function* (request: Request) { /* ... */ })
    return AccessVerifier.of({ verify })
  }),
)

// apps/server/src/index.ts (module scope = once per isolate)
const workerRuntime = ManagedRuntime.make(
  layer.pipe(Layer.provide(accessCryptoLayer), Layer.provide(FetchHttpClient.layer)),
)
// fetch(): const owner = await workerRuntime.runPromise(AccessVerifier.use((v) => v.verify(request)))
```

This fixes E3: today `Layer.mergeAll(Jwks.layerLocal(keySet), accessCryptoLayer)` is built and provided on every request. The same applies to `control-plane/clerk-auth.ts` and `automation/push.ts`. For env-dependent values, use `Layer.unwrap` or a small `WorkerEnv` service seeded once.

### 5.2 Durable Object: a per-instance runtime, used only at entry points

```ts
// apps/server/src/do/runtime.ts
export const makeDoRuntime = (ctx: DurableObjectState, env: Env) =>
  ManagedRuntime.make(
    DoRpcHandlers.layer.pipe(
      Layer.provideMerge(DomainServices.layer),     // Threads, Snapshot, Mcp, Files, ... each lazy
      Layer.provide(Layer.succeed(DoContext, DoContext.of({ ctx, env }))),
      Layer.provide(FetchHttpClient.layer),
    ),
  )

// TockDO: entry points are the only boundary
async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
  await this.runtime.runPromise(DoRpc.dispatch(ws, msg))
}
```

Effect then directly fixes the cold-start problems:
- **Lazy, memoized services (H6).** A layer is built only when its service is first needed. MCP becomes a service whose connections are created by `Effect.cached` on first use, not restored on every wake. Expensive startup moves out of `blockConcurrencyWhile` into `Effect.forkScoped` work after the first response.
- **A typed RPC server instead of the 126-case switch.** Build `RpcProtocol.toLayer({ "providers.list": () => providers.list(), ... })` and serve unary calls with `RpcServer.makeNoSerialization(RpcProtocol, { onFromServer })`, feeding frames from `webSocketMessage` and replying through `ws.send`. Handlers do exactly three things: decode, call one service method, and map errors (t3code's rule). Group middleware adds auth and timing once. **Caveat:** keep the existing hibernation-safe broadcast for `chat.subscribe` and `events.subscribe`. A long-lived RPC stream would keep the DO awake and is lost on eviction anyway; the attachment-based resubscribe already handles that correctly.
- **Spans become Server-Timing (E4).** With every service method an `Effect.fn("Snapshot.forThread")`, a small tracer layer can collect span durations per request and write the `Server-Timing` header or an RPC `t` field. That turns H6 and H11 from guesses into numbers.
- **Outbound I/O with timeouts (E6).** Replace the raw `fetch` calls in `memory/skills.ts` (8), `embeddings.ts:80`, `push.ts:346`, `djs.ts:22` and `artifacts.ts:211` with `HttpClient` plus `HttpClient.filterStatusOk`, `Effect.timeout("10 seconds")` and `HttpClient.retryTransient(...)`.

What **not** to convert: the pi-durable harness adapter, the SQLite stores' row mapping, and hot loops. Wrap them as services where they meet Effect code, and leave their internals as plain TypeScript.

### 5.3 The control plane's deploy job (H2)

The connect flow should be a job with steps, retries and progress. On Workers, the simplest durable engine is a Durable Object (or Cloudflare Workflows) that runs an Effect program per step:
- `Effect.fn("Deploy.exchange")`
- `Effect.fn("Deploy.upload")` with `Effect.retry` on `CloudflareApiError` tagged `transient`
- `Effect.fn("Deploy.verifyReachability")`

The job persists its step after each one. `effect/workflow` ships in 4.2.0, but it needs a `WorkflowEngine` implementation, so use it only if you want to own one; a DO-backed job is less machinery.

## 6. v4 features worth using here (all present in 4.2.0)

| Feature | Use in Kiko |
|---|---|
| `Context.Service` + `X.of(...)` + module `layer` | every client and server capability (§4, §5) |
| `Effect.fn("Svc.op")` / `fnUntraced` / `Effect.fn.Return<A, E, R>` | every reusable function; untraced for per-frame and per-delta work in stream handling |
| Layer memoization across `provide` (shared memo map); `Effect.provide(layer, { local: true })` / `Layer.fresh` for isolation | one `AppLayer`; fresh layers per test |
| `ManagedRuntime.make` + `Layer.effectContext(runtime.contextEffect)` | the single client runtime shared with atoms (t3code pattern) |
| `Effect.forkScoped` / `forkChild` / `forkDetach` | supervisor and LiveSync fibers owned by layers; nothing detached by accident |
| `Effect.catchTags({...})`, `Effect.catchReason`, `Effect.catchEager` | typed recovery for connection reasons and Cloudflare deploy errors |
| `Effect.timeout` / `timeoutOrElse`, `Stream.timeoutOrElse`, `Schedule.min` / `jittered` | bounded waits everywhere; the reconnect schedule already uses `Schedule.min` |
| `Effect.cachedWithTTL`, `Effect.cached`, `Cache.make` | JWKS per isolate; lazy MCP clients; model catalogs |
| `Schema.fromJsonString`, `decodeUnknownOption` / `Effect` / `Exit`, `Schema.TaggedUnion`, `toType` / `toEncoded` | localStorage, hot snapshot, D1 and SQLite JSON columns, WebSocket frames |
| `Predicate.isObject` / `isString` / `hasProperty` | replace the 13 hand-rolled guards (`Predicate.isRecord` does not exist in 4.2.0) |
| `effect/http/HttpClient` + `FetchHttpClient.layer` | all outbound calls, with `retryTransient` and `filterStatusOk` |
| `Effect.abortSignal` | pass the fiber's signal to any remaining `fetch`, so interruption cancels I/O |
| `Clock` / `DateTime` | backoff, TTLs and timestamps in Effect code (testable with `TestClock`) |
| `effect/reactivity` (`Atom.runtime`, `AtomRegistry`, `AtomRpc.Service`) | Option B React bridge |
| `effect/observability/Otlp` | optional export of the same spans to a collector later |
| `Context.Reference` | feature flags and config with defaults (for example `StartupBudgetMs`) |
| `LayerRef` | swap the backend connection layer at runtime when the user switches accounts, instead of rebuilding by hand |

## 7. Guardrails so this sticks

1. **Turn on the Effect language service everywhere.** Make `apps/web-react`, `apps/control-plane`, `packages/client` and `packages/protocol` extend `tsconfig.effect.json`. Today only `apps/server` does, so `rpc.ts` has never been checked. Then raise `globalFetchInEffect`, `globalTimersInEffect`, `globalDateInEffect` and `runEffectInsideEffect` to errors (most are already set; they just don't apply outside the server), and later `globalFetch` and `globalTimers` as t3code does.
2. **Lint for runtime calls.** An oxlint rule that fails on `Effect.run*` and `Scope.makeUnsafe` outside `lib/runtime.ts`, DO entry points and tests (`packages/lint/check.ts` already hosts custom checks).
3. **Review checklist** (copied from t3code `02_effect-services.md`, adapted):
   - Does any RPC handler do more than decode, call one service method, and map errors?
   - Is every reusable effectful function an `Effect.fn` with a `Service.operation` name?
   - Does any fiber lack an owner?
   - Is every boundary value decoded by Schema?
   - Does every outbound call have a timeout?
4. **knip** already runs, and it will flag the old `rpc.ts` facade once callers migrate. Delete it in the same change (no compatibility shims; t3code's "Moves" rule).

## 8. Migration order (fits Phase 3 of the audit plan)

| Step | Change | Removes | Size |
|---|---|---|---|
| 1 | Language service on for all packages; fix what it reports | silent misuse | S |
| 2 | `lib/runtime.ts` + `BackendConfig` + `AuthSession` services | H4 pre-auth connects; corrupt-config boot failures | M |
| 3 | `ConnectionSupervisor` with typed phases and errors; delete `lib/rpc.ts`'s facade | H5 silent loops; 14 `runFork` + 11 `runSync` | L |
| 4 | `LiveSync` service; delete the module-scope forks | E2 | S |
| 5 | Worker `AccessVerifier` + control-plane `ClerkVerifier` with cached JWKS | E3 per-request layers | S |
| 6 | DO runtime with lazy domain services; MCP lazy; startup out of `blockConcurrencyWhile` | H6 | L |
| 7 | `RpcProtocol.toLayer` handlers for unary calls; delete the 126-case switch | dispatch drift; no middleware | L |
| 8 | Span-to-Server-Timing tracer; `HttpClient` with timeouts for outbound calls | E4, E6 | M |
| 9 | Optional: atoms (`@effect/atom-react@4.2.0`) and `AtomRpc` replacing TanStack Query | manual invalidation fan-out | L |
