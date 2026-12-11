import { ClerkProvider, useAuth, useClerk, useUser } from "@clerk/react"
import * as Effect from "effect/Effect"
import { useEffect } from "react"
import { runtime } from "~/lib/runtime"
import { AuthSession, type AuthState } from "./AuthSession"

/** Publishes Clerk's state into AuthSession. Clerk lives in this lazy chunk; nothing else in the app touches it. */
function Publish() {
  const clerk = useClerk()
  const { isLoaded, isSignedIn, userId, getToken } = useAuth()
  const { user } = useUser()

  // Clerk is an external system: hand its instance to the service once.
  useEffect(() => {
    runtime.runFork(
      Effect.flatMap(AuthSession, (auth) =>
        auth.attachClerk({
          getToken: () => getToken(),
          openSignIn: (email) => clerk.openSignIn(email ? { initialValues: { emailAddress: email } } : undefined),
          signOut: () => clerk.signOut(),
        }),
      ),
    )
  }, [clerk, getToken])

  const name = user?.firstName || user?.username || user?.fullName || user?.primaryEmailAddress?.emailAddress?.split("@")[0] || null
  const email = user?.primaryEmailAddress?.emailAddress ?? null
  const failed = clerk.status === "error"
  // Clerk's answer is an external event: mirror it into the service whenever it changes.
  useEffect(() => {
    const next: AuthState | null = failed
      ? { _tag: "Unavailable" }
      : !isLoaded
        ? null
        : isSignedIn && userId
          ? { _tag: "SignedIn", user: { id: userId, name, email } }
          : { _tag: "SignedOut" }
    if (next) runtime.runFork(Effect.flatMap(AuthSession, (auth) => auth.publish(next)))
  }, [failed, isLoaded, isSignedIn, userId, name, email])

  return null
}

export default function ClerkBridge({ publishableKey }: { readonly publishableKey: string }) {
  return (
    <ClerkProvider publishableKey={publishableKey}>
      <Publish />
    </ClerkProvider>
  )
}
