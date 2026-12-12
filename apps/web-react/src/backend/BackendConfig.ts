import { ApiRoute } from "@kiko/protocol"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"

/** The signed-in user's backend, as the control plane hands it over and localStorage keeps it. */
export const StoredBackend = Schema.Struct({
  backendOrigin: Schema.String,
  /** Absent from configs saved before the gateway, which only knew the direct route. */
  apiRoute: Schema.optionalKey(ApiRoute),
  accessKey: Schema.String,
  /** The Clerk user this backend belongs to. A config is only ever used for that user. */
  clerkUserId: Schema.String,
  cfAccountId: Schema.NullOr(Schema.String),
  cfSubdomain: Schema.NullOr(Schema.String),
  workerName: Schema.NullOr(Schema.String),
  r2Enabled: Schema.Boolean,
  maxFileBytes: Schema.Number,
  deployedVersion: Schema.NullOr(Schema.String),
  latestVersion: Schema.NullOr(Schema.String),
  updateAvailable: Schema.Boolean,
})
export type StoredBackend = typeof StoredBackend.Type

/** Whether the browser reaches this backend through app.kiko.works' same-origin `/api` gateway. */
export const throughGateway = (backend: StoredBackend): boolean => backend.apiRoute === "gateway"

export const BACKEND_CONFIG_KEY = "kiko.backend.config.v1"

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(StoredBackend))
const encodeStored = Schema.encodeSync(Schema.fromJsonString(StoredBackend))

/** localStorage, or null where the browser refuses it (storage disabled, sandboxed frames). */
function storage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/** Reads the stored config; a corrupt or foreign value is dropped, never thrown at boot. */
function readStoredBackend(): Option.Option<StoredBackend> {
  const store = storage()
  const raw = store?.getItem(BACKEND_CONFIG_KEY) ?? null
  if (raw === null) return Option.none()
  const decoded = decodeStored(raw)
  if (Option.isNone(decoded)) store?.removeItem(BACKEND_CONFIG_KEY)
  return decoded
}

export const sameConnection = (a: Option.Option<StoredBackend>, b: Option.Option<StoredBackend>): boolean =>
  Option.isSome(a) && Option.isSome(b)
    ? a.value.backendOrigin === b.value.backendOrigin &&
      a.value.accessKey === b.value.accessKey &&
      a.value.clerkUserId === b.value.clerkUserId &&
      throughGateway(a.value) === throughGateway(b.value)
    : Option.isNone(a) && Option.isNone(b)

export class BackendConfig extends Context.Service<
  BackendConfig,
  {
    readonly current: SubscriptionRef.SubscriptionRef<Option.Option<StoredBackend>>
    /** Emits whenever the endpoint, key or owner changes (not on version metadata), starting with the current value. */
    readonly connectionChanges: Stream.Stream<Option.Option<StoredBackend>>
    readonly set: (next: Option.Option<StoredBackend>) => Effect.Effect<void>
  }
>()("@kiko/web-react/backend/BackendConfig") {}

export const layer = Layer.effect(
  BackendConfig,
  Effect.gen(function* () {
    const current = yield* SubscriptionRef.make(readStoredBackend())
    // Another tab signed out or connected a backend: follow it.
    yield* Stream.fromEventListener<StorageEvent>(globalThis, "storage").pipe(
      Stream.filter((event) => event.key === BACKEND_CONFIG_KEY || event.key === null),
      Stream.runForEach(() => SubscriptionRef.set(current, readStoredBackend())),
      Effect.forkScoped,
    )
    const set = Effect.fn("BackendConfig.set")(function* (next: Option.Option<StoredBackend>) {
      yield* Effect.sync(() =>
        Option.match(next, {
          onNone: () => storage()?.removeItem(BACKEND_CONFIG_KEY),
          onSome: (config) => storage()?.setItem(BACKEND_CONFIG_KEY, encodeStored(config)),
        }),
      )
      yield* SubscriptionRef.set(current, next)
    })
    const connectionChanges = SubscriptionRef.changes(current).pipe(Stream.changesWith(sameConnection))
    return BackendConfig.of({ current, connectionChanges, set })
  }),
)
