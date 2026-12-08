import {
  Cancel01Icon,
  CheckListIcon,
  File01Icon,
  Folder01Icon,
  Maximize01Icon,
  Minimize01Icon,
  SidebarRight01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons"
import { FileCode2, FileText, Image as ImageIcon } from "lucide-react"
import { AppIcon } from "~/components/ui/huge-icon"
import {
  lazy,
  Suspense,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react"
import { IconButton } from "~/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip"
import { cn } from "~/lib/utils"
import { useTasksQuery } from "~/state/queries"
import { useWorkspaceStore, type RightSidebarTab } from "~/state/workspace-store"
import { FilesTab } from "./FilesTab"
import { TaskDetailTab } from "./TaskDetailTab"
import { TaskMark, TasksTab } from "./TasksTab"

export { TaskMark }

const LazyArtifactViewerTab = lazy(() =>
  import("./ArtifactViewerTab").then((m) => ({ default: m.ArtifactViewerTab })),
)

const MAX_KEEP_ALIVE_TABS = 6
const MIN_SIDEBAR_WIDTH = 320
const MAX_SIDEBAR_WIDTH = 900
const MIN_CHAT_WIDTH = 420
const LEFT_SIDEBAR_WIDTH = 285

export interface RightSidebarProps {
  readonly renderMarkdown?: (markdown: string) => ReactNode
  readonly onNavigateThread?: (id: string) => void
  readonly className?: string
}

function isViewerTab(tab: RightSidebarTab): boolean {
  return tab.kind === "artifact" || tab.kind === "file"
}

function DynamicTabIcon({ tab }: { readonly tab: RightSidebarTab }) {
  if (tab.kind === "task") return <AppIcon icon={CheckListIcon} size={14} className="shrink-0" />
  if (tab.kind === "artifact") return <AppIcon icon={SparklesIcon} size={14} className="shrink-0" />
  if (tab.fileKind === "image" || tab.mime?.startsWith("image/")) {
    return <ImageIcon className="size-3.5 shrink-0" />
  }
  if (tab.fileKind === "code") return <FileCode2 className="size-3.5 shrink-0" />
  if (tab.fileKind === "doc" || tab.fileKind === "pdf" || tab.mime === "application/pdf") {
    return <FileText className="size-3.5 shrink-0" />
  }
  return <AppIcon icon={File01Icon} size={14} className="shrink-0" />
}

export function RightSidebar({
  renderMarkdown,
  onNavigateThread,
  className,
}: RightSidebarProps) {
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen)
  const rightSidebarWidth = useWorkspaceStore((s) => s.rightSidebarWidth)
  const rightSidebarExpanded = useWorkspaceStore((s) => s.rightSidebarExpanded)
  const activeTabId = useWorkspaceStore((s) => s.activeTabId)
  const openTabs = useWorkspaceStore((s) => s.openTabs)
  const mruTabs = useWorkspaceStore((s) => s.mruTabs)

  const setRightSidebarWidth = useWorkspaceStore((s) => s.setRightSidebarWidth)
  const selectRightTab = useWorkspaceStore((s) => s.selectRightTab)
  const closeRightTab = useWorkspaceStore((s) => s.closeRightTab)
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar)
  const toggleRightSidebarExpanded = useWorkspaceStore((s) => s.toggleRightSidebarExpanded)

  const { data: tasks = [] } = useTasksQuery()

  const needsYou = useMemo(
    () => tasks.filter((t) => !t.resolved && t.status === "needs-input").length,
    [tasks],
  )
  const anyWorking = useMemo(
    () => tasks.some((t) => !t.resolved && t.status === "working"),
    [tasks],
  )

  const [dragging, setDragging] = useState(false)
  const asideRef = useRef<HTMLElement>(null)
  const dragStartRef = useRef<{ readonly x: number; readonly width: number } | null>(null)

  const keptViewerTabs = useMemo(() => {
    const viewerIds = new Set(openTabs.filter(isViewerTab).map((t) => t.id))
    const mru = mruTabs.filter((id) => viewerIds.has(id))
    const ordered =
      activeTabId && viewerIds.has(activeTabId)
        ? [activeTabId, ...mru.filter((id) => id !== activeTabId)]
        : mru
    const kept = new Set(ordered.slice(0, MAX_KEEP_ALIVE_TABS))
    return openTabs.filter((tab) => isViewerTab(tab) && kept.has(tab.id))
  }, [openTabs, mruTabs, activeTabId])

  const activeDynamicTab = useMemo(
    () => openTabs.find((t) => t.id === activeTabId),
    [openTabs, activeTabId],
  )

  const activeTaskId =
    activeDynamicTab?.kind === "task" && activeDynamicTab.taskId
      ? activeDynamicTab.taskId
      : null

  const leftWidth = sidebarOpen ? LEFT_SIDEBAR_WIDTH : 0
  const reservedWidth = MIN_CHAT_WIDTH + leftWidth
  const sidebarWidth = rightSidebarExpanded
    ? `min(max(680px, 55vw), calc(100vw - ${reservedWidth}px))`
    : `min(${rightSidebarWidth}px, calc(100vw - ${reservedWidth}px))`
  const sidebarStyle: CSSProperties & { readonly "--right-sidebar-width": string } = {
    "--right-sidebar-width": sidebarWidth,
  }

  const endResize = () => {
    dragStartRef.current = null
    setDragging(false)
  }

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const startWidth = asideRef.current?.getBoundingClientRect().width ?? rightSidebarWidth
    dragStartRef.current = { x: e.clientX, width: startWidth }
    setDragging(true)
  }

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    if (!start) return
    const maxAllowed = Math.min(
      MAX_SIDEBAR_WIDTH,
      Math.max(MIN_SIDEBAR_WIDTH, window.innerWidth - MIN_CHAT_WIDTH - leftWidth),
    )
    const nextWidth = Math.round(start.width + (start.x - e.clientX))
    setRightSidebarWidth(Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxAllowed, nextWidth)))
  }

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    endResize()
  }

  return (
    <aside
      ref={asideRef}
      data-tone="clay"
      aria-label="Right sidebar"
      style={sidebarStyle}
      className={cn(
        "relative flex min-h-0 w-(--right-sidebar-width) flex-none flex-col border-s border-hairline bg-surface-1 text-primary",
        !dragging && "transition-[width] duration-base ease-snap",
        className,
      )}
    >
      <div
        data-resize-handle=""
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize right sidebar"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={endResize}
        onLostPointerCapture={endResize}
        className="group/resize absolute inset-y-0 -start-1 z-10 w-2 cursor-col-resize touch-none max-lg:hidden"
      >
        <span
          className={cn(
            "absolute inset-y-0 start-1 w-px transition-colors duration-fast",
            dragging
              ? "w-0.5 bg-fill-accent"
              : "bg-transparent group-hover/resize:bg-line-strong",
          )}
        />
      </div>

      <div
        data-right-sidebar-tabs=""
        className="flex h-10 flex-none items-center gap-1 border-b border-hairline bg-surface-1 px-2 select-none"
      >
        <div role="tablist" aria-label="Pinned workspace tabs" className="flex flex-none items-center gap-0.5">
          <button
            type="button"
            role="tab"
            data-fixed-tab="tasks"
            data-active={activeTabId === "tasks" ? "" : undefined}
            aria-selected={activeTabId === "tasks"}
            aria-current={activeTabId === "tasks" ? "page" : undefined}
            onClick={() => selectRightTab("tasks")}
            className={cn(
              "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-caption font-control outline-none transition-colors duration-fast focus-visible:shadow-focus",
              activeTabId === "tasks"
                ? "bg-fill-ghost-selected text-primary"
                : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
            )}
          >
            {needsYou === 0 && anyWorking ? (
              <span
                aria-hidden="true"
                className="size-3.5 animate-spin rounded-full border-[1.5px] border-line border-t-fill-accent"
              />
            ) : (
              <AppIcon icon={CheckListIcon} size={14} />
            )}
            <span>Tasks</span>
            {needsYou > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-tint-yellow px-1 text-2xs font-medium text-warning tabular-nums">
                {needsYou}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            data-fixed-tab="files"
            data-active={activeTabId === "files" ? "" : undefined}
            aria-selected={activeTabId === "files"}
            aria-current={activeTabId === "files" ? "page" : undefined}
            onClick={() => selectRightTab("files")}
            className={cn(
              "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-caption font-control outline-none transition-colors duration-fast focus-visible:shadow-focus",
              activeTabId === "files"
                ? "bg-fill-ghost-selected text-primary"
                : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
            )}
          >
            <AppIcon icon={Folder01Icon} size={14} />
            <span>Files</span>
          </button>
        </div>

        {openTabs.length > 0 && (
          <span aria-hidden="true" className="mx-0.5 h-4 w-px flex-none bg-hairline" />
        )}

        <div className="tk-scroll flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {openTabs.map((tab) => {
            const active = activeTabId === tab.id
            return (
              <div
                key={tab.id}
                data-dynamic-tab={tab.id}
                data-active={active ? "" : undefined}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault()
                    closeRightTab(tab.id)
                  }
                }}
                className={cn(
                  "group/tab flex h-7 max-w-44 shrink-0 items-center gap-0.5 rounded-md pe-0.5 transition-colors duration-fast",
                  active
                    ? "bg-fill-ghost-selected text-primary"
                    : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                )}
              >
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => selectRightTab(tab.id)}
                        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md ps-2 pe-1 text-caption font-control text-inherit outline-none focus-visible:shadow-focus"
                      >
                        <DynamicTabIcon tab={tab} />
                        <span className="min-w-0 truncate">{tab.title}</span>
                      </button>
                    }
                  />
                  <TooltipContent side="bottom">
                    <div className="flex flex-col">
                      <span>{tab.title}</span>
                      {tab.subtitle && <span className="text-secondary">{tab.subtitle}</span>}
                    </div>
                  </TooltipContent>
                </Tooltip>
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    closeRightTab(tab.id)
                  }}
                  className={cn(
                    "grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-secondary opacity-0 transition-opacity duration-fast hover:bg-fill-button-ghost-hover hover:text-primary group-hover/tab:opacity-100 focus-visible:opacity-100 focus-visible:shadow-focus",
                    active && "opacity-75 hover:opacity-100",
                  )}
                >
                  <AppIcon icon={Cancel01Icon} size={12} />
                </button>
              </div>
            )
          })}
        </div>

        <div className="flex flex-none items-center gap-0.5">
          <IconButton
            variant="ghost-muted"
            size="icon-xs"
            side="bottom"
            label={rightSidebarExpanded ? "Restore sidebar width" : "Expand sidebar width"}
            onClick={() => toggleRightSidebarExpanded()}
          >
            {rightSidebarExpanded ? (
              <AppIcon icon={Minimize01Icon} size={14} />
            ) : (
              <AppIcon icon={Maximize01Icon} size={14} />
            )}
          </IconButton>

          <IconButton
            variant="ghost-muted"
            size="icon-xs"
            side="bottom"
            label="Hide workspace sidebar"
            onClick={() => toggleRightSidebar(false)}
          >
            <AppIcon icon={SidebarRight01Icon} size={15} />
          </IconButton>
        </div>
      </div>

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          dragging && "pointer-events-none select-none",
        )}
      >
        {activeTabId === "tasks" && <TasksTab onNavigateThread={onNavigateThread} />}

        {activeTabId === "files" && <FilesTab />}

        {activeTaskId && (
          <TaskDetailTab
            key={activeTaskId}
            taskId={activeTaskId}
            onNavigateThread={onNavigateThread}
          />
        )}

        {keptViewerTabs.map((tab) => {
          const active = activeTabId === tab.id
          return (
            <div
              key={tab.id}
              className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}
            >
              <Suspense
                fallback={
                  <div className="flex flex-1 flex-col gap-2.5 p-6">
                    <div className="h-4 w-[48%] animate-skeleton rounded-md bg-fill-ghost-hover" />
                    <div className="h-3.5 w-[86%] animate-skeleton rounded-md bg-fill-ghost-hover" />
                    <div className="h-3.5 w-[72%] animate-skeleton rounded-md bg-fill-ghost-hover" />
                  </div>
                }
              >
                <LazyArtifactViewerTab tab={tab} renderMarkdown={renderMarkdown} />
              </Suspense>
            </div>
          )
        })}

        {activeTabId !== "tasks" &&
          activeTabId !== "files" &&
          !activeTaskId &&
          !activeDynamicTab && <TasksTab onNavigateThread={onNavigateThread} />}
      </div>
    </aside>
  )
}
