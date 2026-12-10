import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useParams,
  type ErrorComponentProps,
} from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@kiko/protocol"
import { RefreshCw, RotateCcw } from "lucide-react"
import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react"
import { useKikoAuth } from "~/lib/clerk"
import { cn } from "~/lib/utils"
import { isOnboardingDone, OnboardingOverlay } from "~/shell/OnboardingOverlay"
import { AnchoredToastProvider, ToastProvider, TooltipProvider } from "~/components/ui"
import { ErrorBoundary } from "~/components/ui/error-boundary"
import { isChunkLoadError, lazyWithRetry } from "~/lib/lazyWithRetry"

const LazyAppShell = lazyWithRetry(() =>
  import("~/shell").then((m) => ({ default: m.AppShell })),
)
const LazyLightboxHost = lazyWithRetry(() =>
  import("~/chat/transcript/Lightbox").then((m) => ({ default: m.LightboxHost })),
)
const LazyThreadScreen = lazyWithRetry(() =>
  import("~/chat/ThreadScreen").then((m) => ({ default: m.ThreadScreen })),
)

const LazyExplorePage = lazyWithRetry(() =>
  import("~/pages/explore").then((m) => ({ default: m.ExplorePage })),
)
const LazyExploreCategoryPage = lazyWithRetry(() =>
  import("~/pages/explore").then((m) => ({ default: m.ExploreCategoryPage })),
)
const LazyYourPluginsPage = lazyWithRetry(() =>
  import("~/pages/explore").then((m) => ({ default: m.YourPluginsPage })),
)
const LazyConnectorDetailPage = lazyWithRetry(() =>
  import("~/pages/explore").then((m) => ({ default: m.ConnectorDetailPage })),
)
const LazyPluginDetailPage = lazyWithRetry(() =>
  import("~/pages/explore").then((m) => ({ default: m.PluginDetailPage })),
)
const LazySkillDetailPage = lazyWithRetry(() =>
  import("~/pages/explore").then((m) => ({ default: m.SkillDetailPage })),
)
const LazyScheduledTasksPage = lazyWithRetry(() =>
  import("~/pages/scheduled").then((m) => ({ default: m.ScheduledTasksPage })),
)
const LazyRoutineDetailPage = lazyWithRetry(() =>
  import("~/pages/scheduled/RoutineDetailPage").then((m) => ({ default: m.RoutineDetailPage })),
)

function PageSuspense({ children }: { readonly children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <ErrorBoundary variant="page" resetKey={pathname} label="page">
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center text-footnote text-secondary">
            Loading…
          </div>
        }
      >
        {children}
      </Suspense>
    </ErrorBoundary>
  )
}

function YukiBootSplash({ busy = false }: { readonly busy?: boolean }) {
  return (
    <div
      className="flex h-dvh w-full items-center justify-center bg-page"
      aria-busy={busy || undefined}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="19 15 86 92"
        fill="none"
        aria-hidden="true"
        className="h-14 w-14 select-none opacity-85"
      >
        <ellipse cx="62" cy="75" rx="34" ry="26" fill="#2A2A2D" />
        <path d="M51 54 C42 36 46 21 56 18 C62 28 60 44 57 54 Z" fill="#2A2A2D" />
        <path d="M71 54 C80 37 78 22 69 20 C64 30 65 44 67 54 Z" fill="#2A2A2D" />
        <ellipse cx="53" cy="72" rx="3.4" ry="4.4" fill="#141414" />
        <ellipse cx="69" cy="74" rx="3.1" ry="4" fill="#141414" />
      </svg>
    </div>
  )
}

function AppRootLayout() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { enabled: authEnabled, isLoaded, isSignedIn, backend, backendSyncing, userId } = useKikoAuth()
  const [onboardingDone, setOnboardingDone] = useState(() => isOnboardingDone())
  const [revealPhase, setRevealPhase] = useState<"idle" | "revealing" | "settled">("idle")

  // Reset onboarding-done state whenever the signed-in account changes.
  useEffect(() => {
    setOnboardingDone(isOnboardingDone())
    setRevealPhase("idle")
  }, [userId])

  const handleNavigateThread = useCallback(
    (id: string) => {
      if (id === MAIN_THREAD_ID) {
        void navigate({ to: "/" })
      } else {
        void navigate({ to: "/c/$id", params: { id } })
      }
    },
    [navigate],
  )

  const handleOnboardingComplete = useCallback(() => {
    setOnboardingDone(true)
    setRevealPhase("revealing")
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        setRevealPhase("settled")
      })
    })
    window.setTimeout(() => {
      setRevealPhase("idle")
    }, 620)
  }, [])

  const [authTimedOut, setAuthTimedOut] = useState(false)

  useEffect(() => {
    if (!authEnabled || isLoaded) return
    const t = window.setTimeout(() => setAuthTimedOut(true), 3500)
    return () => window.clearTimeout(t)
  }, [authEnabled, isLoaded])

  const isCallbackRoute = pathname === "/connect/callback"
  // While the control-plane sync verifies backend ownership, never mount AppShell.
  const verifyingBackend = authEnabled && isLoaded && isSignedIn && backendSyncing
  const needsOnboarding =
    authEnabled &&
    (isCallbackRoute || !isSignedIn || !backend || backendSyncing || !onboardingDone)

  // Only show a brief splash for returning users who already have a backend & finished onboarding.
  // Brand-new users (no backend or !onboardingDone) see OnboardingOverlay IMMEDIATELY at t=0
  // without blocking on Clerk CDN hydration.
  if (authEnabled && !isLoaded && !authTimedOut && Boolean(backend) && onboardingDone && !isCallbackRoute) {
    return <YukiBootSplash />
  }

  if (verifyingBackend && !isCallbackRoute) {
    return <YukiBootSplash busy />
  }

  return (
    <TooltipProvider>
      <ToastProvider position="top-right">
        <AnchoredToastProvider>
          {!needsOnboarding && (
            <div
              className={cn(
                "h-dvh w-full transition-[filter,transform,opacity] duration-[560ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                revealPhase === "revealing"
                  ? "scale-[1.015] opacity-85 blur-[12px]"
                  : "scale-100 opacity-100 blur-0",
              )}
            >
              <Suspense fallback={<YukiBootSplash />}>
                <LazyAppShell onNavigateThread={handleNavigateThread}>
                  <Outlet />
                </LazyAppShell>
              </Suspense>
              {/* Isolated boundary: a Lightbox chunk failure must never take down AppShell. */}
              <ErrorBoundary variant="silent" label="lightbox">
                <Suspense fallback={null}>
                  <LazyLightboxHost />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}

          {(needsOnboarding || revealPhase !== "idle") && (
            <OnboardingOverlay
              key={userId ?? "signed-out"}
              exiting={!needsOnboarding}
              onComplete={handleOnboardingComplete}
              onNavigateExplore={() => void navigate({ to: "/explore" })}
              onClearCallbackUrl={() => {
                if (window.location.pathname === "/connect/callback") {
                  void navigate({ to: "/", replace: true })
                }
              }}
            />
          )}
        </AnchoredToastProvider>
      </ToastProvider>
    </TooltipProvider>
  )
}

function MainThreadRoute() {
  return (
    <PageSuspense>
      <LazyThreadScreen sessionId={MAIN_THREAD_ID} />
    </PageSuspense>
  )
}

function ChannelThreadRoute() {
  const { id } = useParams({ from: "/c/$id" })
  return (
    <PageSuspense>
      <LazyThreadScreen sessionId={id} />
    </PageSuspense>
  )
}

function ConnectCallbackRoute() {
  const navigate = useNavigate()
  const { enabled: authEnabled } = useKikoAuth()

  useEffect(() => {
    // Without auth there is no onboarding flow to handle the callback; go home cleanly.
    if (!authEnabled) {
      void navigate({ to: "/", replace: true })
    }
  }, [authEnabled, navigate])

  // With auth, handled seamlessly inside OnboardingOverlay in AppRootLayout.
  return null
}

const rootRoute = createRootRoute({
  component: AppRootLayout,
})

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: MainThreadRoute,
})

interface ChatSearch {
  readonly agent?: string
}

function validateChatSearch(search: Record<string, unknown>): ChatSearch {
  const agent = typeof search.agent === "string" && search.agent ? search.agent : undefined
  return agent ? { agent } : {}
}

const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/c/$id",
  validateSearch: validateChatSearch,
  component: ChannelThreadRoute,
})

const exploreRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore",
  component: () => (
    <PageSuspense>
      <LazyExplorePage />
    </PageSuspense>
  ),
})

const exploreCategoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/category/$slug",
  component: () => (
    <PageSuspense>
      <LazyExploreCategoryPage />
    </PageSuspense>
  ),
})

const explorePluginsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/plugins",
  component: () => (
    <PageSuspense>
      <LazyYourPluginsPage />
    </PageSuspense>
  ),
})

const exploreConnectorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/connectors/$id",
  component: () => (
    <PageSuspense>
      <LazyConnectorDetailPage />
    </PageSuspense>
  ),
})

// Canonical param is $id; PluginDetailPage reads `params.id ?? params.slug`.
const explorePluginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/plugins/$id",
  component: () => (
    <PageSuspense>
      <LazyPluginDetailPage />
    </PageSuspense>
  ),
})

// Canonical param is $id; SkillDetailPage reads `params.id ?? params.name`.
const exploreSkillRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/skills/$id",
  component: () => (
    <PageSuspense>
      <LazySkillDetailPage />
    </PageSuspense>
  ),
})

const connectCallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/connect/callback",
  component: ConnectCallbackRoute,
})

interface RoutinesSearch {
  readonly tab?: "yours" | "templates"
  readonly new?: "1"
}

function validateRoutinesSearch(search: Record<string, unknown>): RoutinesSearch {
  const tab = search.tab === "yours" || search.tab === "templates" ? search.tab : undefined
  const isNew = search.new === "1" || search.new === 1 ? "1" : undefined
  return {
    ...(tab ? { tab } : {}),
    ...(isNew ? { new: isNew } : {}),
  }
}

const routinesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/routines",
  validateSearch: validateRoutinesSearch,
  component: () => (
    <PageSuspense>
      <LazyScheduledTasksPage />
    </PageSuspense>
  ),
})

const routineDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/routines/$id",
  component: () => (
    <PageSuspense>
      <LazyRoutineDetailPage />
    </PageSuspense>
  ),
})

// Routine detail with a selected run; RoutineDetailPage seeds its selected
// run from params.runId (deep link).
const routineRunRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/routines/$id/runs/$runId",
  component: () => (
    <PageSuspense>
      <LazyRoutineDetailPage />
    </PageSuspense>
  ),
})

const fallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$",
  component: MainThreadRoute,
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  chatRoute,
  exploreRoute,
  exploreCategoryRoute,
  explorePluginsRoute,
  exploreConnectorRoute,
  explorePluginRoute,
  exploreSkillRoute,
  connectCallbackRoute,
  routinesRoute,
  routineDetailRoute,
  routineRunRoute,
  fallbackRoute,
])

function DefaultErrorComponent({ error, reset }: ErrorComponentProps) {
  const chunkError = isChunkLoadError(error)
  const title = chunkError ? "App updated in the background" : "Something went wrong"
  const detail = chunkError
    ? "A newer version of Kiko was deployed. Reload to load the latest bundle."
    : error instanceof Error && error.message
      ? error.message
      : "An unexpected error occurred."
  return (
    <div className="flex min-h-full flex-1 items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl bg-fill-ghost-hover p-6 text-center">
        <h2 className="m-0 font-title text-heading font-normal text-primary">{title}</h2>
        <p className="mt-2 mb-5 break-words text-footnote text-secondary">{detail}</p>
        <div className="flex items-center justify-center gap-2">
          {chunkError ? (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-fill-primary-cta px-3.5 text-footnote text-on-primary-cta transition-opacity duration-fast hover:opacity-90"
            >
              <RefreshCw className="size-3.5" />
              <span>Reload</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={reset}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-fill-primary-cta px-3.5 text-footnote text-on-primary-cta transition-opacity duration-fast hover:opacity-90"
              >
                <RotateCcw className="size-3.5" />
                <span>Try again</span>
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-fill-ghost-selected px-3.5 text-footnote text-primary transition-colors duration-fast hover:bg-fill-control"
              >
                <RefreshCw className="size-3.5" />
                <span>Reload</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function DefaultNotFoundComponent() {
  return (
    <div className="flex min-h-full flex-1 items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl bg-fill-ghost-hover p-6 text-center">
        <h2 className="m-0 font-title text-heading font-normal text-primary">Page not found</h2>
        <p className="mt-2 mb-5 break-words text-footnote text-secondary">
          The requested page does not exist or may have moved.
        </p>
        <Link
          to="/"
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-fill-primary-cta px-3.5 text-footnote text-on-primary-cta transition-opacity duration-fast hover:opacity-90"
        >
          <span>Back to chat</span>
        </Link>
      </div>
    </div>
  )
}

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultErrorComponent: DefaultErrorComponent,
  defaultNotFoundComponent: DefaultNotFoundComponent,
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
