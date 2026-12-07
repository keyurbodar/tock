import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type {
  ArtifactRecord,
  ArtifactRefreshPolicy,
  ArtifactTheme,
  ArtifactThemePatch,
  ArtifactVersion,
  ThreadRow,
} from "@tock/protocol"
import { rpc } from "~/lib/rpc"
import type {
  ArtifactSummary,
  CreateScheduleInput,
  DeliverableSummary,
  ScheduleEntry,
  Task,
  TaskStatus,
  WorkspaceFile,
  WorkspacePathEntry,
} from "./workspace-source"
import { fileKindFromName, formatFileSize } from "./workspace-tree"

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
  readonly channelId?: string | null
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

export interface ServerRoutine {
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

function unwrapArray(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value
  if (isRecord(value) && Array.isArray(value[key])) return value[key] as unknown[]
  return []
}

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

const VALID_REFRESH_POLICIES: ReadonlySet<string> = new Set([
  "on-visit",
  "5m",
  "1h",
  "1d",
  "1w",
  "manual",
])

function toArtifactSummary(raw: Record<string, unknown>): ArtifactSummary | null {
  if (typeof raw.id !== "string" || typeof raw.title !== "string") return null
  const policy =
    typeof raw.refreshPolicy === "string" && VALID_REFRESH_POLICIES.has(raw.refreshPolicy)
      ? (raw.refreshPolicy as ArtifactRefreshPolicy)
      : "on-visit"
  const theme: ArtifactTheme =
    isRecord(raw.theme) && typeof raw.theme.palette === "string"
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

/**
 * Canonical TanStack Query keys — first segment ALWAYS matches `SyncDomain`
 * so `live-sync.ts` invalidates the exact right queries on `domain.changed`.
 */
export const queryKeys = {
  tasks: ["tasks"] as const,
  schedules: ["schedules"] as const,
  artifacts: ["artifacts"] as const,
  artifactDetail: (id: string) => ["artifacts", "detail", id] as const,
  artifactVersions: (id: string) => ["artifacts", "versions", id] as const,
  deliverables: ["deliverables"] as const,
  files: ["files"] as const,
  workspaceFiles: ["workspace", "list"] as const,
  workspaceRead: (path: string) => ["workspace", "read", path] as const,
  skills: ["skills"] as const,
  threadSearch: (query: string) => ["threads", "search", query] as const,
} as const

export function useTasksQuery() {
  return useQuery({
    queryKey: queryKeys.tasks,
    queryFn: async (): Promise<readonly Task[]> => {
      const res = await rpc.call("task.list", { status: "all", limit: 50 })
      const list = unwrapArray(res, "tasks") as ServerTask[]
      return list
        .filter((t) => isRecord(t) && typeof t.id === "string" && typeof t.title === "string")
        .map(toTask)
    },
  })
}

export function useSchedulesQuery() {
  return useQuery({
    queryKey: queryKeys.schedules,
    queryFn: async (): Promise<{
      readonly entries: readonly ScheduleEntry[]
      readonly byId: ReadonlyMap<string, ServerRoutine>
    }> => {
      const res = await rpc.call("routine.list", {})
      const list = unwrapArray(res, "routines")
      const byId = new Map<string, ServerRoutine>()
      const entries: ScheduleEntry[] = []
      for (const item of list) {
        if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string") continue
        const routine = item as unknown as ServerRoutine
        byId.set(routine.id, routine)
        entries.push(toScheduleEntry(routine))
      }
      return { entries, byId }
    },
  })
}

export function useArtifactsQuery() {
  return useQuery({
    queryKey: queryKeys.artifacts,
    queryFn: async (): Promise<readonly ArtifactSummary[]> => {
      const res = await rpc.call("artifact.list", {})
      if (!res || !Array.isArray(res.artifacts)) return []
      const summaries: ArtifactSummary[] = []
      for (const item of res.artifacts) {
        if (!isRecord(item)) continue
        const summary = toArtifactSummary(item)
        if (summary) summaries.push(summary)
      }
      return summaries
    },
  })
}

export function useArtifactDetailQuery(artifactId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.artifactDetail(artifactId ?? ""),
    enabled: Boolean(artifactId),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<ArtifactRecord | null> => {
      const res = await rpc.call("artifact.get", { artifactId: artifactId! })
      return res.artifact ?? null
    },
  })
}

export function useArtifactVersionsQuery(artifactId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.artifactVersions(artifactId ?? ""),
    enabled: Boolean(artifactId),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<readonly ArtifactVersion[]> => {
      const res = await rpc.call("artifact.versions", { artifactId: artifactId! })
      return [...res.versions].sort((a, b) => b.version - a.version)
    },
  })
}

export function useDeliverablesQuery() {
  return useQuery({
    queryKey: queryKeys.deliverables,
    queryFn: async (): Promise<readonly DeliverableSummary[]> => {
      const res = await rpc.call("deliverable.list", { limit: 50 })
      const valid = (unwrapArray(res, "deliverables") as ServerDeliverable[]).filter(
        (d) => isRecord(d) && typeof d.id === "string" && typeof d.title === "string",
      )
      return valid.map((raw) => ({
        id: raw.id,
        title: raw.title,
        kind: raw.kind ?? "workspace",
        when: shortAge(raw.updatedAt ?? raw.createdAt),
        summary: raw.summary ?? "",
        channelId: raw.channelId ?? null,
      }))
    },
  })
}

export function useStoredFilesQuery() {
  return useQuery({
    queryKey: queryKeys.files,
    queryFn: async (): Promise<readonly WorkspaceFile[]> => {
      const res = await rpc.call("file.list", {})
      if (!Array.isArray(res)) return []
      return (res as ServerFile[])
        .filter((f) => isRecord(f) && typeof f.id === "string" && typeof f.name === "string")
        .map(toWorkspaceFile)
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    },
  })
}

export function useWorkspaceFilesQuery() {
  return useQuery({
    queryKey: queryKeys.workspaceFiles,
    queryFn: async (): Promise<readonly WorkspacePathEntry[]> => {
      const res = await rpc.call("workspace.list", {})
      if (!res || !Array.isArray(res.files)) return []
      return res.files
        .filter((entry) => isRecord(entry) && typeof entry.path === "string")
        .map((entry) => ({
          path: entry.path,
          size: typeof entry.size === "number" ? entry.size : 0,
          updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
        }))
    },
  })
}

export function useWorkspaceFileQuery(path: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.workspaceRead(path ?? ""),
    enabled: Boolean(path),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<string | null> => {
      const res = await rpc.call("workspace.read", { path: path! })
      return res.content ?? null
    },
  })
}

export function useSkillsQuery() {
  return useQuery({
    queryKey: queryKeys.skills,
    queryFn: async (): Promise<readonly { readonly name: string; readonly description: string }[]> => {
      const res = await rpc.call("skill.list", {})
      if (!Array.isArray(res)) return []
      return res
        .filter((s): s is { name: string; description?: string } => isRecord(s) && typeof s.name === "string")
        .map((s) => ({ name: s.name, description: typeof s.description === "string" ? s.description : "" }))
    },
  })
}

export function useSessionSearchQuery(query: string, enabled: boolean) {
  const needle = query.trim().toLowerCase()
  return useQuery({
    queryKey: queryKeys.threadSearch(needle),
    enabled: enabled && needle.length > 0,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<readonly ThreadRow[]> => {
      const res = await rpc.call("session.search", { query: needle, limit: 20 })
      return res.threads
    },
  })
}

export function useDecideTaskMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ taskId, status }: { taskId: string; status: "completed" | "dismissed" | "to_do" }) =>
      rpc.call("task.decide", { taskId, status }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.tasks }),
  })
}

export function useToggleScheduleMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const current = qc.getQueryData<{ entries: readonly ScheduleEntry[]; byId: ReadonlyMap<string, ServerRoutine> }>(
        queryKeys.schedules,
      )
      const existing = current?.byId.get(id)
      const entry = current?.entries.find((s) => s.id === id)
      const name = (existing?.name ?? entry?.name ?? "").trim()
      const schedule = (existing?.schedule ?? entry?.schedule ?? "").trim()
      const prompt = (existing?.prompt ?? entry?.prompt ?? "").trim()
      if (!name || !schedule || !prompt) throw new Error("Schedule metadata unavailable")
      return rpc.call("routine.upsert", {
        routine: {
          id,
          name,
          schedule,
          scheduleType: existing?.scheduleType ?? entry?.scheduleType ?? "cron",
          prompt,
          checkScript: existing?.checkScript ?? null,
          quietIfUnchanged: existing?.quietIfUnchanged ?? false,
          enabled,
          channelId: existing?.channelId ?? entry?.channelId ?? null,
        },
      })
    },
    onMutate: async ({ id, enabled }) => {
      await qc.cancelQueries({ queryKey: queryKeys.schedules })
      const prev = qc.getQueryData<{ entries: readonly ScheduleEntry[]; byId: ReadonlyMap<string, ServerRoutine> }>(
        queryKeys.schedules,
      )
      if (prev) {
        qc.setQueryData(queryKeys.schedules, {
          byId: prev.byId,
          entries: prev.entries.map((entry) => (entry.id === id ? { ...entry, enabled } : entry)),
        })
      }
      return { prev }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(queryKeys.schedules, ctx.prev)
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: queryKeys.schedules }),
  })
}

export function useCreateScheduleMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateScheduleInput) =>
      rpc.call("routine.upsert", {
        routine: {
          name: input.name.trim(),
          schedule: (input.cron ?? input.schedule ?? "").trim(),
          scheduleType: input.scheduleType ?? "cron",
          prompt: input.prompt.trim(),
          checkScript: null,
          quietIfUnchanged: false,
          enabled: true,
          channelId: input.channelId ?? null,
        },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.schedules }),
  })
}

export function useDeleteScheduleMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (routineId: string) => rpc.call("routine.delete", { routineId }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.schedules }),
  })
}

export function useRefreshArtifactMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (artifactId: string) => rpc.call("artifact.refresh", { artifactId }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.artifacts }),
  })
}

export function useUpdateArtifactThemeMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ artifactId, theme }: { artifactId: string; theme: ArtifactThemePatch }) =>
      rpc.call("artifact.theme.update", { artifactId, theme }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.artifacts }),
  })
}

export function useRollbackArtifactMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ artifactId, version }: { artifactId: string; version: number }) =>
      rpc.call("artifact.rollback", { artifactId, version }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.artifacts }),
  })
}

export function useDeleteArtifactMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (artifactId: string) => rpc.call("artifact.delete", { artifactId }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.artifacts }),
  })
}
