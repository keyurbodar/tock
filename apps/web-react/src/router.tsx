import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  useNavigate,
  useParams,
} from "@tanstack/react-router"
import { parseMarkdownFileLink } from "@tock/client/shared/markdownLinks"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { lazy, Suspense, useCallback, useEffect } from "react"
import { Composer } from "~/chat/composer"
import { openLightbox } from "~/chat/lightbox-state"
import { ChatMarkdown } from "~/chat/markdown"
import { Transcript, type MarkdownRenderProps, type OpenFileTarget, type SurfaceRenderProps } from "~/chat/transcript"
import { LightboxHost } from "~/chat/transcript/Lightbox"
import { ToastViewport, TooltipProvider } from "~/components/ui"
import { AppShell } from "~/shell"
import { openThread, sendMessage } from "~/state/app-store"
import { queryKeys } from "~/state/queries"
import type { WorkspaceFile } from "~/state/workspace-source"
import { useWorkspaceStore, type WorkspaceUIState } from "~/state/workspace-store"
// Register lightweight `surface.updated` live store listener without pulling json-render/D3/Motion into initial boot.
import "~/visual/visual-store"

const LazyInlineVisualBlock = lazy(() =>
  import("~/visual/VisualRenderer").then((m) => ({ default: m.InlineVisualBlock })),
)

const LazyLiveVisualCard = lazy(() =>
  import("~/visual/VisualRenderer").then((m) => ({ default: m.LiveVisualCard })),
)

const STORED_FILE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isStoredFileId(id: string, storedFiles: readonly WorkspaceFile[] | undefined): boolean {
  if (!id || id.includes("/") || id.includes("\\")) return false
  if (storedFiles?.some((file) => file.id === id)) return true
  if (STORED_FILE_UUID_RE.test(id)) return true
  if (parseMarkdownFileLink(id) !== null) return false
  return !id.includes(".")
}

function openFileTargetInWorkspace(
  openFileTab: WorkspaceUIState["openFileTab"],
  queryClient: QueryClient,
  target: OpenFileTarget,
): void {
  const storedFiles = queryClient.getQueryData<readonly WorkspaceFile[]>(queryKeys.files)
  const resolvedPath =
    target.path ??
    (target.id && !target.url && !isStoredFileId(target.id, storedFiles) ? target.id : undefined)
  const resolvedUrl = resolvedPath
    ? undefined
    : target.url ??
      (target.id && isStoredFileId(target.id, storedFiles)
        ? `/api/files/${encodeURIComponent(target.id)}`
        : undefined)
  const title =
    target.title ||
    resolvedPath?.split("/").filter(Boolean).at(-1) ||
    target.id ||
    "File"
  openFileTab({
    ...(resolvedPath
      ? { id: `file:${resolvedPath}` }
      : target.id
        ? { id: `file:${target.id}` }
        : {}),
    title,
    ...(resolvedPath ? { filePath: resolvedPath, subtitle: resolvedPath } : {}),
    ...(resolvedUrl ? { fileUrl: resolvedUrl } : {}),
    ...(target.mime ? { mime: target.mime } : {}),
  })
}

function openMarkdownFileInWorkspace(
  openFileTab: WorkspaceUIState["openFileTab"],
  queryClient: QueryClient,
  fileId: string,
  label: string,
): void {
  const storedFiles = queryClient.getQueryData<readonly WorkspaceFile[]>(queryKeys.files)
  if (isStoredFileId(fileId, storedFiles)) {
    openFileTargetInWorkspace(openFileTab, queryClient, {
      id: fileId,
      title: label,
      url: `/api/files/${encodeURIComponent(fileId)}`,
    })
  } else {
    openFileTargetInWorkspace(openFileTab, queryClient, {
      path: fileId,
      title: label,
    })
  }
}

function AppRootLayout() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const openFileTab = useWorkspaceStore((s) => s.openFileTab)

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

  const handleOpenPreviewFile = useCallback(
    (fileId: string, label: string) => {
      openMarkdownFileInWorkspace(openFileTab, queryClient, fileId, label)
    },
    [openFileTab, queryClient],
  )

  const handleOpenPreviewImage = useCallback((src: string, alt: string) => {
    openLightbox([{ id: src, name: alt || "Image", src }], 0)
  }, [])

  const renderMarkdownPreview = useCallback(
    (markdown: string) => (
      <ChatMarkdown
        text={markdown}
        onOpenFile={handleOpenPreviewFile}
        onOpenThread={handleNavigateThread}
        onOpenImage={handleOpenPreviewImage}
      />
    ),
    [handleNavigateThread, handleOpenPreviewFile, handleOpenPreviewImage],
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
  const queryClient = useQueryClient()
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
      openFileTargetInWorkspace(openFileTab, queryClient, target)
    },
    [openFileTab, queryClient],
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
          openMarkdownFileInWorkspace(openFileTab, queryClient, fileId, label)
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
    [handleOpenArtifact, handleOpenFile, handleOpenThread, openFileTab, queryClient, sessionId],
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
