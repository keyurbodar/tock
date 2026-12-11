import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as ManagedRuntime from "effect/ManagedRuntime"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Atom from "effect/reactivity/Atom"
import type * as SubscriptionRef from "effect/SubscriptionRef"
import * as AuthSession from "~/backend/AuthSession"
import * as BackendConfig from "~/backend/BackendConfig"
import * as BackendSync from "~/backend/BackendSync"
import * as Connection from "~/backend/connection-layer"
import * as ControlPlane from "~/backend/ControlPlane"
import * as Rum from "~/backend/Rum"

const AppLayer = Layer.mergeAll(BackendSync.layer, Rum.layer.pipe(Layer.provideMerge(Connection.layer))).pipe(
  Layer.provideMerge(ControlPlane.layer),
  Layer.provideMerge(AuthSession.layer),
  Layer.provideMerge(BackendConfig.layer),
  Layer.provideMerge(FetchHttpClient.layer),
)

export type AppServices = Layer.Success<typeof AppLayer>

/** The app's one runtime: every client service lives here, and only React and DOM boundaries run effects through it. */
export const runtime = ManagedRuntime.make(AppLayer)

/** A React-readable atom over a service's `SubscriptionRef`, resolved on first read. */
export const serviceRefAtom = <A>(select: Effect.Effect<SubscriptionRef.SubscriptionRef<A>, never, AppServices>): Atom.Writable<A> =>
  Atom.subscriptionRef(() => runtime.runSync(select))

/** Atoms that run effects share the runtime's service instances (t3code's bridge). */
export const runtimeAtom = Atom.runtime(Layer.effectContext(runtime.contextEffect))
