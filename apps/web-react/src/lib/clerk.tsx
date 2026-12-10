import { ClerkProvider, useAuth, useClerk, useUser } from "@clerk/react"
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import {
  getBackendConfig,
  setBackendConfig,
  subscribeBackendConfig,
  type BackendConnectionConfig,
} from "./backend-config"
import {
  bumpBackendWriteEpoch,
  clearCloudflarePkceKeys,
  fetchControlPlaneHealth,
  getBackendWriteEpoch,
  getCurrentWebBuildId,
  syncUserBackendFromControlPlane,
} from "./cloudflare-onboarding"
import { clearHotSnapshot } from "./hot-snapshot"

const ONBOARDING_DONE_KEY = "kiko.onboarding.done.v1"

/** Synchronously clear per-user/global onboarding flags, PKCE keys, and the hot snapshot. */
function clearLocalAuthArtifacts(): void {
  clearCloudflarePkceKeys()
  try {
    const keys: string[] = []
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      if (key && (key === ONBOARDING_DONE_KEY || key.startsWith("kiko.onboarding.done"))) keys.push(key)
    }
    for (const key of keys) window.localStorage.removeItem(key)
  } catch {
    try {
      window.localStorage.removeItem(ONBOARDING_DONE_KEY)
    } catch {
      // ignore storage errors
    }
  }
  try {
    clearHotSnapshot()
  } catch {
    // ignore storage errors
  }
}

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
  readonly webUpdateAvailable: boolean
  readonly latestWebBuildId: string | null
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
  webUpdateAvailable: false,
  latestWebBuildId: null,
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
  const [latestWebBuildId, setLatestWebBuildId] = useState<string | null>(null)
  const epochRef = useRef(0)
  const userIdRef = useRef<string | null>(userId ?? null)
  userIdRef.current = userId ?? null
  const backendRef = useRef<BackendConnectionConfig | null>(backend)
  backendRef.current = backend

  const isMismatched = useCallback(
    (cfg: BackendConnectionConfig | null): boolean =>
      Boolean(userIdRef.current && cfg?.clerkUserId && cfg.clerkUserId !== userIdRef.current),
    [],
  )

  useEffect(
    () =>
      subscribeBackendConfig(() => {
        const cfg = getBackendConfig()
        if (isMismatched(cfg)) {
          // Previous user's backend must never be trusted after an account switch.
          setBackend(null)
          setBackendConfig(null)
          return
        }
        setBackend(cfg)
      }),
    [isMismatched],
  )

  /** Epoch+userId-guarded write: a stale sync discards instead of overwriting a newer deploy/switch. */
  const guardedWrite = useCallback(
    (cfg: BackendConnectionConfig | null, capturedEpoch: number, forUserId: string | null): boolean => {
      if (getBackendWriteEpoch() !== capturedEpoch) return false
      if (userIdRef.current !== forUserId) return false
      if (cfg && forUserId && cfg.clerkUserId && cfg.clerkUserId !== forUserId) return false
      bumpBackendWriteEpoch()
      setBackendConfig(cfg)
      setBackend(cfg)
      return true
    },
    [],
  )

  const refreshBackend = useCallback(async (): Promise<BackendConnectionConfig | null> => {
    const forUserId = userIdRef.current
    const capturedEpoch = getBackendWriteEpoch()
    const token = await getToken()
    if (!token || userIdRef.current !== forUserId) return getBackendConfig()
    setBackendSyncing(true)
    try {
      const cfg = await syncUserBackendFromControlPlane(token, { clerkUserId: forUserId })
      if (cfg) {
        return guardedWrite(cfg, capturedEpoch, forUserId) ? cfg : getBackendConfig()
      }
      return cfg
    } catch {
      return null
    } finally {
      if (userIdRef.current === forUserId) setBackendSyncing(false)
    }
  }, [getToken, guardedWrite])

  useEffect(() => {
    if (!isLoaded) return
    if (!isSignedIn) {
      epochRef.current += 1
      if (getBackendConfig()) {
        setBackendConfig(null)
        setBackend(null)
      }
      setBackendSyncing(false)
      return
    }
    epochRef.current += 1
    const myEpoch = epochRef.current
    const forUserId = userId ?? null
    // Synchronously drop a persisted backend owned by a different user.
    const stored = getBackendConfig()
    if (stored?.clerkUserId && forUserId && stored.clerkUserId !== forUserId) {
      bumpBackendWriteEpoch()
      setBackendConfig(null)
      setBackend(null)
    }
    const capturedWriteEpoch = getBackendWriteEpoch()
    let cancelled = false
    setBackendSyncing(true)
    void getToken()
      .then((token) => (token ? syncUserBackendFromControlPlane(token, { clerkUserId: forUserId }) : undefined))
      .then((cfg) => {
        if (cancelled || cfg === undefined || epochRef.current !== myEpoch || userIdRef.current !== forUserId) return
        if (cfg) {
          guardedWrite(cfg, capturedWriteEpoch, forUserId)
        } else {
          // Control plane confirmed this user has no connected backend (e.g. fresh DB reset):
          // clear any stale localStorage backend so onboarding starts cleanly.
          guardedWrite(null, capturedWriteEpoch, forUserId)
        }
      })
      .catch(() => {
        // Fail open — user may still be in onboarding before deploying their backend.
      })
      .finally(() => {
        if (!cancelled && epochRef.current === myEpoch) setBackendSyncing(false)
      })
    return () => {
      cancelled = true
      epochRef.current += 1
    }
  }, [isLoaded, isSignedIn, userId, getToken, guardedWrite])

  // Live release-check: poll lightweight /api/control/health shortly after load,
  // on focus/visibility, and every 60s so both web UI deploys and backend Worker
  // releases appear in the sidebar without a page refresh.
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return
    const currentWebBuildId = getCurrentWebBuildId()
    let disposed = false
    let lastCheckedAt = 0
    const check = async () => {
      if (disposed || document.visibilityState === "hidden") return
      const now = Date.now()
      if (now - lastCheckedAt < 20_000) return
      lastCheckedAt = now
      try {
        const health = await fetchControlPlaneHealth()
        if (disposed) return
        const remoteBuildId = health.webBuildId?.trim()
        if (remoteBuildId && currentWebBuildId !== "dev" && remoteBuildId !== currentWebBuildId) {
          setLatestWebBuildId(remoteBuildId)
        }
        const latest = health.latestServerVersion?.trim()
        const currentBackend = backendRef.current
        if (
          latest &&
          currentBackend &&
          (latest !== currentBackend.latestVersion ||
            (currentBackend.deployedVersion &&
              latest !== currentBackend.deployedVersion &&
              !currentBackend.updateAvailable))
        ) {
          await refreshBackend()
        }
      } catch {
        // Ignore transient offline/network errors during background release check.
      }
    }
    const initialTimer = window.setTimeout(() => {
      void check()
    }, 5_000)
    const timer = window.setInterval(() => {
      void check()
    }, 60_000)
    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") void check()
    }
    window.addEventListener("focus", onVisibilityOrFocus)
    document.addEventListener("visibilitychange", onVisibilityOrFocus)
    return () => {
      disposed = true
      window.clearTimeout(initialTimer)
      window.clearInterval(timer)
      window.removeEventListener("focus", onVisibilityOrFocus)
      document.removeEventListener("visibilitychange", onVisibilityOrFocus)
    }
  }, [isLoaded, isSignedIn, refreshBackend])

  const userName =
    user?.firstName || user?.username || user?.fullName || user?.primaryEmailAddress?.emailAddress?.split("@")[0] || null
  const userEmail = user?.primaryEmailAddress?.emailAddress ?? null

  // Never expose a previous user's backend, even for one render before effects clean up.
  const mismatchedBackend = Boolean(userId && backend?.clerkUserId && backend.clerkUserId !== userId)
  const signedOutBackend = Boolean(isLoaded && !isSignedIn)
  const effectiveBackend = mismatchedBackend || signedOutBackend ? null : backend

  const signOut = useCallback(async (): Promise<void> => {
    // Synchronous teardown BEFORE clerk.signOut(): no stale backend, onboarding
    // flags, PKCE keys, or hot snapshot may survive into the next session.
    epochRef.current += 1
    bumpBackendWriteEpoch()
    setBackendConfig(null)
    setBackend(null)
    setBackendSyncing(false)
    clearLocalAuthArtifacts()
    await clerk.signOut()
  }, [clerk])

  const currentWebBuildId = getCurrentWebBuildId()
  const webUpdateAvailable = Boolean(
    latestWebBuildId && currentWebBuildId !== "dev" && latestWebBuildId !== currentWebBuildId,
  )

  return (
    <KikoAuthContext.Provider
      value={{
        enabled: true,
        isLoaded: Boolean(isLoaded),
        isSignedIn: Boolean(isSignedIn),
        userId: userId ?? null,
        userName,
        userEmail,
        backend: effectiveBackend,
        backendSyncing,
        webUpdateAvailable,
        latestWebBuildId,
        getToken: async () => (await getToken()) ?? null,
        openSignIn: (opts) => {
          clerk.openSignIn(
            opts?.email ? { initialValues: { emailAddress: opts.email } } : undefined,
          )
        },
        refreshBackend,
        signOut,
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
