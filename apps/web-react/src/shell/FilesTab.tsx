import { Collapsible } from "@base-ui/react/collapsible"
import {
  ChevronRight,
  Eye,
  File,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Search,
  Sparkles,
  X,
} from "lucide-react"
import { useMemo, useState } from "react"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import { useActiveThreadId, useSessions } from "~/state/app-store"
import {
  useArtifactsQuery,
  useStoredFilesQuery,
  useWorkspaceFilesQuery,
} from "~/state/queries"
import type { ArtifactSummary, FileKind } from "~/state/workspace-source"
import { useWorkspaceStore, type RightSidebarTab } from "~/state/workspace-store"
import {
  buildWorkspaceTree,
  flattenWorkspaceTree,
  formatFileSize,
  type TreeFileRef,
  type WorkspaceTreeFolder,
} from "~/state/workspace-tree"

function FileKindIcon({ kind, className }: { readonly kind: FileKind; readonly className?: string }) {
  switch (kind) {
    case "image":
      return <ImageIcon className={cn("size-3.5 shrink-0 text-tint-blue", className)} />
    case "video":
      return <Film className={cn("size-3.5 shrink-0 text-tint-violet", className)} />
    case "pdf":
      return <FileText className={cn("size-3.5 shrink-0 text-tint-red", className)} />
    case "table":
      return <FileSpreadsheet className={cn("size-3.5 shrink-0 text-tint-green", className)} />
    case "code":
      return <FileCode2 className={cn("size-3.5 shrink-0 text-tint-orange", className)} />
    case "doc":
      return <FileText className={cn("size-3.5 shrink-0 text-secondary", className)} />
    default:
      return <File className={cn("size-3.5 shrink-0 text-muted", className)} />
  }
}

function fileRefToTab(file: TreeFileRef): RightSidebarTab {
  if (file.source === "workspace") {
    return {
      id: `file:${file.path}`,
      kind: "file",
      title: file.name,
      subtitle: file.folderBreadcrumb,
      filePath: file.path,
      fileKind: file.kind,
    }
  }
  return {
    id: `file:${file.id}`,
    kind: "file",
    title: file.name,
    subtitle: file.folderBreadcrumb,
    fileUrl: `/api/files/${encodeURIComponent(file.id)}`,
    mime: file.mime,
    fileKind: file.kind,
  }
}

function artifactToTab(artifact: ArtifactSummary): RightSidebarTab {
  return {
    id: `artifact:${artifact.id}`,
    kind: "artifact",
    title: artifact.title,
    subtitle: artifact.kind,
    artifactId: artifact.id,
  }
}

function FolderBranch({
  folder,
  depth,
  query,
  activeTabId,
  onOpenFile,
  onPeekFile,
}: {
  readonly folder: WorkspaceTreeFolder
  readonly depth: number
  readonly query: string
  readonly activeTabId: string
  readonly onOpenFile: (file: TreeFileRef) => void
  readonly onPeekFile: (file: TreeFileRef) => void
}) {
  const [open, setOpen] = useState(folder.defaultExpanded || depth === 0)
  const effectiveOpen = query.length > 0 ? true : open

  return (
    <Collapsible.Root open={effectiveOpen} onOpenChange={setOpen}>
      <Collapsible.Trigger
        className="group flex h-7 w-full items-center gap-1.5 rounded-lg px-2 text-start text-caption font-medium text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary"
        style={{ paddingInlineStart: `${8 + depth * 12}px` }}
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted transition-transform duration-fast",
            effectiveOpen && "rotate-90",
          )}
        />
        {effectiveOpen ? (
          <FolderOpen className="size-3.5 shrink-0 text-secondary" />
        ) : (
          <Folder className="size-3.5 shrink-0 text-muted" />
        )}
        <span className="min-w-0 flex-1 truncate">{folder.name}</span>
        {folder.zone === "current-channel" && (
          <span className="rounded-full bg-accent px-1.5 py-0.5 text-3xs font-medium text-accent">
            Current
          </span>
        )}
        <span className="text-3xs text-muted tabular-nums">{folder.fileCount}</span>
      </Collapsible.Trigger>

      <Collapsible.Panel className="flex flex-col gap-0.5">
        {folder.children.map((node) => {
          if (node.kind === "folder") {
            return (
              <FolderBranch
                key={node.id}
                folder={node}
                depth={depth + 1}
                query={query}
                activeTabId={activeTabId}
                onOpenFile={onOpenFile}
                onPeekFile={onPeekFile}
              />
            )
          }

          const file = node.file
          const tabId = file.source === "workspace" ? `file:${file.path}` : `file:${file.id}`
          const isActive = activeTabId === tabId

          return (
            <div
              key={file.id}
              className={cn(
                "group flex h-7 items-center gap-1.5 rounded-lg pe-1.5 transition-colors duration-fast",
                isActive
                  ? "bg-fill-ghost-selected text-primary"
                  : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
              )}
              style={{ paddingInlineStart: `${20 + depth * 12}px` }}
            >
              <button
                type="button"
                onClick={() => onOpenFile(file)}
                className="flex min-w-0 flex-1 items-center gap-2 text-start outline-none"
              >
                <FileKindIcon kind={file.kind} />
                <span className="min-w-0 flex-1 truncate text-footnote">{file.name}</span>
              </button>

              <span className="shrink-0 text-2xs text-muted tabular-nums group-hover:hidden">
                {file.size > 0 ? formatFileSize(file.size) : ""}
              </span>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onPeekFile(file)
                }}
                title="Quick peek"
                aria-label={`Quick peek ${file.name}`}
                className="hidden size-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors group-hover:flex hover:bg-fill-button-ghost-hover hover:text-primary focus-visible:flex"
              >
                <Eye className="size-3.5" />
              </button>
            </div>
          )
        })}
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}

export function FilesTab() {
  const activeThreadId = useActiveThreadId()
  const sessions = useSessions()
  const activeTabId = useWorkspaceStore((s) => s.activeTabId)
  const openFileTab = useWorkspaceStore((s) => s.openFileTab)
  const openArtifactTab = useWorkspaceStore((s) => s.openArtifactTab)
  const openQuickPeek = useWorkspaceStore((s) => s.openQuickPeek)

  const workspaceFilesQuery = useWorkspaceFilesQuery()
  const storedFilesQuery = useStoredFilesQuery()
  const artifactsQuery = useArtifactsQuery()

  const [filter, setFilter] = useState("")
  const [artifactsOpen, setArtifactsOpen] = useState(true)

  const workspaceFiles = workspaceFilesQuery.data ?? []
  const storedFiles = storedFilesQuery.data ?? []
  const artifacts = artifactsQuery.data ?? []

  const needle = filter.trim().toLowerCase()

  const filteredWorkspaceFiles = useMemo(
    () =>
      needle
        ? workspaceFiles.filter((f) => f.path.toLowerCase().includes(needle))
        : workspaceFiles,
    [workspaceFiles, needle],
  )

  const filteredStoredFiles = useMemo(
    () =>
      needle
        ? storedFiles.filter((f) => f.name.toLowerCase().includes(needle))
        : storedFiles,
    [storedFiles, needle],
  )

  const filteredArtifacts = useMemo(
    () =>
      needle
        ? artifacts.filter(
            (a) =>
              a.title.toLowerCase().includes(needle) ||
              a.kind.toLowerCase().includes(needle) ||
              a.slug.toLowerCase().includes(needle),
          )
        : artifacts,
    [artifacts, needle],
  )

  const tree = useMemo(
    () =>
      buildWorkspaceTree({
        workspaceFiles: filteredWorkspaceFiles,
        files: filteredStoredFiles,
        sessions,
        currentChannelId: activeThreadId,
      }),
    [filteredWorkspaceFiles, filteredStoredFiles, sessions, activeThreadId],
  )

  const flatFiles = useMemo(() => flattenWorkspaceTree(tree), [tree])

  const allPeekItems = useMemo<RightSidebarTab[]>(
    () => [...filteredArtifacts.map(artifactToTab), ...flatFiles.map(fileRefToTab)],
    [filteredArtifacts, flatFiles],
  )

  const handleOpenFile = (file: TreeFileRef) => {
    if (file.source === "workspace") {
      openFileTab({
        id: `file:${file.path}`,
        title: file.name,
        subtitle: file.folderBreadcrumb,
        filePath: file.path,
      })
    } else {
      openFileTab({
        id: `file:${file.id}`,
        title: file.name,
        subtitle: file.folderBreadcrumb,
        fileUrl: `/api/files/${encodeURIComponent(file.id)}`,
        mime: file.mime,
      })
    }
  }

  const handlePeekById = (tabId: string) => {
    const idx = allPeekItems.findIndex((item) => item.id === tabId)
    if (idx >= 0) {
      openQuickPeek(allPeekItems, idx)
    }
  }

  const loading =
    workspaceFilesQuery.isPending &&
    storedFilesQuery.isPending &&
    artifactsQuery.isPending &&
    workspaceFiles.length === 0 &&
    storedFiles.length === 0 &&
    artifacts.length === 0

  const isEmpty = filteredArtifacts.length === 0 && tree.length === 0

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Quick filter */}
      <div className="shrink-0 border-b border-hairline px-3 py-2">
        <div className="flex h-8 items-center gap-2 rounded-lg bg-fill-field px-2.5 shadow-field-ring transition-shadow focus-within:shadow-focus">
          <Search className="size-3.5 shrink-0 text-muted" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter files & artifacts…"
            aria-label="Filter files and artifacts"
            className="min-w-0 flex-1 bg-transparent text-footnote text-primary placeholder:text-muted outline-none"
          />
          {filter && (
            <button
              type="button"
              onClick={() => setFilter("")}
              aria-label="Clear filter"
              className="flex size-5 items-center justify-center rounded text-muted hover:text-primary"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Tree & artifacts list */}
      <div className="tk-scroll flex-1 overflow-y-auto px-2 py-2">
        {loading ? (
          <div className="flex flex-col gap-1.5 px-1">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-7 animate-skeleton rounded-lg bg-fill-control" />
            ))}
          </div>
        ) : isEmpty ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center">
            <Folder className="size-6 text-muted" />
            <p className="text-footnote font-medium text-primary">
              {needle ? "No matching files" : "No files or artifacts yet"}
            </p>
            <p className="text-caption text-muted">
              {needle
                ? "Try a different search term."
                : "Workspace files, uploads, and live artifacts will show up here."}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {/* Artifacts section */}
            {filteredArtifacts.length > 0 && (
              <Collapsible.Root
                open={needle.length > 0 ? true : artifactsOpen}
                onOpenChange={setArtifactsOpen}
              >
                <Collapsible.Trigger className="flex h-7 w-full items-center gap-1.5 rounded-lg px-2 text-start text-2xs font-medium uppercase text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary">
                  <ChevronRight
                    className={cn(
                      "size-3.5 shrink-0 transition-transform duration-fast",
                      (needle.length > 0 || artifactsOpen) && "rotate-90",
                    )}
                  />
                  <Sparkles className="size-3 shrink-0 text-accent" />
                  <span className="flex-1">Artifacts</span>
                  <span className="tabular-nums">{filteredArtifacts.length}</span>
                </Collapsible.Trigger>

                <Collapsible.Panel className="mt-0.5 flex flex-col gap-0.5">
                  {filteredArtifacts.map((artifact) => {
                    const tabId = `artifact:${artifact.id}`
                    const isActive = activeTabId === tabId
                    return (
                      <div
                        key={artifact.id}
                        className={cn(
                          "group flex h-8 items-center gap-2 rounded-lg px-2.5 transition-colors duration-fast",
                          isActive
                            ? "bg-fill-ghost-selected text-primary"
                            : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            openArtifactTab(artifact.id, artifact.title, artifact.kind)
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 text-start outline-none"
                        >
                          <Sparkles className="size-3.5 shrink-0 text-accent" />
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-footnote font-medium text-primary">
                              {artifact.title}
                            </span>
                          </div>
                        </button>

                        <span className="shrink-0 text-2xs text-muted tabular-nums group-hover:hidden">
                          {artifact.publishedVersion > 0
                            ? `v${artifact.publishedVersion}`
                            : shortTime(artifact.updatedAt)}
                        </span>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handlePeekById(tabId)
                          }}
                          title="Quick peek"
                          aria-label={`Quick peek ${artifact.title}`}
                          className="hidden size-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors group-hover:flex hover:bg-fill-button-ghost-hover hover:text-primary focus-visible:flex"
                        >
                          <Eye className="size-3.5" />
                        </button>
                      </div>
                    )
                  })}
                </Collapsible.Panel>
              </Collapsible.Root>
            )}

            {/* Workspace tree */}
            {tree.length > 0 && (
              <div className="flex flex-col gap-1">
                <div className="px-2 text-2xs font-medium uppercase text-muted">
                  Workspace
                </div>
                {tree.map((folder) => (
                  <FolderBranch
                    key={folder.id}
                    folder={folder}
                    depth={0}
                    query={needle}
                    activeTabId={activeTabId}
                    onOpenFile={handleOpenFile}
                    onPeekFile={(file) =>
                      handlePeekById(
                        file.source === "workspace" ? `file:${file.path}` : `file:${file.id}`,
                      )
                    }
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
