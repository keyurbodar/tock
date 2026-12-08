import { useQueryClient } from "@tanstack/react-query"
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  useNavigate,
  useParams,
} from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { lazy, Suspense, useCallback, useEffect } from "react"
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
import { AppShell } from "~/shell"
import { openThread, sendMessage } from "~/state/app-store"
import { queryKeys } from "~/state/queries"
import type { WorkspaceFile } from "~/state/workspace-source"
import { useWorkspaceStore } from "~/state/workspace-store"
// Register lightweight `surface.updated` live store listener without pulling json-render/D3/Motion into initial boot.
import "~/visual/visual-store"

const LazyInlineVisualBlock = lazy(() =>
  import("~/visual/VisualRenderer").then((m) => ({ default: m.InlineVisualBlock })),
)

const LazyLiveVisualCard = lazy(() =>
  import("~/visual/VisualRenderer").then((m) => ({ default: m.LiveVisualCard })),
)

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
  const openArtifactTab = useWorkspaceStore((s) => s.openArtifactTab)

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

  const handleOpenArtifact = useCallback(
    (artifactId: string, title?: string) => {
      openArtifactTab(artifactId, title)
    },
    [openArtifactTab],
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
              onOpenArtifact={handleOpenArtifact}
            />
          </Suspense>
        )}
      />
    ),
    [handleOpenArtifact, handleOpenFileTarget, handleOpenMarkdownFile, handleOpenThread, sessionId],
  )

  const renderComposer = useCallback(
    (id: string) => <Composer sessionId={id} />,
    [],
  )

  const renderSurface = useCallback(
    (props: SurfaceRenderProps) => (
      <Suspense
        fallback={
          <div className="my-2 h-24 animate-skeleton rounded-card border border-hairline bg-surface-1" />
        }
      >
        <LazyLiveVisualCard
          surface={props.surface}
          onSend={(msg) => void sendMessage(props.sessionId, msg)}
          onOpenFile={handleOpenFileTarget}
          onOpenArtifact={handleOpenArtifact}
        />
      </Suspense>
    ),
    [handleOpenArtifact, handleOpenFileTarget],
  )

  return (
    <Transcript
      sessionId={sessionId}
      renderMarkdown={renderMarkdown}
      renderComposer={renderComposer}
      renderSurface={renderSurface}
      onOpenFile={handleOpenFileTarget}
      onOpenArtifact={handleOpenArtifact}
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

const fallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$",
  component: MainThreadRoute,
})

const routeTree = rootRoute.addChildren([indexRoute, threadRoute, fallbackRoute])

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
