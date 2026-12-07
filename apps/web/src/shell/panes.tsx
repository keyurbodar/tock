import { createMemo, createSignal, For, onCleanup, Show, type Component } from "solid-js"
import { lazyModule } from "~/lib/lazy"
import { Button } from "~/components/ui/button"
import { useShortcut } from "~/components/ui/shortcuts"
import { cn } from "~/lib/utils"
import {
  closeQuickPeek,
  cycleRightTab,
  setRightSidebarWidth,
  toggleRightSidebar,
  workspace,
  type RightSidebarTab,
} from "~/state/workspace"
const loadArtifactViewer = lazyModule(() => import("./artifact-viewer-tab"))
const loadPreviewDialog = lazyModule(() => import("./preview-dialog"))
import { FilesTab } from "./files-tab"
import { appHotkeys } from "./hotkeys"

function LazyArtifactViewer(props: { tab: RightSidebarTab }) {
  const [Comp, setComp] = createSignal<Component<{ tab: RightSidebarTab }> | null>(null)
  const [failed, setFailed] = createSignal(false)
  const [loading, setLoading] = createSignal(false)
  let alive = true
  onCleanup(() => {
    alive = false
  })

  const load = () => {
    if (loading() || Comp()) return
    setFailed(false)
    setLoading(true)
    void loadArtifactViewer().then(
      (m) => {
        if (!alive) return
        setLoading(false)
        setComp(() => m.ArtifactViewerTab)
      },
      () => {
        if (!alive) return
        setLoading(false)
        setFailed(true)
      },
    )
  }

  load()

  return (
    <Show
      when={Comp()}
      fallback={
        <Show when={failed()}>
          <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <p class="m-0 text-body text-secondary">Couldn’t load the viewer.</p>
            <Button size="sm" variant="secondary" onClick={load}>
              Retry
            </Button>
          </div>
        </Show>
      }
    >
      {(Loaded) => {
        const View = Loaded()
        return <View tab={props.tab} />
      }}
    </Show>
  )
}

function LazyPreviewDialog() {
  const [Comp, setComp] = createSignal<Component | null>(null)
  let alive = true
  onCleanup(() => {
    alive = false
  })
  void loadPreviewDialog().then(
    (m) => {
      if (alive) setComp(() => m.QuickPeekDialog)
    },
    () => {
      if (alive) closeQuickPeek()
    },
  )
  return (
    <Show when={Comp()}>
      {(Loaded) => {
        const View = Loaded()
        return <View />
      }}
    </Show>
  )
}
import { hold, stillKey } from "./resize"
import { RightSidebarTabs } from "./right-sidebar-tabs"
import { TaskDetailTab } from "./task-detail-tab"
import { TaskMark, TasksTab } from "./tasks-tab"
export { TaskMark }

const MAX_KEEP_ALIVE_TABS = 6
const MIN_SIDEBAR_WIDTH = 320
const MAX_SIDEBAR_WIDTH = 900
const MIN_CHAT_WIDTH = 324

function isViewerTab(tab: RightSidebarTab): boolean {
  return tab.kind === "artifact" || tab.kind === "file"
}

export function Panes() {
  useShortcut(appHotkeys["rightSidebar.toggle"], stillKey(() => toggleRightSidebar()))
  useShortcut(appHotkeys["rightSidebar.prevTab"], stillKey(() => cycleRightTab(-1)))
  useShortcut(appHotkeys["rightSidebar.nextTab"], stillKey(() => cycleRightTab(1)))

  const [dragging, setDragging] = createSignal(false)

  let asideEl: HTMLElement | undefined
  let stopHold: (() => void) | undefined
  let dragStartX = 0
  let dragStartWidth = 0

  onCleanup(() => {
    stopHold?.()
    stopHold = undefined
  })

  const keptIdSet = createMemo(() => {
    const viewerIds = new Set(workspace.openTabs.filter(isViewerTab).map((t) => t.id))
    const mru = workspace.mruTabs.filter((id) => viewerIds.has(id))
    const ordered = workspace.activeTabId && viewerIds.has(workspace.activeTabId)
      ? [workspace.activeTabId, ...mru.filter((id) => id !== workspace.activeTabId)]
      : mru
    return new Set(ordered.slice(0, MAX_KEEP_ALIVE_TABS))
  })

  // Preserve openTabs DOM order so switching tabs never moves an <iframe> node (which would reload it).
  const keptViewerTabs = createMemo(() =>
    workspace.openTabs.filter((tab) => isViewerTab(tab) && keptIdSet().has(tab.id)),
  )

  const activeTab = createMemo(() =>
    workspace.openTabs.find((tab) => tab.id === workspace.activeTabId),
  )

  const activeTaskId = createMemo(() => {
    const tab = activeTab()
    return tab?.kind === "task" && tab.taskId ? tab.taskId : null
  })

  const sidebarWidth = () => {
    const target = workspace.rightSidebarExpanded
      ? "max(680px, 55vw)"
      : `${workspace.rightSidebarWidth}px`
    return `min(${target}, calc(100vw - ${MIN_CHAT_WIDTH}px))`
  }

  const endResize = () => {
    setDragging(false)
    stopHold?.()
    stopHold = undefined
  }

  const onResizePointerDown = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStartX = event.clientX
    dragStartWidth = asideEl?.getBoundingClientRect().width ?? workspace.rightSidebarWidth
    setDragging(true)
    stopHold ??= hold("right-sidebar-resize")
  }

  const onResizePointerMove = (event: PointerEvent) => {
    if (!dragging()) return
    const maxAllowed = Math.min(
      MAX_SIDEBAR_WIDTH,
      Math.max(MIN_SIDEBAR_WIDTH, window.innerWidth - MIN_CHAT_WIDTH),
    )
    const nextWidth = Math.round(dragStartWidth + (dragStartX - event.clientX))
    setRightSidebarWidth(Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxAllowed, nextWidth)))
  }

  const onResizePointerUp = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (!dragging()) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    endResize()
  }

  return (
    <>
      <Show when={workspace.rightSidebarOpen}>
        <aside
          ref={(el) => {
            asideEl = el
          }}
          data-tone="clay"
          aria-label="Right sidebar"
          style={{ width: sidebarWidth() }}
          class={cn(
            "relative flex min-h-0 flex-none flex-col border-s border-hairline bg-surface-1 in-data-narrow:hidden",
            !dragging() && "transition-[width] duration-base ease-snap",
          )}
        >
          <div
            data-resize-handle=""
            aria-label="Resize right sidebar"
            onPointerDown={onResizePointerDown}
            onPointerMove={onResizePointerMove}
            onPointerUp={onResizePointerUp}
            onPointerCancel={endResize}
            onLostPointerCapture={endResize}
            class="group/resize absolute inset-y-0 -start-1 z-10 w-2 cursor-col-resize touch-none"
          >
            <span
              class={cn(
                "absolute inset-y-0 start-1 w-px transition-colors duration-fast",
                dragging()
                  ? "w-0.5 bg-fill-accent"
                  : "bg-transparent group-hover/resize:bg-line-strong",
              )}
            />
          </div>

          <RightSidebarTabs />

          <div
            class={cn(
              "flex min-h-0 flex-1 flex-col overflow-hidden",
              dragging() && "pointer-events-none select-none",
            )}
          >
            <Show when={workspace.activeTabId === "tasks"}>
              <TasksTab />
            </Show>

            <Show when={workspace.activeTabId === "files"}>
              <FilesTab />
            </Show>

            <Show when={activeTaskId()} keyed>
              {(taskId) => <TaskDetailTab taskId={taskId} />}
            </Show>

            <For each={keptViewerTabs()} keyed={(tab) => tab.id}>
              {(tab) => {
                const active = () => workspace.activeTabId === tab().id
                return (
                  <div class={active() ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                    <LazyArtifactViewer tab={tab()} />
                  </div>
                )
              }}
            </For>
          </div>
        </aside>
      </Show>

      <Show when={workspace.quickPeek}>
        <LazyPreviewDialog />
      </Show>
    </>
  )
}
