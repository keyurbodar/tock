import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import { runtime } from "~/lib/runtime"
import { AuthSession } from "./AuthSession"
import { BackendConfig, type StoredBackend } from "./BackendConfig"
import { BackendSync } from "./BackendSync"

export const getAuthToken = (): Promise<string | null> =>
  runtime.runPromise(
    Effect.flatMap(AuthSession, (auth) => auth.token).pipe(Effect.option, Effect.map(Option.getOrNull)),
  )

export const openSignIn = (email?: string): void => {
  runtime.runFork(Effect.flatMap(AuthSession, (auth) => auth.openSignIn(email)))
}

export const signOut = (): Promise<void> => runtime.runPromise(Effect.flatMap(AuthSession, (auth) => auth.signOut))

/** Asks the control plane for the signed-in user's backend and stores the answer. */
export const refreshBackend = (): Promise<StoredBackend | null> =>
  runtime.runPromise(
    Effect.flatMap(BackendSync, (sync) => sync.refresh).pipe(
      Effect.map(Option.getOrNull),
      Effect.orElseSucceed(() => null),
    ),
  )

/** Forgets the stored backend, after the control plane disconnected it. */
export const forgetBackend = (): Promise<void> =>
  runtime.runPromise(Effect.flatMap(BackendConfig, (config) => config.set(Option.none())))
