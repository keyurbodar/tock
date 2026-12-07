/**
 * The right-hand panes (Tasks, Make, Sessions, an open file or page) and what they show.
 * Talks only to the neutral `WorkspaceSource` port — never imports `fixtures/*` directly.
 */
import { createSignal, createStore, untrack } from "solid-js"
import {
  EMPTY_WORKSPACE_SOURCE,
  MAKE_HERO,
  MAKE_KINDS,
  MAKE_TEMPLATES,
  taskOpening,
  type ArtifactSummary,
  type CreateScheduleInput,
  type MakeItem,
  type MakeKind,
  type PinnedTabId,
  type RightSidebarTab,
  type RightSidebarTabKind,
  type ScheduleEntry,
  type Task,
  type TaskStatus,
  type WorkspaceChangedItem,
  type WorkspaceFile,
  type WorkspacePageBody,
  type WorkspacePathEntry,
  type WorkspaceSource,
} from "./workspace-source"
export {
  MAKE_HERO,
  MAKE_KINDS,
  MAKE_TEMPLATES,
  taskOpening,
  type ArtifactSummary,
  type CreateScheduleInput,
  type MakeItem,
  type MakeKind,
  type PinnedTabId,
  type RightSidebarTab,
  type RightSidebarTabKind,
  type ScheduleEntry,
  type Task,
  type TaskStatus,
  type WorkspaceChangedItem,
  type WorkspaceFile,
  type WorkspacePageBody,
  type WorkspacePathEntry,
  type WorkspaceSource,
}
import { speed } from "~/lib/motion"
import { behavior } from "~/lib/behavior"
import { onDomainChange } from "~/lib/live-sync"

export type Pane = "tasks" | "make" | "sessions" | "page"
export type TaskTab = "today" | "upcoming" | "all" | "scheduled"
export type MakeView =
  | { kind: "home" }
  | { kind: "compose"; type: MakeKind; title?: string; draft: string }
  | { kind: "run"; type: MakeKind; title: string; startedAt: number }

const OPEN_KEY = "tock.sidebar.open"
const RIGHT_OPEN_KEY = "tock.right-sidebar.open"
const RIGHT_WIDTH_KEY = "tock.right-sidebar.width"
const DEFAULT_RIGHT_WIDTH = 420
const MIN_RIGHT_WIDTH = 320
const MAX_RIGHT_WIDTH = 900

const clampRightWidth = (width: number): number =>
  Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, Math.round(Number.isFinite(width) ? width : DEFAULT_RIGHT_WIDTH)))

function readStoredRightOpen(): boolean {
  if (typeof localStorage === "undefined") return true
  try {
    return localStorage.getItem(RIGHT_OPEN_KEY) !== "0"
  } catch {
    return true
  }
}

function readStoredRightWidth(): number {
  if (typeof localStorage === "undefined") return DEFAULT_RIGHT_WIDTH
  try {
    const raw = localStorage.getItem(RIGHT_WIDTH_KEY)
    if (raw == null) return DEFAULT_RIGHT_WIDTH
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? clampRightWidth(parsed) : DEFAULT_RIGHT_WIDTH
  } catch {
    return DEFAULT_RIGHT_WIDTH
  }
}

function persistRightOpen(open: boolean): void {
  try {
    localStorage.setItem(RIGHT_OPEN_KEY, open ? "1" : "0")
  } catch {}
}

function persistRightWidth(width: number): void {
  try {
    localStorage.setItem(RIGHT_WIDTH_KEY, String(width))
  } catch {}
}

const isPinnedTab = (id: string): id is PinnedTabId => id === "tasks" || id === "files"
const pushMru = (mru: readonly string[], id: string): string[] => [id, ...mru.filter((entry) => entry !== id)]

const [sidebarOpen, setSidebarOpen] = createSignal(typeof localStorage !== "undefined" ? localStorage.getItem(OPEN_KEY) !== "0" : true)
export { sidebarOpen }

export const toggleSidebar = (next = !untrack(sidebarOpen)) => {
  setSidebarOpen(next)
  try {
    localStorage.setItem(OPEN_KEY, next ? "1" : "0")
  } catch {}
  requestAnimationFrame(() => document.querySelector<HTMLElement>(next ? "[data-sidebar-close]" : "[data-chat-header-start] > button")?.focus({ preventScroll: true }))
}

const initialRightOpen = readStoredRightOpen()
const [pane, setPane] = createSignal<Pane | null>(initialRightOpen ? "tasks" : null)
export { pane }

interface Workspace {
  tasks: Task[]
  /** Tasks ticked off and about to leave the list; Undo takes them back. */
  leaving: Record<string, true>
  tab: TaskTab
  openTask: string | null
  /** The detail view's placeholder while the task's page loads. */
  taskLoading: boolean
  makes: MakeItem[]
  make: MakeView
  newMenu: boolean
  page: string | null
  changed: WorkspaceChangedItem[]
  files: WorkspaceFile[]
  workspaceFiles: WorkspacePathEntry[]
  artifacts: ArtifactSummary[]
  schedules: ScheduleEntry[]
  openTabs: RightSidebarTab[]
  mruTabs: string[]
  activeTabId: string
  rightSidebarOpen: boolean
  rightSidebarExpanded: boolean
  rightSidebarWidth: number
  quickPeek: { items: RightSidebarTab[]; index: number } | null
}

let activeSource: WorkspaceSource = EMPTY_WORKSPACE_SOURCE

const [workspace, setStore] = createStore<Workspace>({
  tasks: [...activeSource.initialTasks()],
  leaving: {},
  tab: "today",
  openTask: null,
  taskLoading: false,
  makes: [...activeSource.initialMakes()],
  make: { kind: "home" },
  newMenu: false,
  page: null,
  changed: [...(activeSource.changed?.() ?? [])],
  files: [...(activeSource.files?.() ?? [])],
  workspaceFiles: [...(activeSource.workspaceFiles?.() ?? [])],
  artifacts: [...(activeSource.initialArtifacts?.() ?? [])],
  schedules: [...(activeSource.initialSchedules?.() ?? [])],
  openTabs: [],
  mruTabs: ["tasks"],
  activeTabId: "tasks",
  rightSidebarOpen: initialRightOpen,
  rightSidebarExpanded: false,
  rightSidebarWidth: readStoredRightWidth(),
  quickPeek: null,
})
export { workspace }

function syncPaneForTab(id: string, open: boolean, tabs: readonly RightSidebarTab[]): void {
  if (!open) {
    setPane(null)
    return
  }
  if (id === "tasks") {
    setPane("tasks")
    return
  }
  if (id === "files") {
    setPane("make")
    return
  }
  const match = tabs.find((t) => t.id === id)
  setPane(match?.kind === "task" ? "tasks" : "page")
}

export function openRightTab(tab: RightSidebarTab): void {
  let nextTabs: RightSidebarTab[] = []
  setWorkspace((s) => {
    const existingIndex = s.openTabs.findIndex((entry) => entry.id === tab.id)
    if (existingIndex >= 0) {
      s.openTabs[existingIndex] = tab
    } else {
      s.openTabs = [...s.openTabs, tab]
    }
    s.activeTabId = tab.id
    s.rightSidebarOpen = true
    s.mruTabs = pushMru(s.mruTabs, tab.id)
    if (tab.kind === "task" && tab.taskId) s.openTask = tab.taskId
    if (tab.kind === "artifact" && tab.artifactId) s.page = tab.artifactId
    nextTabs = s.openTabs
  })
  persistRightOpen(true)
  syncPaneForTab(tab.id, true, nextTabs)
}

export function selectRightTab(id: string): void {
  let resolvedId: string | null = null
  let nextTabs: RightSidebarTab[] = []
  setWorkspace((s) => {
    if (!isPinnedTab(id) && !s.openTabs.some((t) => t.id === id)) return
    s.activeTabId = id
    s.rightSidebarOpen = true
    s.mruTabs = pushMru(s.mruTabs, id)
    resolvedId = id
    nextTabs = s.openTabs
  })
  if (!resolvedId) return
  persistRightOpen(true)
  syncPaneForTab(resolvedId, true, nextTabs)
}

export function closeRightTab(id: string): void {
  if (isPinnedTab(id)) return
  let nextActive = workspace.activeTabId
  let nextOpen = workspace.rightSidebarOpen
  let nextTabs: RightSidebarTab[] = []
  setWorkspace((s) => {
    if (!s.openTabs.some((t) => t.id === id)) return
    s.openTabs = s.openTabs.filter((t) => t.id !== id)
    s.mruTabs = s.mruTabs.filter((entry) => entry !== id)
    if (s.activeTabId === id) {
      const candidate = s.mruTabs.find((entry) => isPinnedTab(entry) || s.openTabs.some((t) => t.id === entry))
      s.activeTabId = candidate ?? "tasks"
      s.mruTabs = pushMru(s.mruTabs, s.activeTabId)
    }
    nextActive = s.activeTabId
    nextOpen = s.rightSidebarOpen
    nextTabs = s.openTabs
  })
  syncPaneForTab(nextActive, nextOpen, nextTabs)
}

export function closeOtherRightTabs(id: string): void {
  let nextActive = workspace.activeTabId
  let nextOpen = workspace.rightSidebarOpen
  let nextTabs: RightSidebarTab[] = []
  setWorkspace((s) => {
    const kept = isPinnedTab(id) ? [] : s.openTabs.filter((t) => t.id === id)
    const keptIds = new Set(kept.map((t) => t.id))
    s.openTabs = kept
    s.mruTabs = s.mruTabs.filter((entry) => isPinnedTab(entry) || keptIds.has(entry))
    s.activeTabId = isPinnedTab(id) || keptIds.has(id) ? id : "tasks"
    s.mruTabs = pushMru(s.mruTabs, s.activeTabId)
    nextActive = s.activeTabId
    nextOpen = s.rightSidebarOpen
    nextTabs = s.openTabs
  })
  syncPaneForTab(nextActive, nextOpen, nextTabs)
}

export function closeRightTabsToRight(id: string): void {
  let nextActive = workspace.activeTabId
  let nextOpen = workspace.rightSidebarOpen
  let nextTabs: RightSidebarTab[] = []
  setWorkspace((s) => {
    const idx = s.openTabs.findIndex((t) => t.id === id)
    if (idx < 0) return
    const kept = s.openTabs.slice(0, idx + 1)
    const keptIds = new Set(kept.map((t) => t.id))
    s.openTabs = kept
    s.mruTabs = s.mruTabs.filter((entry) => isPinnedTab(entry) || keptIds.has(entry))
    if (!isPinnedTab(s.activeTabId) && !keptIds.has(s.activeTabId)) {
      const candidate = s.mruTabs.find((entry) => isPinnedTab(entry) || keptIds.has(entry))
      s.activeTabId = candidate ?? id
      s.mruTabs = pushMru(s.mruTabs, s.activeTabId)
    }
    nextActive = s.activeTabId
    nextOpen = s.rightSidebarOpen
    nextTabs = s.openTabs
  })
  syncPaneForTab(nextActive, nextOpen, nextTabs)
}

export function reorderRightTabs(fromIndex: number, toIndex: number): void {
  setWorkspace((s) => {
    if (fromIndex < 0 || fromIndex >= s.openTabs.length || toIndex < 0 || toIndex >= s.openTabs.length || fromIndex === toIndex) return
    const next = [...s.openTabs]
    const [moved] = next.splice(fromIndex, 1)
    if (!moved) return
    next.splice(toIndex, 0, moved)
    s.openTabs = next
  })
}

export function cycleRightTab(delta: 1 | -1): void {
  const ids = ["tasks", "files", ...workspace.openTabs.map((t) => t.id)]
  if (ids.length === 0) return
  const currentIndex = ids.indexOf(workspace.activeTabId)
  const nextIndex = currentIndex < 0 ? 0 : (currentIndex + delta + ids.length) % ids.length
  selectRightTab(ids[nextIndex]!)
}

export function toggleRightSidebar(next?: boolean): void {
  const open = next ?? !workspace.rightSidebarOpen
  setWorkspace({ rightSidebarOpen: open })
  persistRightOpen(open)
  syncPaneForTab(workspace.activeTabId, open, workspace.openTabs)
}

export function toggleRightSidebarExpanded(next?: boolean): void {
  const expanded = next ?? !workspace.rightSidebarExpanded
  setWorkspace({ rightSidebarExpanded: expanded })
}

export function setRightSidebarWidth(width: number): void {
  const clamped = clampRightWidth(width)
  setWorkspace({ rightSidebarWidth: clamped })
  persistRightWidth(clamped)
}

export function openQuickPeek(items: RightSidebarTab[], index: number): void {
  if (items.length === 0) {
    setWorkspace({ quickPeek: null })
    return
  }
  const clampedIndex = Math.max(0, Math.min(items.length - 1, index))
  setWorkspace({ quickPeek: { items: [...items], index: clampedIndex } })
}

export function closeQuickPeek(): void {
  setWorkspace({ quickPeek: null })
}

export function stepQuickPeek(delta: 1 | -1): void {
  const current = workspace.quickPeek
  if (!current || current.items.length === 0) return
  const nextIndex = (current.index + delta + current.items.length) % current.items.length
  setWorkspace({ quickPeek: { items: current.items, index: nextIndex } })
}

export const openPane = (next: Pane) => {
  if (next === "tasks") {
    selectRightTab("tasks")
  } else if (next === "make") {
    selectRightTab("files")
  } else {
    setWorkspace({ rightSidebarOpen: true })
    persistRightOpen(true)
  }
  setPane(next)
}

export const closePane = () => {
  setWorkspace({ rightSidebarOpen: false })
  persistRightOpen(false)
  setPane(null)
}

export const togglePane = (next: Pane) => {
  if (untrack(pane) === next && workspace.rightSidebarOpen) {
    closePane()
  } else {
    openPane(next)
  }
}

export const workspacePageBody = (id: string): WorkspacePageBody | undefined => activeSource.pageBody?.(id)
export const postWorkspaceTaskAsk = (task: Task): void => activeSource.postTaskAsk?.(task)
export const refreshWorkspace = (): Promise<void> => activeSource.refresh?.() ?? Promise.resolve()
export const receiveTaskUpdate = (payload: unknown): void => activeSource.onTaskEvent?.(payload)
export const receiveDeliverablePublished = (payload: unknown): void => activeSource.onDeliverableEvent?.(payload)
export const receiveWorkspaceUpdate = (payload: unknown): void => activeSource.onWorkspaceEvent?.(payload)
export const receiveArtifactUpdate = (payload: unknown): void => activeSource.onArtifactEvent?.(payload)

onDomainChange(["workspace", "files", "schedules", "tasks", "deliverables", "artifacts"], (event) => {
  activeSource.onDomainEvent?.(event)
})

export const toggleScheduleEnabled = (id: string, enabled: boolean): Promise<void> =>
  activeSource.toggleScheduleEnabled?.(id, enabled) ?? Promise.resolve()
export const createScheduleItem = (input: CreateScheduleInput): Promise<void> =>
  activeSource.createScheduleItem?.(input) ?? Promise.resolve()
export const refreshArtifactById = (id: string): Promise<void> =>
  activeSource.refreshArtifactById?.(id) ?? Promise.resolve()
export const updateArtifactThemeById = (id: string, patch: Record<string, unknown>): Promise<void> =>
  activeSource.updateArtifactThemeById?.(id, patch) ?? Promise.resolve()
export const rollbackArtifactById = (id: string, version: number): Promise<void> =>
  activeSource.rollbackArtifactById?.(id, version) ?? Promise.resolve()
export const deleteArtifactById = (id: string): Promise<void> =>
  activeSource.deleteArtifactById?.(id) ?? Promise.resolve()

/** Registers the active `WorkspaceSource` (fixture or live backend) and hydrates initial tasks & makes. */
export function registerWorkspaceSource(source: WorkspaceSource): void {
  activeSource = source
  setWorkspace({
    tasks: [...source.initialTasks()],
    makes: [...source.initialMakes()],
    changed: [...(source.changed?.() ?? [])],
    files: [...(source.files?.() ?? [])],
    workspaceFiles: [...(source.workspaceFiles?.() ?? [])],
    artifacts: [...(source.initialArtifacts?.() ?? [])],
    schedules: [...(source.initialSchedules?.() ?? [])],
  })
}

/** Solid 2 stores change through a draft: every write here goes through this. */
export const setWorkspace = (change: Partial<Workspace> | ((s: Workspace) => void)) =>
  setStore((s) => void (typeof change === "function" ? change(s) : Object.assign(s, change)))

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const later = (key: string, ms: number, run: () => void) => {
  clearTimeout(timers.get(key))
  timers.set(key, setTimeout(run, ms))
}

export const isWorking = (task: Task) => task.status === "working"
export const anyWorking = () => workspace.tasks.some(isWorking)
/** How many tasks wait on you. */
export const needsYou = () => workspace.tasks.filter((task) => task.status === "needs-input" && !workspace.leaving[task.id]).length
const patchTask = (id: string, patch: Partial<Task>) => setWorkspace((s) => void Object.assign(s.tasks.find((t) => t.id === id) ?? {}, patch))

const motionMs = (name: Parameters<typeof speed>[0]): number =>
  typeof getComputedStyle === "undefined" || typeof document === "undefined" ? 0 : speed(name)

export function openTask(id: string) {
  const task = workspace.tasks.find((t) => t.id === id)
  openRightTab({
    id: `task:${id}`,
    kind: "task",
    title: task?.title ?? "Task",
    subtitle: task?.note || undefined,
    icon: "list-checks",
    taskId: id,
  })
  setPane("tasks")
  setWorkspace({ openTask: id, taskLoading: true })
  later("task-load", motionMs("sheet") * 2, () => setWorkspace({ taskLoading: false }))
}

/** Ticking a task off: it shows done with Undo, then leaves the list unless Undo came first. */
export function checkTask(id: string) {
  if (workspace.leaving[id]) return
  setWorkspace((s) => void (s.leaving[id] = true))
  later("leave-" + id, behavior.undoMs, () => {
    if (!workspace.leaving[id]) return
    setWorkspace((s) => {
      s.tasks = s.tasks.filter((task) => task.id !== id)
      delete s.leaving[id]
    })
    activeSource.onTaskChecked?.(id)
  })
}

export function undoTask(id: string) {
  clearTimeout(timers.get("leave-" + id))
  setWorkspace((s) => void delete s.leaving[id])
}

/** A new task lands at the bottom, rises to the top as Claude picks it up, and asks what you want once it has looked. */
export function addTask(title: string, onAsk: (task: Task) => void) {
  const text = title.trim()
  if (!text) return
  const task: Task = { id: crypto.randomUUID(), title: text, status: "working", note: "", age: "now", fresh: true, made: true }
  setWorkspace((s) => {
    s.tab = "today"
    s.tasks = [...s.tasks, task]
  })
  activeSource.onTaskAdded?.(task)
  later("rise-" + task.id, motionMs("slow") + motionMs("base"), () =>
    setWorkspace((s) => void (s.tasks = [...s.tasks.filter((t) => t.id === task.id), ...s.tasks.filter((t) => t.id !== task.id)])),
  )
  later("settle-" + task.id, motionMs("slow") * 3, () => patchTask(task.id, { fresh: false }))
  if (import.meta.env.VITE_FIXTURES && !activeSource.onTaskAdded) {
    later("ask-" + task.id, behavior.taskAskMs, () => {
      if (!workspace.tasks.some((t) => t.id === task.id)) return
      const note = "Is there anything you’d like done here, or is this another test?"
      patchTask(task.id, { status: "needs-input", note })
      onAsk({ ...task, status: "needs-input", note })
    })
  }
}

export function startMake(type: MakeKind, title: string) {
  const text = title.trim()
  if (!text) return
  const startedAt = Date.now()
  const item: MakeItem = { id: crypto.randomUUID(), title: text, type, when: "now", working: true }
  setWorkspace((s) => {
    s.make = { kind: "run", type, title: text, startedAt }
    s.newMenu = false
    s.makes = [item, ...s.makes]
    s.tasks = [{ id: item.id, title: `${type}: ${text}`, status: "working", note: "", age: "now" }, ...s.tasks]
  })
  activeSource.onMakeStarted?.(item)
}

export const setMakeView = (view: MakeView) => setWorkspace({ make: view, newMenu: false })
export const setNewMenu = (open: boolean) => setWorkspace({ newMenu: open })
export function openPage(id: string) {
  const artifact = workspace.artifacts.find((a) => a.id === id)
  if (artifact) {
    openRightTab({
      id: `artifact:${artifact.id}`,
      kind: "artifact",
      title: artifact.title,
      subtitle: artifact.kind,
      icon: "sparkle",
      artifactId: artifact.id,
    })
  } else {
    const item = [...workspace.makes, ...workspace.changed].find((entry) => entry.id === id)
    openRightTab({
      id: `page:${id}`,
      kind: "artifact",
      title: item?.title ?? "Page",
      subtitle: item?.type,
      icon: "file-text",
      artifactId: id,
    })
  }
  setWorkspace({ page: id })
  setPane("page")
}

/** Back to the task list, from a run or a task's page. */
export const showTasks = () => {
  setWorkspace({ openTask: null, tab: "today" })
  selectRightTab("tasks")
}
