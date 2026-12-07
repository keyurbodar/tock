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
  type MakeItem,
  type MakeKind,
  type Task,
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
  type MakeItem,
  type MakeKind,
  type Task,
  type WorkspaceChangedItem,
  type WorkspaceFile,
  type WorkspacePageBody,
  type WorkspacePathEntry,
  type WorkspaceSource,
}
import { speed } from "~/lib/motion"
import { behavior } from "~/lib/behavior"

export type Pane = "tasks" | "make" | "sessions" | "file" | "page"
export type TaskTab = "today" | "all" | "scheduled"
export type MakeView =
  | { kind: "home" }
  | { kind: "compose"; type: MakeKind; title?: string; draft: string }
  | { kind: "run"; type: MakeKind; title: string; startedAt: number }

const OPEN_KEY = "tock.sidebar.open"
const [sidebarOpen, setSidebarOpen] = createSignal(typeof localStorage !== "undefined" ? localStorage.getItem(OPEN_KEY) !== "0" : true)
export { sidebarOpen }

export const toggleSidebar = (next = !untrack(sidebarOpen)) => {
  setSidebarOpen(next)
  try {
    localStorage.setItem(OPEN_KEY, next ? "1" : "0")
  } catch {}
  requestAnimationFrame(() => document.querySelector<HTMLElement>(next ? "[data-sidebar-close]" : "[data-chat-header-start] > button")?.focus({ preventScroll: true }))
}

const [pane, setPane] = createSignal<Pane | null>("tasks")
export { pane }
export const togglePane = (next: Pane) => setPane((open) => (open === next ? null : next))
export const openPane = (next: Pane) => setPane(next)
export const closePane = () => setPane(null)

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
  file: string | null
  workspaceFile: string | null
  page: string | null
  changed: WorkspaceChangedItem[]
  files: WorkspaceFile[]
  workspaceFiles: WorkspacePathEntry[]
  workspaceVersion: number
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
  file: null,
  workspaceFile: null,
  page: null,
  changed: [...(activeSource.changed?.() ?? [])],
  files: [...(activeSource.files?.() ?? [])],
  workspaceFiles: [...(activeSource.workspaceFiles?.() ?? [])],
  workspaceVersion: 0,
})
export { workspace }

export const workspacePageBody = (id: string): WorkspacePageBody | undefined => activeSource.pageBody?.(id)
export const postWorkspaceTaskAsk = (task: Task): void => activeSource.postTaskAsk?.(task)
export const refreshWorkspace = (): Promise<void> => activeSource.refresh?.() ?? Promise.resolve()
export const receiveTaskUpdate = (payload: unknown): void => activeSource.onTaskEvent?.(payload)
export const receiveDeliverablePublished = (payload: unknown): void => activeSource.onDeliverableEvent?.(payload)
export const receiveWorkspaceUpdate = (payload: unknown): void => activeSource.onWorkspaceEvent?.(payload)

/** Registers the active `WorkspaceSource` (fixture or live backend) and hydrates initial tasks & makes. */
export function registerWorkspaceSource(source: WorkspaceSource): void {
  activeSource = source
  setWorkspace({
    tasks: [...source.initialTasks()],
    makes: [...source.initialMakes()],
    changed: [...(source.changed?.() ?? [])],
    files: [...(source.files?.() ?? [])],
    workspaceFiles: [...(source.workspaceFiles?.() ?? [])],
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

export function openTask(id: string) {
  setPane("tasks")
  setWorkspace({ openTask: id, taskLoading: true })
  later("task-load", speed("sheet") * 2, () => setWorkspace({ taskLoading: false }))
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
  later("rise-" + task.id, speed("slow") + speed("base"), () =>
    setWorkspace((s) => void (s.tasks = [...s.tasks.filter((t) => t.id === task.id), ...s.tasks.filter((t) => t.id !== task.id)])),
  )
  later("settle-" + task.id, speed("slow") * 3, () => patchTask(task.id, { fresh: false }))
  later("ask-" + task.id, behavior.taskAskMs, () => {
    if (!workspace.tasks.some((t) => t.id === task.id)) return
    const note = "Is there anything you’d like done here, or is this another test?"
    patchTask(task.id, { status: "needs-input", note })
    onAsk({ ...task, status: "needs-input", note })
  })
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
export const openFile = (id: string) => (setWorkspace({ file: id, workspaceFile: null }), setPane("file"))
export const openWorkspaceFile = (path: string) => (setWorkspace({ workspaceFile: path, file: null }), setPane("file"))
export const openFilesBrowser = () => (setWorkspace({ file: null, workspaceFile: null }), setPane("file"))
export const openPage = (id: string) => (setWorkspace({ page: id }), setPane("page"))

/** Back to the task list, from a run or a task's page. */
export const showTasks = () => (setWorkspace({ openTask: null, tab: "today" }), setPane("tasks"))
