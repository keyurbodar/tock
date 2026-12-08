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
import { Transcript, type MarkdownRenderProps, type OpenFileTarget, type SurfaceRenderProps } from "~/chat/transcript"
import { LightboxHost } from "~/chat/transcript/Lightbox"
import { ToastViewport, TooltipProvider } from "~/components/ui"
import { AppShell } from "~/shell"
import { openThread, sendMessage } from "~/state/app-store"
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

  const renderMarkdownPreview = useCallback(
    (markdown: string) => <ChatMarkdown text={markdown} />,
    [],
  )

  return (
    <TooltipProvider>
      <AppShell
        onNavigateThread={handleNavigateThread}
        renderMarkdown={renderMarkdownPreview}
      >
        <Outlet />
      </AppShell>
      <LightboxHost />
      <ToastViewport />
    </TooltipProvider>
  )
}

function ThreadScreen({ sessionId }: { readonly sessionId: string }) {
  const navigate = useNavigate()
  const openFileTab = useWorkspaceStore((s) => s.openFileTab)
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

  const handleOpenFile = useCallback(
    (target: OpenFileTarget) => {
      const title =
        target.title ||
        target.path?.split("/").filter(Boolean).at(-1) ||
        target.id ||
        "File"
      openFileTab({
        ...(target.id ? { id: `file:${target.id}` } : {}),
        title,
        ...(target.path ? { filePath: target.path, subtitle: target.path } : {}),
        ...(target.url ? { fileUrl: target.url } : {}),
        ...(target.mime ? { mime: target.mime } : {}),
      })
    },
    [openFileTab],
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
        onOpenFile={(fileId, label) => {
          if (fileId.startsWith("/")) {
            handleOpenFile({ path: fileId, title: label })
          } else {
            handleOpenFile({
              id: fileId,
              title: label,
              url: `/api/files/${encodeURIComponent(fileId)}`,
            })
          }
        }}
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
              onOpenArtifact={handleOpenArtifact}
              onOpenFile={handleOpenFile}
            />
          </Suspense>
        )}
      />
    ),
    [handleOpenArtifact, handleOpenFile, handleOpenThread, sessionId],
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
          onOpenArtifact={handleOpenArtifact}
          onOpenFile={handleOpenFile}
        />
      </Suspense>
    ),
    [handleOpenArtifact, handleOpenFile],
  )

  return (
    <Transcript
      sessionId={sessionId}
      renderMarkdown={renderMarkdown}
      renderComposer={renderComposer}
      renderSurface={renderSurface}
      onOpenFile={handleOpenFile}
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
