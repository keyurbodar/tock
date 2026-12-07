/**
 * Live production WorkspaceSource: hydrates Tasks, Deliverables (Make/Changed), and Files over RPC
 * on connect/reconnect and applies real-time `task.updated` / `deliverable.published` announcements.
 */
import { rpc } from "~/lib/rpc"
import {
  setWorkspace,
  type MakeItem,
  type MakeKind,
  type Task,
  type WorkspaceChangedItem,
  type WorkspaceFile,
  type WorkspacePathEntry,
  type WorkspaceSource,
} from "~/state/workspace"
import type { TaskStatus } from "~/state/workspace-source"
import { fileKindFromName, formatFileSize } from "~/state/workspace-tree"

interface ServerTask {
  readonly id: string
  readonly title: string
  readonly status?: string
  readonly summary?: string
  readonly description?: string
  readonly updatedAt?: number
  readonly createdAt?: number
}

interface ServerDeliverable {
  readonly id: string
  readonly title: string
  readonly kind?: string
  readonly summary?: string
  readonly updatedAt?: number
  readonly createdAt?: number
}

interface ServerFile {
  readonly id: string
  readonly name: string
  readonly mime?: string
  readonly size?: number
  readonly sessionId?: string | null
  readonly createdAt?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

function shortAge(ts: number | undefined): string {
  if (!ts || !Number.isFinite(ts)) return "now"
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60_000))
  if (mins < 1) return "now"
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

function mapTaskStatus(status: string | undefined): { status: TaskStatus; resolved?: boolean } {
  switch (status) {
    case "working":
      return { status: "working" }
    case "needs_input":
      return { status: "needs-input" }
    case "suggested_done":
    case "proposed":
      return { status: "ready" }
    case "completed":
    case "dismissed":
      return { status: "done", resolved: true }
    default:
      return { status: "idle" }
  }
}

function toTask(raw: ServerTask): Task {
  const mapped = mapTaskStatus(raw.status)
  return {
    id: raw.id,
    title: raw.title,
    status: mapped.status,
    note: (raw.summary || raw.description || "").trim(),
    age: shortAge(raw.updatedAt ?? raw.createdAt),
    ...(mapped.resolved ? { resolved: true } : {}),
  }
}

function mapMakeKind(kind: string | undefined): MakeKind {
  switch (kind) {
    case "visual":
    case "html":
      return "Web page"
    case "surface":
    case "chart":
    case "data":
      return "Data"
    case "presentation":
    case "slides":
      return "Presentation"
    case "design":
      return "Design"
    case "whiteboard":
      return "Whiteboard"
    default:
      return "Document"
  }
}

function toMakeItem(raw: ServerDeliverable): MakeItem {
  return {
    id: raw.id,
    title: raw.title,
    type: mapMakeKind(raw.kind),
    when: shortAge(raw.updatedAt ?? raw.createdAt),
  }
}

function toChangedItem(raw: ServerDeliverable): WorkspaceChangedItem {
  return {
    id: raw.id,
    title: raw.title,
    type: mapMakeKind(raw.kind),
    when: shortAge(raw.updatedAt ?? raw.createdAt),
  }
}

function toWorkspaceFile(raw: ServerFile): WorkspaceFile {
  return {
    id: raw.id,
    kind: fileKindFromName(raw.name, raw.mime),
    name: raw.name,
    meta: formatFileSize(raw.size),
    sessionId: raw.sessionId ?? null,
    size: raw.size ?? 0,
    mime: raw.mime,
    updatedAt: raw.createdAt ?? 0,
  }
}

export function createLiveWorkspaceSource(): WorkspaceSource {
  let inflight: Promise<void> | null = null
  let wsInflight: Promise<void> | null = null

  const refreshWorkspaceFiles = (): Promise<void> => {
    if (wsInflight) return wsInflight
    wsInflight = rpc
      .call("workspace.list", {})
      .then((res) => {
        if (!res || !Array.isArray(res.files)) return
        const entries: WorkspacePathEntry[] = res.files
          .filter((entry) => isRecord(entry) && typeof entry.path === "string")
          .map((entry) => ({
            path: entry.path,
            size: typeof entry.size === "number" ? entry.size : 0,
            updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
          }))
        setWorkspace((s) => {
          s.workspaceFiles = entries
        })
      })
      .catch(() => undefined)
      .finally(() => {
        wsInflight = null
      })
    return wsInflight
  }

  const refresh = (): Promise<void> => {
    if (inflight) return inflight
    inflight = Promise.allSettled([
      rpc.call("task.list", { status: "all", limit: 50 }),
      rpc.call("deliverable.list", { limit: 50 }),
      rpc.call("file.list", {}),
      rpc.call("workspace.list", {}),
    ])
      .then(([tasksRes, delivRes, filesRes, wsRes]) => {
        setWorkspace((s) => {
          if (tasksRes.status === "fulfilled" && Array.isArray(tasksRes.value)) {
            s.tasks = (tasksRes.value as ServerTask[]).filter((t) => isRecord(t) && typeof t.id === "string" && typeof t.title === "string").map(toTask)
          }
          if (delivRes.status === "fulfilled" && Array.isArray(delivRes.value)) {
            const valid = (delivRes.value as ServerDeliverable[]).filter((d) => isRecord(d) && typeof d.id === "string" && typeof d.title === "string")
            s.makes = valid.map(toMakeItem)
            s.changed = valid.map(toChangedItem)
          }
          if (filesRes.status === "fulfilled" && Array.isArray(filesRes.value)) {
            s.files = (filesRes.value as ServerFile[]).filter((f) => isRecord(f) && typeof f.id === "string" && typeof f.name === "string").map(toWorkspaceFile)
          }
          if (wsRes.status === "fulfilled" && wsRes.value && Array.isArray(wsRes.value.files)) {
            s.workspaceFiles = wsRes.value.files
              .filter((entry) => isRecord(entry) && typeof entry.path === "string")
              .map((entry) => ({
                path: entry.path,
                size: typeof entry.size === "number" ? entry.size : 0,
                updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
              }))
          }
        })
      })
      .finally(() => {
        inflight = null
      })
    return inflight
  }

  return {
    initialTasks: () => [],
    initialMakes: () => [],
    refresh,
    onTaskChecked(taskId) {
      void rpc.call("task.decide", { taskId, status: "completed" }).catch(() => undefined)
    },
    onTaskEvent(payload) {
      if (!isRecord(payload) || typeof payload.id !== "string" || typeof payload.title !== "string") return
      const next = toTask(payload as unknown as ServerTask)
      setWorkspace((s) => {
        const idx = s.tasks.findIndex((t) => t.id === next.id)
        if (idx >= 0) s.tasks[idx] = next
        else s.tasks = [next, ...s.tasks]
      })
    },
    onDeliverableEvent(payload) {
      if (!isRecord(payload) || typeof payload.id !== "string" || typeof payload.title !== "string") return
      const raw = payload as unknown as ServerDeliverable
      const make = toMakeItem(raw)
      const changed = toChangedItem(raw)
      setWorkspace((s) => {
        const mi = s.makes.findIndex((m) => m.id === make.id)
        if (mi >= 0) s.makes[mi] = make
        else s.makes = [make, ...s.makes]
        const ci = s.changed.findIndex((c) => c.id === changed.id)
        if (ci >= 0) s.changed[ci] = changed
        else s.changed = [changed, ...s.changed]
      })
    },
    onWorkspaceEvent(payload) {
      setWorkspace((s) => {
        s.workspaceVersion += 1
        if (isRecord(payload) && payload.action === "delete" && typeof payload.path === "string") {
          s.workspaceFiles = s.workspaceFiles.filter((f) => f.path !== payload.path)
          if (s.workspaceFile === payload.path) s.workspaceFile = null
        } else if (
          isRecord(payload) &&
          payload.action === "move" &&
          typeof payload.path === "string" &&
          typeof payload.toPath === "string" &&
          s.workspaceFile === payload.path
        ) {
          s.workspaceFile = payload.toPath
        }
      })
      void refreshWorkspaceFiles()
    },
  }
}
