import { create } from "zustand"
import { persist } from "zustand/middleware"
import type { PageDataPayload } from "@tock/artifact-runtime"
import type { FileKind } from "./workspace-source"

export type PinnedTabId = "tasks" | "files"
export type RightSidebarTabKind = "task" | "artifact" | "file"
export type TaskTab = "today" | "upcoming" | "all" | "scheduled"

export interface RightSidebarTab {
  readonly id: string
  readonly kind: RightSidebarTabKind
  readonly title: string
  readonly subtitle?: string
  readonly taskId?: string
  readonly artifactId?: string
  readonly filePath?: string
  readonly fileUrl?: string
  readonly mime?: string
  readonly fileKind?: FileKind
}

export interface QuickPeekState {
  readonly items: readonly RightSidebarTab[]
  readonly index: number
}

const DEFAULT_RIGHT_WIDTH = 420
const MIN_RIGHT_WIDTH = 320
const MAX_RIGHT_WIDTH = 900

const clampWidth = (width: number): number =>
  Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, Math.round(Number.isFinite(width) ? width : DEFAULT_RIGHT_WIDTH)))

const isPinnedTab = (id: string): id is PinnedTabId => id === "tasks" || id === "files"
const pushMru = (mru: readonly string[], id: string): string[] => [id, ...mru.filter((entry) => entry !== id)]

export interface WorkspaceUIState {
  sidebarOpen: boolean
  rightSidebarOpen: boolean
  rightSidebarExpanded: boolean
  rightSidebarWidth: number
  activeTabId: string
  openTabs: RightSidebarTab[]
  mruTabs: string[]
  taskTab: TaskTab
  quickPeek: QuickPeekState | null
  paletteOpen: boolean
  shortcutsOpen: boolean
  pageDataAttachment: PageDataPayload | null

  toggleSidebar: (next?: boolean) => void
  toggleRightSidebar: (next?: boolean) => void
  toggleRightSidebarExpanded: (next?: boolean) => void
  setRightSidebarWidth: (width: number) => void
  setTaskTab: (tab: TaskTab) => void
  selectRightTab: (id: string) => void
  openRightTab: (tab: RightSidebarTab) => void
  closeRightTab: (id: string) => void
  closeOtherRightTabs: (id: string) => void
  openTaskTab: (taskId: string, title?: string) => void
  openArtifactTab: (artifactId: string, title?: string, subtitle?: string) => void
  openFileTab: (input: { id?: string; title: string; subtitle?: string; filePath?: string; fileUrl?: string; mime?: string }) => void
  openQuickPeek: (items: readonly RightSidebarTab[], index?: number) => void
  closeQuickPeek: () => void
  stepQuickPeek: (delta: 1 | -1) => void
  setPaletteOpen: (open: boolean) => void
  setShortcutsOpen: (open: boolean) => void
  setPageDataAttachment: (payload: PageDataPayload | null) => void
}

export const useWorkspaceStore = create<WorkspaceUIState>()(
  persist(
    (set, get) => ({
      sidebarOpen: typeof window === "undefined" ? true : window.innerWidth >= 768,
      rightSidebarOpen: true,
      rightSidebarExpanded: false,
      rightSidebarWidth: DEFAULT_RIGHT_WIDTH,
      activeTabId: "tasks",
      openTabs: [],
      mruTabs: ["tasks", "files"],
      taskTab: "today",
      quickPeek: null,
      paletteOpen: false,
      shortcutsOpen: false,
      pageDataAttachment: null,

      toggleSidebar: (next) =>
        set((s) => ({ sidebarOpen: next ?? !s.sidebarOpen })),

      toggleRightSidebar: (next) =>
        set((s) => ({ rightSidebarOpen: next ?? !s.rightSidebarOpen })),

      toggleRightSidebarExpanded: (next) =>
        set((s) => ({ rightSidebarExpanded: next ?? !s.rightSidebarExpanded })),

      setRightSidebarWidth: (width) =>
        set({ rightSidebarWidth: clampWidth(width) }),

      setTaskTab: (taskTab) => set({ taskTab }),

      selectRightTab: (id) =>
        set((s) => ({
          rightSidebarOpen: true,
          activeTabId: id,
          mruTabs: pushMru(s.mruTabs, id),
        })),

      openRightTab: (tab) =>
        set((s) => {
          const exists = s.openTabs.some((t) => t.id === tab.id)
          const openTabs = exists
            ? s.openTabs.map((t) => (t.id === tab.id ? { ...t, ...tab } : t))
            : [...s.openTabs, tab]
          return {
            rightSidebarOpen: true,
            openTabs,
            activeTabId: tab.id,
            mruTabs: pushMru(s.mruTabs, tab.id),
          }
        }),

      closeRightTab: (id) =>
        set((s) => {
          if (isPinnedTab(id)) return s
          const openTabs = s.openTabs.filter((t) => t.id !== id)
          const mruTabs = s.mruTabs.filter((entry) => entry !== id)
          const activeTabId =
            s.activeTabId === id
              ? (mruTabs.find((entry) => isPinnedTab(entry) || openTabs.some((t) => t.id === entry)) ?? "tasks")
              : s.activeTabId
          return { openTabs, mruTabs: pushMru(mruTabs, activeTabId), activeTabId }
        }),

      closeOtherRightTabs: (id) =>
        set((s) => {
          const openTabs = isPinnedTab(id) ? [] : s.openTabs.filter((t) => t.id === id)
          const keptIds = new Set(openTabs.map((t) => t.id))
          const activeTabId = isPinnedTab(id) || keptIds.has(id) ? id : "tasks"
          return {
            openTabs,
            activeTabId,
            mruTabs: pushMru(
              s.mruTabs.filter((entry) => isPinnedTab(entry) || keptIds.has(entry)),
              activeTabId,
            ),
          }
        }),

      openTaskTab: (taskId, title = "Task") => {
        get().openRightTab({ id: `task:${taskId}`, kind: "task", title, taskId })
      },

      openArtifactTab: (artifactId, title = "Artifact", subtitle) => {
        get().openRightTab({ id: `artifact:${artifactId}`, kind: "artifact", title, subtitle, artifactId })
      },

      openFileTab: (input) => {
        const id = input.id ?? `file:${input.filePath || input.fileUrl || input.title}`
        get().openRightTab({
          id,
          kind: "file",
          title: input.title,
          subtitle: input.subtitle,
          filePath: input.filePath,
          fileUrl: input.fileUrl,
          mime: input.mime,
        })
      },

      openQuickPeek: (items, index = 0) => {
        if (items.length === 0) {
          set({ quickPeek: null })
          return
        }
        const clamped = Math.max(0, Math.min(items.length - 1, index))
        set({ quickPeek: { items: [...items], index: clamped } })
      },

      closeQuickPeek: () => set({ quickPeek: null }),

      stepQuickPeek: (delta) =>
        set((s) => {
          if (!s.quickPeek || s.quickPeek.items.length === 0) return s
          const len = s.quickPeek.items.length
          return {
            quickPeek: {
              items: s.quickPeek.items,
              index: (s.quickPeek.index + delta + len) % len,
            },
          }
        }),

      setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
      setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
      setPageDataAttachment: (pageDataAttachment) => set({ pageDataAttachment }),
    }),
    {
      name: "tock.react.workspace.v1",
      partialize: (state) => ({
        sidebarOpen: state.sidebarOpen,
        rightSidebarOpen: state.rightSidebarOpen,
        rightSidebarWidth: state.rightSidebarWidth,
      }),
    },
  ),
)
