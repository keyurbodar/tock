import { ListTodo, Sparkles } from "lucide-react"
import { lazy, Suspense } from "react"
import type { FileOpenTarget } from "~/components/files/FileBrowserPanel"
import type { StoredFileTarget } from "~/components/files/FilePreviewPanel"
import { relativeBasename } from "~/components/files/filePath"
import { useArtifactsQuery } from "~/state/queries"
import {
  useWorkspaceStore,
  type FileTabMode,
  type RightSidebarTab,
} from "~/state/workspace-store"

const LazyFilePreviewPanel = lazy(() =>
  import("~/components/files/FilePreviewPanel").then((m) => ({ default: m.FilePreviewPanel })),
)

export interface RightPanelSurfaceContentProps {
  readonly tab: RightSidebarTab | null
  readonly currentChannelId: string | null
}

function quickPeekTabFromTarget(target: FileOpenTarget): RightSidebarTab {
  if (target.source === "workspace") {
    return {
      id: `file:${target.path}`,
      kind: "file",
      title: relativeBasename(target.path) || target.path,
      filePath: target.path,
      tabMode: "kept",
    }
  }
  return {
    id: `stored-file:${target.fileId}`,
    kind: "file",
    title: target.name,
    fileId: target.fileId,
    fileUrl: `/api/files/${encodeURIComponent(target.fileId)}`,
    ...(target.mime !== undefined ? { mime: target.mime } : {}),
    ...(target.size !== undefined ? { size: target.size } : {}),
    tabMode: "kept",
  }
}

function ArtifactSurfacePane({ tab }: { readonly tab: RightSidebarTab }) {
  const { data: artifacts = [] } = useArtifactsQuery()
  const artifact = tab.artifactId
    ? artifacts.find((entry) => entry.id === tab.artifactId)
    : undefined

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <span className="grid size-10 place-items-center rounded-xl bg-fill-secondary text-secondary">
        <Sparkles className="size-5" />
      </span>
      <p className="m-0 text-body font-medium text-primary">{artifact?.title ?? tab.title}</p>
      {artifact?.slug ? (
        <p className="m-0 font-mono text-caption text-secondary">{artifact.slug}</p>
      ) : tab.artifactId ? (
        <p className="m-0 font-mono text-caption text-secondary">{tab.artifactId}</p>
      ) : null}
    </div>
  )
}

function TaskSurfacePane({ tab }: { readonly tab: RightSidebarTab }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <span className="grid size-10 place-items-center rounded-xl bg-fill-secondary text-secondary">
        <ListTodo className="size-5" />
      </span>
      <p className="m-0 text-body font-medium text-primary">{tab.title}</p>
      {tab.taskId ? (
        <p className="m-0 font-mono text-caption text-secondary">{tab.taskId}</p>
      ) : null}
    </div>
  )
}

export function RightPanelSurfaceContent({
  tab,
  currentChannelId,
}: RightPanelSurfaceContentProps) {
  const openFile = useWorkspaceStore((s) => s.openFile)
  const openQuickPeek = useWorkspaceStore((s) => s.openQuickPeek)
  const keepFile = useWorkspaceStore((s) => s.keepFile)
  const consumeInitialEditMode = useWorkspaceStore((s) => s.consumeInitialEditMode)
  const navigateFolder = useWorkspaceStore((s) => s.navigateFolder)
  const setFilePending = useWorkspaceStore((s) => s.setFilePending)
  const reconcileMovedPaths = useWorkspaceStore((s) => s.reconcileMovedPaths)
  const reconcileDeletedPath = useWorkspaceStore((s) => s.reconcileDeletedPath)

  if (tab === null) return null

  switch (tab.kind) {
    case "files":
    case "file": {
      const filePath = tab.kind === "file" ? (tab.filePath ?? null) : null
      const storedFile: StoredFileTarget | null =
        tab.kind === "file" && !filePath && tab.fileId
          ? {
              fileId: tab.fileId,
              name: tab.title,
              ...(tab.mime !== undefined ? { mime: tab.mime } : {}),
              ...(tab.size !== undefined ? { size: tab.size } : {}),
              ...(tab.fileUrl !== undefined ? { url: tab.fileUrl } : {}),
            }
          : null

      const handleOpenFile = (target: FileOpenTarget, tabMode?: FileTabMode) => {
        openFile(target, tabMode ?? "kept")
      }

      const handleQuickPeek = (
        target: FileOpenTarget,
        siblings?: readonly FileOpenTarget[],
      ) => {
        if (siblings && siblings.length > 0) {
          const items = siblings.map(quickPeekTabFromTarget)
          const targetTab = quickPeekTabFromTarget(target)
          const index = items.findIndex((item) => item.id === targetTab.id)
          if (index >= 0) {
            openQuickPeek(items, index)
            return
          }
        }
        openQuickPeek([quickPeekTabFromTarget(target)], 0)
      }

      const handleOpenFilePreview = (wsPath: string) => {
        openFile({ source: "workspace", path: wsPath }, "kept")
      }

      return (
        <Suspense
          fallback={
            <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-caption text-secondary">
              Loading…
            </div>
          }
        >
          <LazyFilePreviewPanel
            key={storedFile ? `stored-file:${storedFile.fileId}` : "workspace-files"}
            currentChannelId={currentChannelId}
            filePath={filePath}
            storedFile={storedFile}
            folderTrail={tab.folderTrail}
            initialEditMode={tab.initialEditMode}
            onConsumeInitialEditMode={() => consumeInitialEditMode(tab.id)}
            onOpenFile={handleOpenFile}
            onQuickPeek={handleQuickPeek}
            onOpenFilePreview={handleOpenFilePreview}
            onNavigateFolder={(relativePath, trail) => {
              navigateFolder(tab.id, relativePath, trail, true)
            }}
            onKeepFile={() => {
              if (tab.kind === "file") keepFile(tab.id)
            }}
            onPendingChange={(path, pending) => {
              setFilePending(path, pending)
            }}
            onPathsMoved={reconcileMovedPaths}
            onPathDeleted={reconcileDeletedPath}
          />
        </Suspense>
      )
    }

    case "artifact":
      return <ArtifactSurfacePane tab={tab} />

    case "tasks":
    case "task":
      return <TaskSurfacePane tab={tab} />
  }
}
