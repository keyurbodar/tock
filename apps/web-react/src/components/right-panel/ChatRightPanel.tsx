import { Maximize2, Minimize2, X } from "lucide-react"
import { type Ref, useEffect, useState } from "react"
import { IconButton } from "~/components/ui/button"
import { toastManager } from "~/components/ui/toast"
import { usePreviewPanelInlineSize } from "~/hooks/usePreviewPanelInlineSize"
import { writeTextToClipboard } from "~/lib/clipboard"
import { useWorkspaceStore } from "~/state/workspace-store"

import { RightPanelSheet } from "./RightPanelSheet"
import { RightPanelSurfaceContent } from "./RightPanelSurfaceContent"
import { RightPanelTabs, type RightPanelTabsHandle } from "./RightPanelTabs"

export const RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY = "(max-width: 980px)"
const DEFAULT_WIDTH_STORAGE_KEY = "kiko:right-panel-width"
const DEFAULT_SHEET_ANIMATION_MS = 200

export interface ChatRightPanelProps {
  readonly ref?: Ref<RightPanelTabsHandle>
  readonly currentChannelId?: string | null
  readonly workspaceLayoutElement?: HTMLElement | null
  readonly widthStorageKey?: string
  readonly sheetAnimationDurationMs?: number
}

function useNarrowRightPanelSheet(): boolean {
  const [sheet, setSheet] = useState(() =>
    typeof window === "undefined"
      ? false
      : window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).matches,
  )

  useEffect(() => {
    if (typeof window === "undefined") return
    const media = window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY)
    const update = () => setSheet(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])

  return sheet
}

export function ChatRightPanel({
  ref,
  currentChannelId = null,
  workspaceLayoutElement = null,
  widthStorageKey = DEFAULT_WIDTH_STORAGE_KEY,
  sheetAnimationDurationMs = DEFAULT_SHEET_ANIMATION_MS,
}: ChatRightPanelProps) {
  const open = useWorkspaceStore((s) => s.rightSidebarOpen)
  const maximized = useWorkspaceStore((s) => s.rightSidebarExpanded)
  const tabs = useWorkspaceStore((s) => s.rightTabs)
  const activeTabId = useWorkspaceStore((s) => s.activeRightTabId)
  const pendingFilePaths = useWorkspaceStore((s) => s.pendingFilePaths)

  const selectRightTab = useWorkspaceStore((s) => s.selectRightTab)
  const keepFile = useWorkspaceStore((s) => s.keepFile)
  const closeRightTab = useWorkspaceStore((s) => s.closeRightTab)
  const closeRightTabs = useWorkspaceStore((s) => s.closeRightTabs)
  const closeOtherRightTabs = useWorkspaceStore((s) => s.closeOtherRightTabs)
  const closeRightTabsToRight = useWorkspaceStore((s) => s.closeRightTabsToRight)
  const closeAllRightTabs = useWorkspaceStore((s) => s.closeAllRightTabs)
  const moveRightTabs = useWorkspaceStore((s) => s.moveRightTabs)
  const openFilesExplorer = useWorkspaceStore((s) => s.openFilesExplorer)
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar)
  const toggleRightSidebarExpanded = useWorkspaceStore((s) => s.toggleRightSidebarExpanded)

  const isSheet = useNarrowRightPanelSheet()
  const inlineSize = usePreviewPanelInlineSize({
    enabled: !isSheet && !maximized,
    container: workspaceLayoutElement,
    widthStorageKey,
  })

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null

  const handleCopyFilePath = (filePath: string) => {
    void writeTextToClipboard(filePath, {
      target: "file path",
      unavailable: "Clipboard API is unavailable.",
      failure: "Couldn't copy file path.",
    }).then(
      () => {
        toastManager.add({
          type: "success",
          title: "Copied file path",
          description: filePath,
        })
      },
      (error) => {
        toastManager.add({
          type: "error",
          title: "Failed to copy file path",
          description: error instanceof Error ? error.message : "Clipboard unavailable.",
        })
      },
    )
  }

  const layoutControls = (
    <div className="flex shrink-0 items-center gap-0.5">
      {!isSheet ? (
        <IconButton
          label={maximized ? "Restore panel width" : "Expand panel"}
          variant="ghost-muted"
          size="icon-xs"
          onClick={() => toggleRightSidebarExpanded()}
        >
          {maximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </IconButton>
      ) : null}
      <IconButton
        label="Close right panel"
        variant="ghost-muted"
        size="icon-xs"
        onClick={() => toggleRightSidebar(false)}
      >
        <X className="size-3.5" />
      </IconButton>
    </div>
  )

  const tabProps = {
    ref,
    open,
    tabs,
    activeTabId,
    pendingFilePaths,
    selectionScope: currentChannelId,
    widthStorageKey,
    layoutControls,
    onActivate: (tab: (typeof tabs)[number]) => selectRightTab(tab.id),
    onKeepFile: keepFile,
    onCloseTab: (tab: (typeof tabs)[number]) => closeRightTab(tab.id),
    onCloseSelectedTabs: (selected: readonly (typeof tabs)[number][]) =>
      closeRightTabs(selected.map((tab) => tab.id)),
    onCloseOtherTabs: (tab: (typeof tabs)[number]) => closeOtherRightTabs(tab.id),
    onCloseTabsToRight: (tab: (typeof tabs)[number]) => closeRightTabsToRight(tab.id),
    onCloseAllTabs: closeAllRightTabs,
    onMoveTabs: moveRightTabs,
    onCopyFilePath: handleCopyFilePath,
    onAddFiles: openFilesExplorer,
  }

  const content = (
    <RightPanelSurfaceContent tab={activeTab} currentChannelId={currentChannelId} />
  )

  if (!isSheet) {
    return (
      <RightPanelTabs
        {...tabProps}
        mode="inline"
        maximized={maximized}
        inlineSize={inlineSize}
      >
        {content}
      </RightPanelTabs>
    )
  }

  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={open}
      onClose={() => toggleRightSidebar(false)}
    >
      <RightPanelTabs {...tabProps} mode="sheet" inlineSize={inlineSize}>
        {content}
      </RightPanelTabs>
    </RightPanelSheet>
  )
}
