/**
 * Live production WorkspaceSource: hydrates Tasks, Routines/Schedules, Artifacts, Deliverables (Make/Changed),
 * and Files over RPC on connect/reconnect and applies real-time `task.updated`, `deliverable.published`,
 * `artifact.updated`, and `workspace.updated` announcements.
 */
import type { ArtifactRefreshPolicy, ArtifactTheme, ArtifactThemePatch } from "@tock/protocol"
import { createDomainCoalescer, type DomainChangeEvent } from "~/lib/live-sync"
import { rpc } from "~/lib/rpc"
import {
  setWorkspace,
  workspace,
  type ArtifactSummary,
  type MakeItem,
  type MakeKind,
  type ScheduleEntry,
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
  readonly channelId?: string | null
  readonly dueAt?: number | null
  readonly priority?: "low" | "medium" | "high" | "urgent"
  readonly artifactId?: string | null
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

interface ServerRoutine {
  readonly id: string
  readonly name: string
  readonly schedule: string
  readonly scheduleType: "cron" | "interval" | "delayed" | "daily" | "rrule"
  readonly prompt: string
  readonly checkScript?: string | null
  readonly quietIfUnchanged?: boolean
  readonly enabled: boolean
  readonly channelId?: string | null
  readonly nextRunAt?: number | null
  readonly lastRunAt?: number | null
  readonly watchKind?: "script" | "url" | "mcp" | null
  readonly watchTarget?: string | null
  readonly autoDeleteOnMatch?: boolean
  readonly surfaceId?: string | null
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
    ...(raw.channelId !== undefined ? { channelId: raw.channelId } : {}),
    ...(raw.dueAt !== undefined ? { dueAt: raw.dueAt } : {}),
    ...(raw.priority !== undefined ? { priority: raw.priority } : {}),
    ...(raw.artifactId !== undefined ? { artifactId: raw.artifactId } : {}),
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

function formatHumanSchedule(schedule: string, scheduleType?: string): string {
  const trimmed = schedule.trim()
  if (!trimmed) return "Scheduled"
  if (scheduleType === "daily") return `Daily at ${trimmed}`
  if (scheduleType === "interval") {
    const secs = Number(trimmed)
    if (Number.isFinite(secs) && secs > 0) {
      if (secs < 60) return `Every ${secs}s`
      if (secs < 3600) return `Every ${Math.round(secs / 60)}m`
      return `Every ${Math.round(secs / 3600)}h`
    }
  }
  if (scheduleType === "delayed") return `In ${trimmed}s`
  return trimmed
}

function toScheduleEntry(raw: ServerRoutine): ScheduleEntry {
  return {
    id: raw.id,
    name: raw.name,
    cron: raw.schedule,
    schedule: raw.schedule,
    scheduleType: raw.scheduleType,
    humanSchedule: formatHumanSchedule(raw.schedule, raw.scheduleType),
    channelId: raw.channelId ?? null,
    nextRunAt: typeof raw.nextRunAt === "number" ? raw.nextRunAt : null,
    enabled: Boolean(raw.enabled),
    prompt: raw.prompt,
  }
}

const VALID_REFRESH_POLICIES: ReadonlySet<string> = new Set(["on-visit", "5m", "1h", "1d", "1w", "manual"])

function toArtifactSummary(raw: Record<string, unknown>): ArtifactSummary | null {
  if (typeof raw.id !== "string" || typeof raw.title !== "string") return null
  const policy = typeof raw.refreshPolicy === "string" && VALID_REFRESH_POLICIES.has(raw.refreshPolicy)
    ? (raw.refreshPolicy as ArtifactRefreshPolicy)
    : "on-visit"
  const theme: ArtifactTheme = isRecord(raw.theme) && typeof raw.theme.palette === "string"
    ? (raw.theme as unknown as ArtifactTheme)
    : { palette: "sunset" }
  return {
    id: raw.id,
    slug: typeof raw.slug === "string" ? raw.slug : raw.id,
    title: raw.title,
    kind: typeof raw.kind === "string" ? raw.kind : "document",
    format: typeof raw.format === "string" ? raw.format : "html",
    channelId: typeof raw.channelId === "string" ? raw.channelId : null,
    publishedVersion: typeof raw.publishedVersion === "number" ? raw.publishedVersion : 0,
    activeDraftId: typeof raw.activeDraftId === "string" ? raw.activeDraftId : null,
    theme,
    manifest: isRecord(raw.manifest) ? raw.manifest : {},
    provenance: isRecord(raw.provenance) ? raw.provenance : {},
    refreshPolicy: policy,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : 0,
    lastRefreshedAt: typeof raw.lastRefreshedAt === "number" ? raw.lastRefreshedAt : null,
  }
}

function unwrapArray(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value
  if (isRecord(value) && Array.isArray(value[key])) return value[key] as unknown[]
  return []
}

function upsertArtifactInStore(artifact: ArtifactSummary): void {
  setWorkspace((s) => {
    const idx = s.artifacts.findIndex((a) => a.id === artifact.id)
    if (idx >= 0) s.artifacts[idx] = artifact
    else s.artifacts = [artifact, ...s.artifacts]
  })
}

export function createLiveWorkspaceSource(): WorkspaceSource {
  const routinesById = new Map<string, ServerRoutine>()

  const refreshWorkspaceFiles = createDomainCoalescer(async () => {
    try {
      const res = await rpc.call("workspace.list", {})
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
    } catch {
      // Best-effort refresh; keep current workspace files.
    }
  })

  const refreshStoredFiles = createDomainCoalescer(async () => {
    try {
      const res = await rpc.call("file.list", {})
      if (!Array.isArray(res)) return
      setWorkspace((s) => {
        s.files = (res as ServerFile[])
          .filter((f) => isRecord(f) && typeof f.id === "string" && typeof f.name === "string")
          .map(toWorkspaceFile)
      })
    } catch {
      // Best-effort refresh; keep current stored files.
    }
  })

  const refreshSchedules = createDomainCoalescer(async () => {
    try {
      const res = await rpc.call("routine.list", {})
      const list = unwrapArray(res, "routines")
      setWorkspace((s) => {
        routinesById.clear()
        const entries: ScheduleEntry[] = []
        for (const item of list) {
          if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string") continue
          const routine = item as unknown as ServerRoutine
          routinesById.set(routine.id, routine)
          entries.push(toScheduleEntry(routine))
        }
        s.schedules = entries
      })
    } catch {
      // Best-effort refresh; keep current schedules.
    }
  })

  const refreshTasks = createDomainCoalescer(async () => {
    try {
      const res = await rpc.call("task.list", { status: "all", limit: 50 })
      const list = unwrapArray(res, "tasks")
      setWorkspace((s) => {
        s.tasks = (list as ServerTask[])
          .filter((t) => isRecord(t) && typeof t.id === "string" && typeof t.title === "string")
          .map(toTask)
      })
    } catch {
      // Best-effort refresh; keep current tasks.
    }
  })

  const refreshDeliverables = createDomainCoalescer(async () => {
    try {
      const res = await rpc.call("deliverable.list", { limit: 50 })
      const valid = (unwrapArray(res, "deliverables") as ServerDeliverable[]).filter(
        (d) => isRecord(d) && typeof d.id === "string" && typeof d.title === "string",
      )
      setWorkspace((s) => {
        s.makes = valid.map(toMakeItem)
        s.changed = valid.map(toChangedItem)
      })
    } catch {
      // Best-effort refresh; keep current deliverables.
    }
  })

  const refreshArtifacts = createDomainCoalescer(async () => {
    try {
      const res = await rpc.call("artifact.list", {})
      if (!res || !Array.isArray(res.artifacts)) return
      const summaries: ArtifactSummary[] = []
      for (const item of res.artifacts) {
        if (!isRecord(item)) continue
        const summary = toArtifactSummary(item)
        if (summary) summaries.push(summary)
      }
      setWorkspace((s) => {
        s.artifacts = summaries
      })
    } catch {
      // Best-effort refresh; keep current artifacts.
    }
  })

  const runRefreshOnce = async (): Promise<void> => {
    const [tasksRes, routinesRes, artifactsRes, delivRes, filesRes, wsRes] = await Promise.allSettled([
      rpc.call("task.list", { status: "all", limit: 50 }),
      rpc.call("routine.list", {}),
      rpc.call("artifact.list", {}),
      rpc.call("deliverable.list", { limit: 50 }),
      rpc.call("file.list", {}),
      rpc.call("workspace.list", {}),
    ])
    setWorkspace((s) => {
      if (tasksRes.status === "fulfilled") {
        const list = unwrapArray(tasksRes.value, "tasks")
        s.tasks = (list as ServerTask[])
          .filter((t) => isRecord(t) && typeof t.id === "string" && typeof t.title === "string")
          .map(toTask)
      }
      if (routinesRes.status === "fulfilled") {
        const list = unwrapArray(routinesRes.value, "routines")
        routinesById.clear()
        const entries: ScheduleEntry[] = []
        for (const item of list) {
          if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string") continue
          const routine = item as unknown as ServerRoutine
          routinesById.set(routine.id, routine)
          entries.push(toScheduleEntry(routine))
        }
        s.schedules = entries
      }
      if (artifactsRes.status === "fulfilled" && artifactsRes.value && Array.isArray(artifactsRes.value.artifacts)) {
        const summaries: ArtifactSummary[] = []
        for (const item of artifactsRes.value.artifacts) {
          if (!isRecord(item)) continue
          const summary = toArtifactSummary(item)
          if (summary) summaries.push(summary)
        }
        s.artifacts = summaries
      }
      if (delivRes.status === "fulfilled") {
        const valid = (unwrapArray(delivRes.value, "deliverables") as ServerDeliverable[]).filter(
          (d) => isRecord(d) && typeof d.id === "string" && typeof d.title === "string",
        )
        s.makes = valid.map(toMakeItem)
        s.changed = valid.map(toChangedItem)
      }
      if (filesRes.status === "fulfilled" && Array.isArray(filesRes.value)) {
        s.files = (filesRes.value as ServerFile[])
          .filter((f) => isRecord(f) && typeof f.id === "string" && typeof f.name === "string")
          .map(toWorkspaceFile)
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
  }

  const refresh = createDomainCoalescer(runRefreshOnce)

  const handleDomainEvent = (event: DomainChangeEvent): void => {
    // Legacy rich events already run through onTaskEvent / onDeliverableEvent / onWorkspaceEvent / onArtifactEvent.
    if (event.sourceEvent !== "domain.changed") return
    switch (event.domain) {
      case "workspace":
        if (event.action === "delete" && event.id) {
          const deletedPath = event.id
          setWorkspace((s) => {
            s.workspaceFiles = s.workspaceFiles.filter((f) => f.path !== deletedPath)
          })
        }
        void refreshWorkspaceFiles()
        return
      case "files":
        if (event.action === "delete" && event.id) {
          const deletedId = event.id
          setWorkspace((s) => {
            s.files = s.files.filter((f) => f.id !== deletedId)
          })
        }
        void refreshStoredFiles()
        return
      case "schedules":
        if (event.action === "delete" && event.id) {
          const deletedId = event.id
          routinesById.delete(deletedId)
          setWorkspace((s) => {
            s.schedules = s.schedules.filter((entry) => entry.id !== deletedId)
          })
        }
        void refreshSchedules()
        return
      case "tasks":
        if (event.action === "delete" && event.id) {
          const deletedId = event.id
          setWorkspace((s) => {
            s.tasks = s.tasks.filter((t) => t.id !== deletedId)
          })
        }
        void refreshTasks()
        return
      case "deliverables":
        if (event.action === "delete" && event.id) {
          const deletedId = event.id
          setWorkspace((s) => {
            s.makes = s.makes.filter((m) => m.id !== deletedId)
            s.changed = s.changed.filter((c) => c.id !== deletedId)
          })
        }
        void refreshDeliverables()
        return
      case "artifacts":
        if (event.action === "delete" && event.id) {
          const deletedId = event.id
          setWorkspace((s) => {
            s.artifacts = s.artifacts.filter((a) => a.id !== deletedId)
          })
          return
        }
        if (event.id) {
          const artifactId = event.id
          void rpc
            .call("artifact.get", { artifactId })
            .then((res) => {
              if (res && isRecord(res.artifact)) {
                const summary = toArtifactSummary(res.artifact as unknown as Record<string, unknown>)
                if (summary) {
                  upsertArtifactInStore(summary)
                  return
                }
              }
              return refreshArtifacts()
            })
            .catch(() => refreshArtifacts())
          return
        }
        void refreshArtifacts()
        return
      default:
        return
    }
  }

  return {
    initialTasks: () => [],
    initialMakes: () => [],
    initialArtifacts: () => [],
    initialSchedules: () => [],
    refresh,
    onTaskAdded(task) {
      const text = task.title.trim()
      if (!text) return
      void rpc
        .call("chat.send", {
          ...(task.channelId ? { sessionId: task.channelId } : {}),
          text,
          operationId: crypto.randomUUID(),
        })
        .then(
          () => {
            setWorkspace((s) => {
              const idx = s.tasks.findIndex((t) => t.id === task.id)
              if (idx >= 0 && !s.tasks[idx]!.note) {
                s.tasks[idx] = { ...s.tasks[idx]!, note: "Sent to chat" }
              }
            })
          },
          () => {
            setWorkspace((s) => {
              const idx = s.tasks.findIndex((t) => t.id === task.id)
              if (idx >= 0) {
                s.tasks[idx] = { ...s.tasks[idx]!, status: "idle", note: "Couldn’t send to chat" }
              }
            })
          },
        )
    },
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
      if (isRecord(payload) && payload.action === "delete" && typeof payload.path === "string") {
        const deletedPath = payload.path
        setWorkspace((s) => {
          s.workspaceFiles = s.workspaceFiles.filter((f) => f.path !== deletedPath)
        })
      }
      void refreshWorkspaceFiles()
    },
    onDomainEvent: handleDomainEvent,
    onArtifactEvent(payload) {
      if (!isRecord(payload)) return
      const artifactId = typeof payload.artifactId === "string" ? payload.artifactId : null
      const action = typeof payload.action === "string" ? payload.action : null
      if (action === "delete") {
        if (!artifactId) return
        setWorkspace((s) => {
          s.artifacts = s.artifacts.filter((a) => a.id !== artifactId)
        })
        return
      }
      if (isRecord(payload.artifact)) {
        const summary = toArtifactSummary(payload.artifact)
        if (summary) {
          upsertArtifactInStore(summary)
          return
        }
      }
      if (!artifactId) return
      const existingIdx = workspace.artifacts.findIndex((a) => a.id === artifactId)
      if (existingIdx >= 0 && typeof payload.publishedVersion === "number") {
        const publishedVersion = payload.publishedVersion
        setWorkspace((s) => {
          const idx = s.artifacts.findIndex((a) => a.id === artifactId)
          if (idx >= 0) {
            s.artifacts[idx] = { ...s.artifacts[idx]!, publishedVersion, updatedAt: Date.now() }
          }
        })
        return
      }
      void rpc
        .call("artifact.get", { artifactId })
        .then((res) => {
          if (res && isRecord(res.artifact)) {
            const summary = toArtifactSummary(res.artifact as unknown as Record<string, unknown>)
            if (summary) {
              upsertArtifactInStore(summary)
              return
            }
          }
          return refresh()
        })
        .catch(() => refresh())
    },
    async toggleScheduleEnabled(id, enabled) {
      const existing = routinesById.get(id)
      const schedule = workspace.schedules.find((entry) => entry.id === id)
      const name = (existing?.name ?? schedule?.name ?? "").trim()
      const cron = (existing?.schedule ?? schedule?.cron ?? "").trim()
      const prompt = (existing?.prompt ?? schedule?.prompt ?? "").trim()
      if (!name || !cron || !prompt) return
      const prevEnabled = schedule?.enabled ?? existing?.enabled ?? !enabled
      setWorkspace((s) => {
        const idx = s.schedules.findIndex((entry) => entry.id === id)
        if (idx >= 0) s.schedules[idx] = { ...s.schedules[idx]!, enabled }
      })
      try {
        const res = await rpc.call("routine.upsert", {
          routine: {
            id,
            name,
            schedule: cron,
            scheduleType: existing?.scheduleType ?? schedule?.scheduleType ?? "cron",
            prompt,
            checkScript: existing?.checkScript ?? null,
            quietIfUnchanged: existing?.quietIfUnchanged ?? false,
            enabled,
            channelId: existing?.channelId ?? schedule?.channelId ?? null,
            ...(existing?.watchKind !== undefined ? { watchKind: existing.watchKind } : {}),
            ...(existing?.watchTarget !== undefined ? { watchTarget: existing.watchTarget } : {}),
            ...(existing?.autoDeleteOnMatch !== undefined ? { autoDeleteOnMatch: existing.autoDeleteOnMatch } : {}),
            ...(existing?.surfaceId !== undefined ? { surfaceId: existing.surfaceId } : {}),
          },
        })
        if (isRecord(res) && typeof res.id === "string" && typeof res.name === "string") {
          const updated = res as unknown as ServerRoutine
          routinesById.set(updated.id, updated)
          const mapped = toScheduleEntry(updated)
          setWorkspace((s) => {
            const idx = s.schedules.findIndex((entry) => entry.id === mapped.id)
            if (idx >= 0) s.schedules[idx] = mapped
            else s.schedules = [mapped, ...s.schedules]
          })
        }
      } catch (err) {
        setWorkspace((s) => {
          const idx = s.schedules.findIndex((entry) => entry.id === id)
          if (idx >= 0) s.schedules[idx] = { ...s.schedules[idx]!, enabled: prevEnabled }
        })
        throw err
      }
    },
    async createScheduleItem(input) {
      const name = input.name.trim()
      const schedule = (input.cron ?? input.schedule ?? "").trim()
      const scheduleType = input.scheduleType ?? "cron"
      const prompt = input.prompt.trim()
      if (!name || !schedule || !prompt) return
      const res = await rpc.call("routine.upsert", {
        routine: {
          name,
          schedule,
          scheduleType,
          prompt,
          checkScript: null,
          quietIfUnchanged: false,
          enabled: true,
          channelId: input.channelId ?? null,
        },
      })
      if (isRecord(res) && typeof res.id === "string" && typeof res.name === "string") {
        const created = res as unknown as ServerRoutine
        routinesById.set(created.id, created)
        const mapped = toScheduleEntry(created)
        setWorkspace((s) => {
          const idx = s.schedules.findIndex((entry) => entry.id === mapped.id)
          if (idx >= 0) s.schedules[idx] = mapped
          else s.schedules = [mapped, ...s.schedules]
        })
      }
    },
    async refreshArtifactById(id) {
      const res = await rpc.call("artifact.refresh", { artifactId: id })
      setWorkspace((s) => {
        const idx = s.artifacts.findIndex((a) => a.id === id)
        if (idx >= 0) {
          s.artifacts[idx] = {
            ...s.artifacts[idx]!,
            publishedVersion: res.version,
            lastRefreshedAt: res.refreshedAt,
            updatedAt: res.refreshedAt,
          }
        }
      })
    },
    async updateArtifactThemeById(id, patch) {
      const res = await rpc.call("artifact.theme.update", {
        artifactId: id,
        theme: patch as ArtifactThemePatch,
      })
      const summary = toArtifactSummary(res.artifact as unknown as Record<string, unknown>)
      if (summary) upsertArtifactInStore(summary)
    },
    async rollbackArtifactById(id, version) {
      const res = await rpc.call("artifact.rollback", { artifactId: id, version })
      const summary = toArtifactSummary(res.artifact as unknown as Record<string, unknown>)
      if (summary) upsertArtifactInStore(summary)
    },
    async deleteArtifactById(id) {
      const res = await rpc.call("artifact.delete", { artifactId: id })
      if (res.deleted) {
        setWorkspace((s) => {
          s.artifacts = s.artifacts.filter((a) => a.id !== id)
        })
      }
    },
  }
}
