import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import { createSignal, onCleanup, type Accessor } from "solid-js"

/** Bridges an Effect `SubscriptionRef` into a Solid signal, interrupting its change fiber on cleanup. */
export function createSubscriptionRef<A>(ref: SubscriptionRef.SubscriptionRef<A>): Accessor<A> {
  const [box, setBox] = createSignal({ current: SubscriptionRef.getUnsafe(ref) })
  const fiber = Effect.runFork(
    SubscriptionRef.changes(ref).pipe(Stream.runForEach((next) => Effect.sync(() => setBox({ current: next })))),
  )
  onCleanup(() => void Effect.runFork(Fiber.interrupt(fiber)))
  return () => box().current
}

/** Bridges an Effect `Stream` into a Solid signal with an initial value, interrupting on cleanup. */
export function createStreamSignal<A>(stream: Stream.Stream<A>, initial: A): Accessor<A> {
  const [box, setBox] = createSignal({ current: initial })
  const fiber = Effect.runFork(stream.pipe(Stream.runForEach((next) => Effect.sync(() => setBox({ current: next })))))
  onCleanup(() => void Effect.runFork(Fiber.interrupt(fiber)))
  return () => box().current
}
