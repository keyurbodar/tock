import {
  CheckSquare,
  File,
  FileCode2,
  FolderOpen,
  Maximize2,
  Minimize2,
  PanelRightClose,
  Sparkles,
  X,
} from "lucide-react"
import { lazy, Suspense, useRef, useState, type PointerEvent, type ReactNode } from "react"
import { cn } from "~/lib/utils"
import { useWorkspaceStore, type RightSidebarTab } from "~/state/workspace-store"
import { FilesTab } from "./FilesTab"
import { TaskDetailTab } from "./TaskDetailTab"
import { TasksTab } from "./TasksTab"

const LazyArtifactViewerTab = lazy(() =>
  import("./ArtifactViewerTab").then((m) => ({ default: m.ArtifactViewerTab })),
)

export interface RightSidebarProps {
  readonly renderMarkdown?: (markdown: string) => ReactNode
  readonly onNavigateThread?: (id: string) => void
  readonly className?: string
}

function DynamicTabIcon({ tab }: { readonly tab: RightSidebarTab }) {
  if (tab.kind === "artifact") return <Sparkles className="size-3.5 shrink-0 text-accent" />
  if (tab.kind === "task") return <CheckSquare className="size-3.5 shrink-0 text-secondary" />
  if (tab.fileKind === "code") return <FileCode2 className="size-3.5 shrink-0 text-tint-orange" />
  return <File className="size-3.5 shrink-0 text-secondary" />
}

export function RightSidebar({
  renderMarkdown,
  onNavigateThread,
  className,
}: RightSidebarProps) {
  const rightSidebarWidth = useWorkspaceStore((s) => s.rightSidebarWidth)
  const rightSidebarExpanded = useWorkspaceStore((s) => s.rightSidebarExpanded)
  const activeTabId = useWorkspaceStore((s) => s.activeTabId)
  const openTabs = useWorkspaceStore((s) => s.openTabs)

  const setRightSidebarWidth = useWorkspaceStore((s) => s.setRightSidebarWidth)
  const selectRightTab = useWorkspaceStore((s) => s.selectRightTab)
  const closeRightTab = useWorkspaceStore((s) => s.closeRightTab)
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar)
  const toggleRightSidebarExpanded = useWorkspaceStore((s) => s.toggleRightSidebarExpanded)

  const [resizing, setResizing] = useState(false)
  const dragStartRef = useRef<{ readonly x: number; readonly width: number } | null>(null)

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (rightSidebarExpanded) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStartRef.current = { x: e.clientX, width: rightSidebarWidth }
    setResizing(true)
  }

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    if (!start) return
    const delta = start.x - e.clientX
    setRightSidebarWidth(start.width + delta)
  }

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return
    dragStartRef.current = null
    setResizing(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const activeDynamicTab = openTabs.find((t) => t.id === activeTabId)

  return (
    <aside
      aria-label="Workspace panel"
      style={
        rightSidebarExpanded
          ? { width: "min(760px, 58vw)" }
          : { width: `${rightSidebarWidth}px` }
      }
      className={cn(
        "relative flex h-full shrink-0 flex-col border-s border-hairline bg-surface-panel text-primary",
        resizing && "select-none",
        className,
      )}
    >
      {/* Drag resize handle */}
      {!rightSidebarExpanded && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize workspace panel"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={cn(
            "absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize transition-colors",
            resizing ? "bg-fill-accent/40" : "hover:bg-fill-accent/25",
          )}
        />
      )}

      {/* Tab strip header */}
      <div className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 border-b border-hairline bg-surface-1 px-2">
        <div
          role="tablist"
          aria-label="Workspace tabs"
          className="tk-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1"
        >
          {/* Pinned: Tasks */}
          <button
            type="button"
            role="tab"
            aria-selected={activeTabId === "tasks"}
            onClick={() => selectRightTab("tasks")}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-footnote font-medium transition-colors duration-fast",
              activeTabId === "tasks"
                ? "bg-fill-ghost-selected text-primary"
                : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
            )}
          >
            <CheckSquare className="size-3.5" />
            <span>Tasks</span>
          </button>

          {/* Pinned: Files */}
          <button
            type="button"
            role="tab"
            aria-selected={activeTabId === "files"}
            onClick={() => selectRightTab("files")}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-footnote font-medium transition-colors duration-fast",
              activeTabId === "files"
                ? "bg-fill-ghost-selected text-primary"
                : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
            )}
          >
            <FolderOpen className="size-3.5" />
            <span>Files</span>
          </button>

          {openTabs.length > 0 && (
            <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-hairline" />
          )}

          {/* Dynamic tabs */}
          {openTabs.map((tab) => {
            const active = activeTabId === tab.id
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={active}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault()
                    closeRightTab(tab.id)
                  }
                }}
                className={cn(
                  "group inline-flex h-8 max-w-44 shrink-0 items-center gap-1 rounded-lg ps-2.5 pe-1 transition-colors duration-fast",
                  active
                    ? "bg-fill-ghost-selected text-primary"
                    : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                )}
              >
                <button
                  type="button"
                  onClick={() => selectRightTab(tab.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-start outline-none"
                >
                  <DynamicTabIcon tab={tab} />
                  <span className="truncate text-footnote font-medium">{tab.title}</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeRightTab(tab.id)
                  }}
                  aria-label={`Close ${tab.title}`}
                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-fill-button-ghost-hover hover:text-primary"
                >
                  <X className="size-3" />
                </button>
              </div>
            )
          })}
        </div>

        {/* Expand & close controls */}
        <div className="flex shrink-0 items-center gap-0.5 border-s border-hairline ps-1.5">
          <button
            type="button"
            onClick={() => toggleRightSidebarExpanded()}
            title={rightSidebarExpanded ? "Restore panel width" : "Expand panel"}
            aria-label={rightSidebarExpanded ? "Restore panel width" : "Expand panel"}
            className="flex size-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary"
          >
            {rightSidebarExpanded ? (
              <Minimize2 className="size-3.5" />
            ) : (
              <Maximize2 className="size-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => toggleRightSidebar(false)}
            title="Hide workspace panel (⌘.)"
            aria-label="Hide workspace panel"
            className="flex size-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary"
          >
            <PanelRightClose className="size-4" />
          </button>
        </div>
      </div>

      {/* Active tab body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTabId === "tasks" ? (
          <TasksTab onNavigateThread={onNavigateThread} />
        ) : activeTabId === "files" ? (
          <FilesTab />
        ) : activeDynamicTab ? (
          activeDynamicTab.kind === "task" ? (
            <TaskDetailTab
              taskId={activeDynamicTab.taskId ?? ""}
              onNavigateThread={onNavigateThread}
            />
          ) : (
            <Suspense
              fallback={
                <div className="flex h-full flex-col gap-2.5 p-5">
                  <div className="h-4 w-1/3 animate-pulse rounded bg-fill-ghost-hover" />
                  <div className="h-32 w-full animate-pulse rounded-lg bg-fill-ghost-hover" />
                </div>
              }
            >
              <LazyArtifactViewerTab
                tab={activeDynamicTab}
                renderMarkdown={renderMarkdown}
              />
            </Suspense>
          )
        ) : (
          <TasksTab onNavigateThread={onNavigateThread} />
        )}
      </div>
    </aside>
  )
}
