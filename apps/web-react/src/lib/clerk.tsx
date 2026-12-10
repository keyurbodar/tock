import { ClerkProvider, useAuth, useClerk, useUser } from "@clerk/react"
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react"
import {
  getBackendConfig,
  setBackendConfig,
  subscribeBackendConfig,
  type BackendConnectionConfig,
} from "./backend-config"
import { syncUserBackendFromControlPlane } from "./cloudflare-onboarding"

const PROD_CLERK_PK = "pk_live_Y2xlcmsua2lrby53b3JrcyQ"

/** Resolve the active Clerk publishable key: explicit env var, or prod key when hosted on app.kiko.works. */
export function resolveClerkPublishableKey(): string | null {
  const fromEnv = (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)?.trim()
  if (fromEnv) return fromEnv
  if (typeof window !== "undefined" && window.location.hostname === "app.kiko.works") {
    return PROD_CLERK_PK
  }
  return null
}

export interface KikoAuthState {
  readonly enabled: boolean
  readonly isLoaded: boolean
  readonly isSignedIn: boolean
  readonly userId: string | null
  readonly userName: string | null
  readonly userEmail: string | null
  readonly backend: BackendConnectionConfig | null
  readonly backendSyncing: boolean
  readonly getToken: () => Promise<string | null>
  readonly openSignIn: (opts?: { readonly email?: string }) => void
  readonly refreshBackend: () => Promise<BackendConnectionConfig | null>
  readonly signOut: () => Promise<void>
}

const DEFAULT_AUTH_STATE: KikoAuthState = {
  enabled: false,
  isLoaded: true,
  isSignedIn: false,
  userId: null,
  userName: null,
  userEmail: null,
  backend: null,
  backendSyncing: false,
  getToken: async () => null,
  openSignIn: () => undefined,
  refreshBackend: async () => null,
  signOut: async () => undefined,
}

const KikoAuthContext = createContext<KikoAuthState>(DEFAULT_AUTH_STATE)

function ClerkAuthBridge({ children }: { readonly children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth()
  const { user } = useUser()
  const clerk = useClerk()
  const [backend, setBackend] = useState<BackendConnectionConfig | null>(() => getBackendConfig())
  const [backendSyncing, setBackendSyncing] = useState(false)

  useEffect(() => subscribeBackendConfig(() => setBackend(getBackendConfig())), [])

  const refreshBackend = useCallback(async (): Promise<BackendConnectionConfig | null> => {
    const token = await getToken()
    if (!token) return null
    setBackendSyncing(true)
    try {
      const cfg = await syncUserBackendFromControlPlane(token)
      if (cfg) setBackend(cfg)
      return cfg
    } catch {
      return null
    } finally {
      setBackendSyncing(false)
    }
  }, [getToken])

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return
    let cancelled = false
    setBackendSyncing(true)
    void getToken()
      .then((token) => (token ? syncUserBackendFromControlPlane(token) : undefined))
      .then((cfg) => {
        if (cancelled || cfg === undefined) return
        if (cfg) {
          setBackend(cfg)
        } else {
          // Control plane confirmed this user has no connected backend (e.g. fresh DB reset):
          // clear any stale localStorage backend so onboarding starts cleanly.
          setBackendConfig(null)
          setBackend(null)
        }
      })
      .catch(() => {
        // Fail open — user may still be in onboarding before deploying their backend.
      })
      .finally(() => {
        if (!cancelled) setBackendSyncing(false)
      })
    return () => {
      cancelled = true
    }
  }, [isLoaded, isSignedIn, userId, getToken])

  const userName =
    user?.firstName || user?.username || user?.fullName || user?.primaryEmailAddress?.emailAddress?.split("@")[0] || null
  const userEmail = user?.primaryEmailAddress?.emailAddress ?? null

  return (
    <KikoAuthContext.Provider
      value={{
        enabled: true,
        isLoaded: Boolean(isLoaded),
        isSignedIn: Boolean(isSignedIn),
        userId: userId ?? null,
        userName,
        userEmail,
        backend,
        backendSyncing,
        getToken: async () => (await getToken()) ?? null,
        openSignIn: (opts) => {
          clerk.openSignIn(
            opts?.email ? { initialValues: { emailAddress: opts.email } } : undefined,
          )
        },
        refreshBackend,
        signOut: async () => {
          await clerk.signOut()
        },
      }}
    >
      {children}
    </KikoAuthContext.Provider>
  )
}

/**
 * Headless Clerk provider matching T3 Code's fail-open pattern:
 * - On `app.kiko.works` (or when `VITE_CLERK_PUBLISHABLE_KEY` is set), wraps with `<ClerkProvider>`
 *   and syncs the user's BYOB Cloudflare backend config from `/api/control/backend`.
 * - On local/single-tenant deploys without Clerk, renders children directly with zero overhead.
 */
export function KikoAuthProvider({ children }: { readonly children: ReactNode }) {
  const publishableKey = resolveClerkPublishableKey()
  if (!publishableKey) {
    return <KikoAuthContext.Provider value={DEFAULT_AUTH_STATE}>{children}</KikoAuthContext.Provider>
  }
  return (
    <ClerkProvider publishableKey={publishableKey}>
      <ClerkAuthBridge>{children}</ClerkAuthBridge>
    </ClerkProvider>
  )
}

export function useKikoAuth(): KikoAuthState {
  return useContext(KikoAuthContext)
}
