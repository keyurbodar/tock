import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type {
  ArtifactRefreshPolicy,
  ArtifactTheme,
  SubagentRecord,
  ThreadRow,
  WorkspaceFolderEntry,
} from "@tock/protocol"
import { rpc } from "~/lib/rpc"
import type {
  ArtifactSummary,
  WorkspaceFile,
  WorkspacePathEntry,
} from "./workspace-source"
import { fileKindFromName, formatFileSize } from "./workspace-tree"

interface ServerFile {
  readonly id: string
  readonly name: string
  readonly mime?: string
  readonly size?: number
  readonly sessionId?: string | null
  readonly createdAt?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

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
  artifacts: ["artifacts"] as const,
  files: ["files"] as const,
  workspaceFiles: ["workspace", "list"] as const,
  skills: ["skills"] as const,
  threadSearch: (query: string) => ["threads", "search", query] as const,
  subagents: (parentThreadId?: string, childThreadId?: string) =>
    ["subagents", parentThreadId ?? "", childThreadId ?? ""] as const,
} as const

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

export interface WorkspaceTreeData {
  readonly files: readonly WorkspacePathEntry[]
  readonly folders: readonly WorkspaceFolderEntry[]
}

export function useWorkspaceTreeDataQuery() {
  return useQuery({
    queryKey: queryKeys.workspaceFiles,
    queryFn: async (): Promise<WorkspaceTreeData> => {
      const res = await rpc.call("workspace.list", {})
      const files: WorkspacePathEntry[] =
        res && Array.isArray(res.files)
          ? res.files
              .filter((entry) => isRecord(entry) && typeof entry.path === "string")
              .map((entry) => ({
                path: entry.path,
                size: typeof entry.size === "number" ? entry.size : 0,
                updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
              }))
          : []
      const folders: WorkspaceFolderEntry[] =
        res && Array.isArray(res.folders)
          ? res.folders
              .filter((entry) => isRecord(entry) && typeof entry.path === "string")
              .map((entry) => ({
                path: entry.path,
                createdAt: typeof entry.createdAt === "number" ? entry.createdAt : 0,
              }))
          : []
      return { files, folders }
    },
  })
}

export function useWorkspaceFilesQuery() {
  return useQuery({
    queryKey: queryKeys.workspaceFiles,
    queryFn: async (): Promise<WorkspaceTreeData> => {
      const res = await rpc.call("workspace.list", {})
      const files: WorkspacePathEntry[] =
        res && Array.isArray(res.files)
          ? res.files
              .filter((entry) => isRecord(entry) && typeof entry.path === "string")
              .map((entry) => ({
                path: entry.path,
                size: typeof entry.size === "number" ? entry.size : 0,
                updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
              }))
          : []
      const folders: WorkspaceFolderEntry[] =
        res && Array.isArray(res.folders)
          ? res.folders
              .filter((entry) => isRecord(entry) && typeof entry.path === "string")
              .map((entry) => ({
                path: entry.path,
                createdAt: typeof entry.createdAt === "number" ? entry.createdAt : 0,
              }))
          : []
      return { files, folders }
    },
    select: (data): readonly WorkspacePathEntry[] => data.files,
  })
}

export function useWorkspaceWriteMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly path: string; readonly content: string }) =>
      rpc.call("workspace.write", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.workspaceFiles })
    },
  })
}

export function useWorkspaceMoveMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly fromPath: string; readonly toPath: string }) =>
      rpc.call("workspace.move", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.workspaceFiles })
    },
  })
}

export function useWorkspaceMkdirMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly path: string }) => rpc.call("workspace.mkdir", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.workspaceFiles })
    },
  })
}

export function useWorkspaceDeleteMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly path: string; readonly recursive?: boolean }) =>
      rpc.call("workspace.delete", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.workspaceFiles })
    },
  })
}

export function useDeleteStoredFileMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly fileId: string }) => rpc.call("file.delete", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.files })
    },
  })
}

export function useSubagentListQuery(
  input: { readonly parentThreadId?: string; readonly childThreadId?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.subagents(input.parentThreadId, input.childThreadId),
    enabled: enabled && Boolean(input.parentThreadId || input.childThreadId),
    queryFn: async (): Promise<{
      readonly subagents: readonly SubagentRecord[]
      readonly parent: { readonly id: string; readonly title: string } | null
    }> => {
      return await rpc.call("subagent.list", input)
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
