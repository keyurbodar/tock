import { ClerkProvider, useAuth, useClerk, useUser } from "@clerk/react"
import { loadClerkUIScript } from "@clerk/shared/loadClerkJsScript"
import * as Effect from "effect/Effect"
import { useEffect, useMemo, type ComponentProps } from "react"
import { runtime } from "~/lib/runtime"
import { AuthSession, type AuthState } from "./AuthSession"

declare global {
  // Set by @clerk/ui's browser script.
  var __internal_ClerkUICtor: unknown
}

/**
 * Clerk's UI (sign-in modal, ~266 KB from clerk.kiko.works) loads only when something asks for it. clerk-js accepts
 * the UI constructor as a promise (`clerkUICtor`) and awaits it only when a component opens, so a signed-in returning
 * user loads just the headless session runtime.
 */
function deferredClerkUi(publishableKey: string) {
  let request: () => void = () => undefined
  const ctor = new Promise<unknown>((resolve, reject) => {
    request = () => {
      request = () => undefined
      loadClerkUIScript({ publishableKey }).then(() => resolve(globalThis.__internal_ClerkUICtor), reject)
    }
  })
  return { ctor, load: () => request() }
}

/** Publishes Clerk's state into AuthSession. Clerk lives in this lazy chunk; nothing else in the app touches it. */
function Publish({ loadUi }: { readonly loadUi: () => void }) {
  const clerk = useClerk()
  const { isLoaded, isSignedIn, userId, getToken } = useAuth()
  const { user } = useUser()

  // Clerk is an external system: hand its instance to the service once.
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- attaches the loaded Clerk instance to the AuthSession service
  useEffect(() => {
    runtime.runFork(
      Effect.flatMap(AuthSession, (auth) =>
        auth.attachClerk({
          getToken: () => getToken(),
          openSignIn: (email) => {
            loadUi()
            clerk.openSignIn(email ? { initialValues: { emailAddress: email } } : undefined)
          },
          signOut: () => clerk.signOut(),
        }),
      ),
    )
  }, [clerk, getToken, loadUi])

  const name = user?.firstName || user?.username || user?.fullName || user?.primaryEmailAddress?.emailAddress?.split("@")[0] || null
  const email = user?.primaryEmailAddress?.emailAddress ?? null
  const failed = clerk.status === "error"
  // Clerk's answer is an external event: mirror it into the service whenever it changes.
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- publishes Clerk's auth state to the AuthSession service as it changes
  useEffect(() => {
    const next: AuthState | null = failed
      ? { _tag: "Unavailable" }
      : !isLoaded
        ? null
        : isSignedIn && userId
          ? { _tag: "SignedIn", user: { id: userId, name, email } }
          : { _tag: "SignedOut" }
    // A signed-out visitor is about to need the sign-in modal: fetch its UI now rather than on the click.
    if (next?._tag === "SignedOut") loadUi()
    if (next) runtime.runFork(Effect.flatMap(AuthSession, (auth) => auth.publish(next)))
  }, [failed, isLoaded, isSignedIn, userId, name, email, loadUi])

  return null
}

export default function ClerkBridge({ publishableKey }: { readonly publishableKey: string }) {
  const ui = useMemo(() => deferredClerkUi(publishableKey), [publishableKey])
  // `clerkUICtor` reaches clerk.load() through the provider's options; @clerk/react's types don't list it.
  const props: ComponentProps<typeof ClerkProvider> & { readonly clerkUICtor: Promise<unknown> } = {
    publishableKey,
    prefetchUI: false,
    clerkUICtor: ui.ctor,
    children: <Publish loadUi={ui.load} />,
  }
  return <ClerkProvider {...props} />
}
