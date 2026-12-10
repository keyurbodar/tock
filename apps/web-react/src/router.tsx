import { useQueryClient } from "@tanstack/react-query"
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  useLocation,
  useNavigate,
  useParams,
  type ErrorComponentProps,
} from "@tanstack/react-router"
import { KIKO_ROUTES, MAIN_THREAD_ID } from "@kiko/protocol"
import { RefreshCw, RotateCcw } from "lucide-react"
import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react"
import { useKikoAuth } from "~/lib/clerk"
import { cn } from "~/lib/utils"
import { isOnboardingDone, OnboardingOverlay } from "~/shell/OnboardingOverlay"
import { Composer } from "~/chat/composer"
import { ChatMarkdown } from "~/chat/markdown"
import {
  Transcript,
  type MarkdownRenderProps,
  type OpenFileTarget,
  type SurfaceRenderProps,
} from "~/chat/transcript"
import { LightboxHost } from "~/chat/transcript/Lightbox"
import { AnchoredToastProvider, ToastProvider, TooltipProvider } from "~/components/ui"
import { ErrorBoundary } from "~/components/ui/error-boundary"
import { isChunkLoadError, lazyWithRetry } from "~/lib/lazyWithRetry"
import { AppShell } from "~/shell"
import { openThread, sendMessage } from "~/state/app-store"
import { queryKeys } from "~/state/queries"
import type { WorkspaceFile } from "~/state/workspace-source"
import { useWorkspaceStore } from "~/state/workspace-store"
// Register lightweight `surface.updated` live store listener without pulling json-render/D3/Motion into initial boot.
import "~/visual/visual-store"

const LazyInlineVisualBlock = lazyWithRetry(() =>
  import("~/visual/VisualRenderer").then((m) => ({ default: m.InlineVisualBlock })),
)

const LazyLiveVisualCard = lazyWithRetry(() =>
  import("~/visual/VisualRenderer").then((m) => ({ default: m.LiveVisualCard })),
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

function AppRootLayout() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { enabled: authEnabled, isLoaded, isSignedIn, backend } = useKikoAuth()
  const [onboardingDone, setOnboardingDone] = useState(() => isOnboardingDone())
  const [revealPhase, setRevealPhase] = useState<"idle" | "revealing" | "settled">("idle")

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

  const isCallbackRoute = pathname === "/connect/callback"
  const needsOnboarding =
    authEnabled &&
    (isCallbackRoute || !isSignedIn || !backend || !onboardingDone)

  // While Clerk is hydrating on app.kiko.works, show a quiet canvas — never flash the real chat/sidebar.
  if (authEnabled && !isLoaded) {
    return (
      <div className="flex h-dvh w-full items-center justify-center bg-page">
        <img src="/brand/yuki-avatar.svg" alt="Yuki" className="h-14 w-14 select-none opacity-85" />
      </div>
    )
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
              <AppShell onNavigateThread={handleNavigateThread}>
                <Outlet />
              </AppShell>
              <LightboxHost />
            </div>
          )}

          {(needsOnboarding || revealPhase !== "idle") && (
            <OnboardingOverlay
              exiting={!needsOnboarding}
              onComplete={handleOnboardingComplete}
              onNavigateExplore={() => void navigate({ to: "/explore" })}
              onClearCallbackUrl={() => {
                if (window.location.pathname === "/connect/callback") {
                  window.history.replaceState(null, "", "/")
                }
              }}
            />
          )}
        </AnchoredToastProvider>
      </ToastProvider>
    </TooltipProvider>
  )
}

function ThreadScreen({ sessionId }: { readonly sessionId: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const openFile = useWorkspaceStore((s) => s.openFile)
  const openStoredFile = useWorkspaceStore((s) => s.openStoredFile)

  useEffect(() => {
    openThread(sessionId)
  }, [sessionId])

  const handleOpenThread = useCallback(
    (threadId: string) => {
      if (threadId === MAIN_THREAD_ID) {
        void navigate({ to: "/" })
      } else {
        void navigate({ to: "/c/$id", params: { id: threadId } })
      }
    },
    [navigate],
  )

  const handleOpenFileTarget = useCallback(
    (target: OpenFileTarget) => {
      const files = queryClient.getQueryData<readonly WorkspaceFile[]>(queryKeys.files) ?? []
      if (target.id) {
        const stored = files.find((f) => f.id === target.id)
        if (stored || !target.path) {
          openStoredFile(
            {
              fileId: target.id,
              name: target.title ?? stored?.name ?? target.id,
              mime: target.mime ?? stored?.mime,
              size: stored?.size,
            },
            "kept",
          )
          return
        }
      }
      if (target.path) {
        const raw = target.path.trim()
        const looksLikePath = raw.includes("/") || raw.includes(".")
        if (!looksLikePath) {
          const stored = files.find((f) => f.id === raw)
          if (stored) {
            openStoredFile(
              {
                fileId: stored.id,
                name: target.title ?? stored.name,
                mime: target.mime ?? stored.mime,
                size: stored.size,
              },
              "kept",
            )
            return
          }
        }
        openFile({ source: "workspace", path: raw }, "kept")
      }
    },
    [openFile, openStoredFile, queryClient],
  )

  const handleOpenMarkdownFile = useCallback(
    (fileIdOrPath: string, label: string) => {
      const trimmed = fileIdOrPath.trim()
      if (!trimmed) return
      const files = queryClient.getQueryData<readonly WorkspaceFile[]>(queryKeys.files) ?? []
      const stored = files.find((f) => f.id === trimmed)
      if (stored) {
        openStoredFile(
          {
            fileId: stored.id,
            name: label || stored.name,
            mime: stored.mime,
            size: stored.size,
          },
          "kept",
        )
        return
      }
      if (trimmed.startsWith("/api/files/")) {
        const extractedId = trimmed.slice("/api/files/".length).split(/[?#]/)[0] ?? ""
        if (extractedId) {
          openStoredFile({ fileId: extractedId, name: label || extractedId }, "kept")
          return
        }
      }
      if (trimmed.includes("/") || trimmed.includes(".")) {
        openFile({ source: "workspace", path: trimmed }, "kept")
        return
      }
      openStoredFile({ fileId: trimmed, name: label || trimmed }, "kept")
    },
    [openFile, openStoredFile, queryClient],
  )

  const renderMarkdown = useCallback(
    (props: MarkdownRenderProps) => (
      <ChatMarkdown
        text={props.content}
        isStreaming={props.isStreaming}
        side={props.side ?? "agent"}
        className={props.className}
        lineBreaks={props.lineBreaks}
        onSend={(msg) => void sendMessage(sessionId, msg)}
        onOpenFile={handleOpenMarkdownFile}
        onOpenThread={handleOpenThread}
        onOpenImage={props.onOpenImage}
        renderVisual={(code, streaming, idx, lang) => (
          <ErrorBoundary variant="inline" label="visual">
            <Suspense
              key={`visual:${idx}`}
              fallback={
                <div className="my-2 h-24 animate-skeleton rounded-card border border-hairline bg-surface-1" />
              }
            >
              <LazyInlineVisualBlock
                code={code}
                language={lang}
                isStreaming={streaming}
                onSend={(msg) => void sendMessage(sessionId, msg)}
                onOpenFile={handleOpenFileTarget}
              />
            </Suspense>
          </ErrorBoundary>
        )}
      />
    ),
    [handleOpenFileTarget, handleOpenMarkdownFile, handleOpenThread, sessionId],
  )

  const renderComposer = useCallback(
    (id: string) => <Composer sessionId={id} />,
    [],
  )

  const renderSurface = useCallback(
    (props: SurfaceRenderProps) => (
      <ErrorBoundary variant="inline" label="visual">
        <Suspense
          fallback={
            <div className="my-2 h-24 animate-skeleton rounded-card border border-hairline bg-surface-1" />
          }
        >
          <LazyLiveVisualCard
            surface={props.surface}
            onSend={(msg) => void sendMessage(props.sessionId, msg)}
            onOpenFile={handleOpenFileTarget}
          />
        </Suspense>
      </ErrorBoundary>
    ),
    [handleOpenFileTarget],
  )

  return (
    <Transcript
      sessionId={sessionId}
      renderMarkdown={renderMarkdown}
      renderComposer={renderComposer}
      renderSurface={renderSurface}
      onOpenFile={handleOpenFileTarget}
      onOpenThread={handleOpenThread}
    />
  )
}

function MainThreadRoute() {
  return <ThreadScreen sessionId={MAIN_THREAD_ID} />
}

function ChannelThreadRoute() {
  const { id } = useParams({ from: "/c/$id" })
  return <ThreadScreen sessionId={id} />
}

function ConnectCallbackRoute() {
  // Handled seamlessly inside OnboardingOverlay in AppRootLayout so AppShell never mounts pre-onboarding.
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

// Legacy: /t/$id → /c/$id
const legacyThreadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/t/$id",
  beforeLoad: ({ params }) => {
    throw redirect({ href: KIKO_ROUTES.chat(params.id) })
  },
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

// Legacy: /explore/connector/$id → /explore/connectors/$id
const legacyExploreConnectorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/connector/$id",
  beforeLoad: ({ params }) => {
    throw redirect({ href: KIKO_ROUTES.exploreConnector(params.id) })
  },
})

// Legacy: /explore/plugin/$slug → /explore/plugins/$id (value carried over)
const legacyExplorePluginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/plugin/$slug",
  beforeLoad: ({ params }) => {
    throw redirect({ href: KIKO_ROUTES.explorePlugin(params.slug) })
  },
})

// Legacy: /explore/skill/$name → /explore/skills/$id (value carried over)
const legacyExploreSkillRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/skill/$name",
  beforeLoad: ({ params }) => {
    throw redirect({ href: KIKO_ROUTES.exploreSkill(params.name) })
  },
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

// Legacy: /scheduled → /routines (search params preserved)
const legacyScheduledRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/scheduled",
  validateSearch: validateRoutinesSearch,
  beforeLoad: ({ search }) => {
    const qs = new URLSearchParams()
    if (search.tab) qs.set("tab", search.tab)
    if (search.new) qs.set("new", search.new)
    const suffix = qs.toString()
    throw redirect({
      href: suffix ? `${KIKO_ROUTES.routines()}?${suffix}` : KIKO_ROUTES.routines(),
    })
  },
})

// Legacy: /scheduled/$id → /routines/$id
const legacyScheduledDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/scheduled/$id",
  beforeLoad: ({ params }) => {
    throw redirect({ href: KIKO_ROUTES.routine(params.id) })
  },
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
  legacyThreadRoute,
  legacyScheduledRoute,
  legacyScheduledDetailRoute,
  legacyExploreConnectorRoute,
  legacyExplorePluginRoute,
  legacyExploreSkillRoute,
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
