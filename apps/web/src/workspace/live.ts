/**
 * Live production WorkspaceSource: hydrates Tasks, Deliverables (Make/Changed), and Files over RPC
 * on connect/reconnect and applies real-time `task.updated` / `deliverable.published` announcements.
 */
import { rpc } from "~/lib/rpc"
import { setWorkspace, type MakeItem, type MakeKind, type Task, type WorkspaceChangedItem, type WorkspaceFile, type WorkspaceSource } from "~/state/workspace"
import type { FileKind, TaskStatus } from "~/state/workspace-source"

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

function fileKindOf(mime: string | undefined, name: string): FileKind {
  const m = (mime ?? "").toLowerCase()
  if (m.startsWith("image/")) return "image"
  if (m.startsWith("video/")) return "video"
  if (m === "application/pdf" || name.endsWith(".pdf")) return "pdf"
  if (m.includes("spreadsheet") || m === "text/csv" || /\.(csv|tsv|xlsx)$/i.test(name)) return "table"
  if (m.includes("json") || m.includes("javascript") || m.includes("typescript") || /\.(ts|tsx|js|jsx|py|rs|go|html|css|json)$/i.test(name)) return "code"
  if (m.startsWith("text/") || m.includes("word") || /\.(md|txt|docx)$/i.test(name)) return "doc"
  return "other"
}

function formatBytes(size: number | undefined): string {
  if (!size || size <= 0) return "0 B"
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function toWorkspaceFile(raw: ServerFile): WorkspaceFile {
  return {
    id: raw.id,
    kind: fileKindOf(raw.mime, raw.name),
    name: raw.name,
    meta: formatBytes(raw.size),
  }
}

export function createLiveWorkspaceSource(): WorkspaceSource {
  let inflight: Promise<void> | null = null

  const refresh = (): Promise<void> => {
    if (inflight) return inflight
    inflight = Promise.allSettled([
      rpc.call("task.list", { status: "all", limit: 50 }),
      rpc.call("deliverable.list", { limit: 50 }),
      rpc.call("file.list", {}),
    ])
      .then(([tasksRes, delivRes, filesRes]) => {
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
  }
}
