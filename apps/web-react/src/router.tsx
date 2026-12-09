import { useQueryClient } from "@tanstack/react-query"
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
import { MAIN_THREAD_ID } from "@tock/protocol"
import { RefreshCw, RotateCcw } from "lucide-react"
import { Suspense, useCallback, useEffect, type ReactNode } from "react"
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

  const handleNavigateThread = useCallback(
    (id: string) => {
      if (id === MAIN_THREAD_ID) {
        void navigate({ to: "/" })
      } else {
        void navigate({ to: "/t/$id", params: { id } })
      }
    },
    [navigate],
  )

  return (
    <TooltipProvider>
      <ToastProvider position="top-right">
        <AnchoredToastProvider>
          <AppShell onNavigateThread={handleNavigateThread}>
            <Outlet />
          </AppShell>
          <LightboxHost />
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
        void navigate({ to: "/t/$id", params: { id: threadId } })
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
  const { id } = useParams({ from: "/t/$id" })
  return <ThreadScreen sessionId={id} />
}

const rootRoute = createRootRoute({
  component: AppRootLayout,
})

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: MainThreadRoute,
})

const threadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/t/$id",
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
  path: "/explore/connector/$id",
  component: () => (
    <PageSuspense>
      <LazyConnectorDetailPage />
    </PageSuspense>
  ),
})

const explorePluginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/plugin/$slug",
  component: () => (
    <PageSuspense>
      <LazyPluginDetailPage />
    </PageSuspense>
  ),
})

const exploreSkillRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/explore/skill/$name",
  component: () => (
    <PageSuspense>
      <LazySkillDetailPage />
    </PageSuspense>
  ),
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

const scheduledRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/scheduled",
  validateSearch: validateRoutinesSearch,
  component: () => (
    <PageSuspense>
      <LazyScheduledTasksPage />
    </PageSuspense>
  ),
})

const scheduledDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/scheduled/$id",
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
  threadRoute,
  exploreRoute,
  exploreCategoryRoute,
  explorePluginsRoute,
  exploreConnectorRoute,
  explorePluginRoute,
  exploreSkillRoute,
  routinesRoute,
  routineDetailRoute,
  scheduledRoute,
  scheduledDetailRoute,
  fallbackRoute,
])

function DefaultErrorComponent({ error, reset }: ErrorComponentProps) {
  const chunkError = isChunkLoadError(error)
  const title = chunkError ? "App updated in the background" : "Something went wrong"
  const detail = chunkError
    ? "A newer version of Tock was deployed. Reload to load the latest bundle."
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
