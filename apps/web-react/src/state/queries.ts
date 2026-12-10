import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type {
  ArtifactRefreshPolicy,
  ArtifactTheme,
  PluginAgentSpec,
  PluginCommandSpec,
  PluginHookSpec,
  RoutineTriggerKind,
  SubagentRecord,
  ThinkingLevel,
  ThreadRow,
  WorkspaceFolderEntry,
} from "@kiko/protocol"
export type { PluginAgentSpec, PluginCommandSpec, PluginHookSpec, RoutineTriggerKind }
import { rpc } from "~/lib/rpc"
import { pushAppToast, setThreadModelOverride } from "./app-store"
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

export type CatalogSourceKind =
  | "mcp-registry"
  | "github-marketplace"
  | "github-skills"
  | "manifest-url"
  | "composio-toolkits"

export interface CatalogSourceRecord {
  readonly id: string
  readonly kind: CatalogSourceKind
  readonly label: string
  readonly url: string
  readonly enabled: boolean
  readonly etag: string | null
  readonly fetchedAt: number | null
  readonly lastError: string | null
  readonly commitSha?: string | null
  readonly autoSync?: boolean
  readonly warningCount?: number
}

export type CatalogItemKind = "connector" | "plugin" | "skill"

export interface CatalogConnectorSpec {
  readonly name: string
  readonly url: string
  readonly authMode: "headers" | "oauth" | "sse" | "none"
  readonly description: string
  readonly tools: readonly string[]
  readonly capabilities: readonly string[]
  readonly verified: boolean
  readonly host: string
}

export interface CatalogSkillSpec {
  readonly name: string
  readonly description: string
  readonly path: string
  readonly bodyMd?: string
  readonly files?: Readonly<Record<string, string>>
}

export interface CatalogItem {
  readonly id: string
  readonly slug: string
  readonly kind: CatalogItemKind
  readonly name: string
  readonly description: string
  readonly longDescription?: string
  readonly publisher: string
  readonly verified: boolean
  readonly official: boolean
  readonly beta?: boolean
  readonly categories: readonly string[]
  readonly sourceId: string
  readonly sourceLabel: string
  readonly repoUrl?: string
  readonly docsUrl?: string
  readonly websiteUrl?: string
  readonly supportUrl?: string
  readonly privacyUrl?: string
  readonly connectorUrl?: string
  readonly authMode?: "headers" | "oauth" | "sse" | "none"
  readonly authSchemes?: readonly string[]
  readonly logoUrl?: string
  readonly toolCount?: number
  readonly tools?: readonly string[]
  readonly capabilities?: readonly string[]
  readonly tryPrompts?: readonly string[]
  readonly version?: string
  readonly listedAt?: number
  readonly connectors?: readonly CatalogConnectorSpec[]
  readonly skills?: readonly CatalogSkillSpec[]
  readonly files?: Readonly<Record<string, string>>
  readonly installed?: boolean
  readonly connected?: boolean
  readonly enabled?: boolean
}

export interface ManagedHubSpec {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly docsUrl: string
  readonly urlPlaceholder: string
  readonly authMode: "headers" | "oauth"
}

export interface CatalogExploreParams {
  readonly query?: string
  readonly kind?: "all" | "connector" | "plugin" | "skill"
  readonly category?: string
  readonly forceRefresh?: boolean
}

export interface CatalogExploreResponse {
  readonly items: readonly CatalogItem[]
  readonly categories: readonly string[]
  readonly sources: readonly CatalogSourceRecord[]
  readonly managedHubs: readonly ManagedHubSpec[]
  readonly fetchedAt: number
}

export interface PluginRecord {
  readonly slug: string
  readonly name: string
  readonly description: string
  readonly version: string
  readonly sourceId: string | null
  readonly repoUrl: string
  readonly commitSha: string | null
  readonly files: Readonly<Record<string, string>>
  readonly filePaths?: readonly string[]
  readonly connectors: readonly CatalogConnectorSpec[]
  readonly skills: readonly CatalogSkillSpec[]
  readonly commands?: readonly PluginCommandSpec[]
  readonly agents?: readonly PluginAgentSpec[]
  readonly hooks?: readonly PluginHookSpec[]
  readonly categories?: readonly string[]
  readonly author?: string
  readonly enabled: boolean
  readonly installedAt: number
  readonly updatedAt: number
}

export interface InspectedPluginRecord {
  readonly slug: string
  readonly name: string
  readonly description: string
  readonly version: string
  readonly author?: string
  readonly categories?: readonly string[]
  readonly commitSha: string | null
  readonly filePaths: readonly string[]
  readonly connectors: readonly CatalogConnectorSpec[]
  readonly skills: readonly CatalogSkillSpec[]
  readonly commands: readonly PluginCommandSpec[]
  readonly agents: readonly PluginAgentSpec[]
  readonly hooks: readonly PluginHookSpec[]
  readonly files: Readonly<Record<string, string>>
}

export interface McpServerView {
  readonly id: string
  readonly name: string
  readonly url: string
  readonly authMode: "headers" | "oauth" | "sse"
  readonly enabled: boolean
  readonly updatedAt: number
  readonly toolCount: number | null
  readonly checkedAt: number | null
  readonly lastError: string | null
  readonly lastFailureKind?: "auth" | "rate_limited" | "unreachable" | "tool" | null
  readonly allowTools?: readonly string[] | null
  readonly denyTools?: readonly string[] | null
  readonly headerNames: readonly string[]
  readonly connectionState?: string
  readonly authUrl?: string
}

export interface McpToolInfo {
  readonly name: string
  readonly description?: string
  readonly inputSchema?: Record<string, unknown>
}

export interface SkillDetailRecord {
  readonly name: string
  readonly description: string
  readonly source: string
  readonly commitSha: string | null
  readonly bodyMd: string
  readonly filesJson: string
  readonly enabled: boolean
  readonly updatedAt: number
  readonly channels?: readonly string[] | null
}

export interface RoutineView {
  readonly id: string
  readonly name: string
  readonly description?: string | null
  readonly triggerKind?: RoutineTriggerKind | null
  readonly schedule: string
  readonly scheduleType: "cron" | "interval" | "delayed" | "daily" | "rrule"
  readonly prompt: string
  readonly checkScript: string | null
  readonly quietIfUnchanged: boolean
  readonly lastHash: string | null
  readonly enabled: boolean
  readonly schedulerJobId: string | null
  readonly lastRunAt: number | null
  readonly nextRunAt: number | null
  readonly updatedAt: number
  readonly channelId?: string | null
  readonly watchKind?: "script" | "url" | "mcp" | null
  readonly watchTarget?: string | null
  readonly autoDeleteOnMatch?: boolean
  readonly surfaceId?: string | null
  readonly runCount?: number
  readonly lastRunStatus?: "running" | "done" | "skipped" | "failed" | null
  readonly lastRunError?: string | null
  readonly hasActiveRun?: boolean
}

export interface RoutineRunRecord {
  readonly id: string
  readonly routineId: string
  readonly status: "running" | "done" | "skipped" | "failed"
  readonly startedAt: number
  readonly endedAt: number | null
  readonly changed: boolean
  readonly wokeModel: boolean
  readonly error: string | null
  readonly summary: string | null
  readonly sessionId: string | null
  readonly threadId?: string | null
  readonly operationId: string | null
}

export interface RoutineUpsertInput {
  readonly id?: string
  readonly name: string
  readonly description?: string | null
  readonly triggerKind?: RoutineTriggerKind | null
  readonly schedule: string
  readonly scheduleType: "cron" | "interval" | "delayed" | "daily" | "rrule"
  readonly prompt: string
  readonly checkScript: string | null
  readonly quietIfUnchanged: boolean
  readonly enabled: boolean
  readonly channelId?: string | null
  readonly watchKind?: "script" | "url" | "mcp" | null
  readonly watchTarget?: string | null
  readonly autoDeleteOnMatch?: boolean
  readonly surfaceId?: string | null
}

function callDynamicRpc<T>(tag: string, payload: Record<string, unknown>): Promise<T> {
  return (rpc.call as (t: string, p: Record<string, unknown>) => Promise<unknown>)(
    tag,
    payload,
  ) as Promise<T>
}

/**
 * Canonical TanStack Query keys — first segment ALWAYS matches `SyncDomain`
 * so `live-sync.ts` invalidates the exact right queries on `domain.changed`.
 */
export interface ModelListEntry {
  readonly provider: string
  readonly id: string
  readonly name: string
  readonly reasoning: boolean
  readonly thinkingLevels: readonly string[]
  readonly contextWindow: number
  readonly cost: {
    readonly input: number
    readonly output: number
  }
}

export interface SettingsRecord {
  readonly maxSubagents?: number
  readonly model?: string | null
  readonly backgroundModel?: string | null
  readonly timezone?: string
  readonly proactiveHeartbeat?: boolean
  readonly quietHoursStart?: string | null
  readonly quietHoursEnd?: string | null
  readonly morningBriefTime?: string | null
  readonly memoryPaused?: boolean
  readonly updatedAt?: number
}

const VALID_THINKING_LEVELS: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]

function parseThinkingLevel(value: string | undefined): ThinkingLevel | undefined {
  if (!value) return undefined
  return VALID_THINKING_LEVELS.find((level) => level === value)
}

function toModelListEntry(raw: unknown): ModelListEntry | null {
  if (!isRecord(raw)) return null
  if (typeof raw.provider !== "string" || typeof raw.id !== "string") return null
  const costRaw = isRecord(raw.cost) ? raw.cost : null
  return {
    provider: raw.provider,
    id: raw.id,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name : raw.id,
    reasoning: Boolean(raw.reasoning),
    thinkingLevels: Array.isArray(raw.thinkingLevels)
      ? raw.thinkingLevels.filter((v): v is string => typeof v === "string")
      : [],
    contextWindow: typeof raw.contextWindow === "number" ? raw.contextWindow : 0,
    cost: {
      input: costRaw && typeof costRaw.input === "number" ? costRaw.input : 0,
      output: costRaw && typeof costRaw.output === "number" ? costRaw.output : 0,
    },
  }
}

export const queryKeys = {
  artifacts: ["artifacts"] as const,
  files: ["files"] as const,
  models: ["models"] as const,
  settings: ["settings"] as const,
  workspaceFiles: ["workspace", "list"] as const,
  skills: ["skills"] as const,
  skillsDetail: ["skills", "detail"] as const,
  threadSearch: (query: string) => ["threads", "search", query] as const,
  subagents: (parentThreadId?: string, childThreadId?: string) =>
    ["subagents", parentThreadId ?? "", childThreadId ?? ""] as const,
  catalog: (params?: CatalogExploreParams) => ["catalog", params ?? {}] as const,
  catalogSources: ["catalog", "sources"] as const,
  plugins: ["plugins"] as const,
  mcp: ["mcp"] as const,
  mcpTools: (serverName: string) => ["mcp", "tools", serverName] as const,
  routines: ["schedules"] as const,
  routineRuns: (routineId?: string) => ["schedules", "runs", routineId ?? "all"] as const,
} as const

export function useModelsQuery() {
  return useQuery({
    queryKey: queryKeys.models,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<readonly ModelListEntry[]> => {
      const res = await rpc.call("models.list", {})
      if (!Array.isArray(res)) return []
      const entries: ModelListEntry[] = []
      for (const item of res) {
        const parsed = toModelListEntry(item)
        if (parsed) entries.push(parsed)
      }
      return entries
    },
  })
}

export function useSettingsQuery() {
  return useQuery({
    queryKey: queryKeys.settings,
    staleTime: 60_000,
    queryFn: async (): Promise<SettingsRecord> => {
      const res = await rpc.call("settings.get", {})
      if (!isRecord(res)) return {}
      return {
        ...(typeof res.maxSubagents === "number" ? { maxSubagents: res.maxSubagents } : {}),
        ...(typeof res.model === "string" || res.model === null ? { model: res.model } : {}),
        ...(typeof res.backgroundModel === "string" || res.backgroundModel === null
          ? { backgroundModel: res.backgroundModel }
          : {}),
        ...(typeof res.timezone === "string" ? { timezone: res.timezone } : {}),
        ...(typeof res.proactiveHeartbeat === "boolean"
          ? { proactiveHeartbeat: res.proactiveHeartbeat }
          : {}),
        ...(typeof res.quietHoursStart === "string" || res.quietHoursStart === null
          ? { quietHoursStart: res.quietHoursStart }
          : {}),
        ...(typeof res.quietHoursEnd === "string" || res.quietHoursEnd === null
          ? { quietHoursEnd: res.quietHoursEnd }
          : {}),
        ...(typeof res.morningBriefTime === "string" || res.morningBriefTime === null
          ? { morningBriefTime: res.morningBriefTime }
          : {}),
        ...(typeof res.memoryPaused === "boolean" ? { memoryPaused: res.memoryPaused } : {}),
        ...(typeof res.updatedAt === "number" ? { updatedAt: res.updatedAt } : {}),
      }
    },
  })
}

export function useSessionConfigureMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      readonly sessionId: string
      readonly model?: string
      readonly thinkingLevel?: string
    }) => {
      const thinkingLevel = parseThinkingLevel(input.thinkingLevel)
      return rpc.call("session.configure", {
        sessionId: input.sessionId,
        ...(input.model ? { model: input.model } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
      })
    },
    onSuccess: (_data, variables) => {
      // Persist the override only once the server accepted the configure, so a refused
      // model/thinking change cannot wedge the thread on a spec the server never took.
      const thinkingLevel = parseThinkingLevel(variables.thinkingLevel)
      if (variables.model || thinkingLevel) {
        setThreadModelOverride(variables.sessionId, {
          ...(variables.model ? { model: variables.model } : {}),
          ...(thinkingLevel ? { thinkingLevel } : {}),
        })
      }
      void qc.invalidateQueries({ queryKey: queryKeys.settings })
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

export function useCatalogExploreQuery(params?: CatalogExploreParams, enabled = true) {
  return useQuery({
    queryKey: queryKeys.catalog(params),
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<CatalogExploreResponse> => {
      const res = await callDynamicRpc<CatalogExploreResponse>("catalog.explore", {
        ...(params?.query ? { query: params.query } : {}),
        ...(params?.kind ? { kind: params.kind } : {}),
        ...(params?.category ? { category: params.category } : {}),
        ...(params?.forceRefresh ? { forceRefresh: params.forceRefresh } : {}),
      })
      if (!isRecord(res)) {
        return { items: [], categories: [], sources: [], managedHubs: [], fetchedAt: 0 }
      }
      return {
        items: Array.isArray(res.items) ? (res.items as readonly CatalogItem[]) : [],
        categories: Array.isArray(res.categories) ? (res.categories as readonly string[]) : [],
        sources: Array.isArray(res.sources) ? (res.sources as readonly CatalogSourceRecord[]) : [],
        managedHubs: Array.isArray(res.managedHubs)
          ? (res.managedHubs as readonly ManagedHubSpec[])
          : [],
        fetchedAt: typeof res.fetchedAt === "number" ? res.fetchedAt : 0,
      }
    },
  })
}

export function useCatalogSourcesQuery() {
  return useQuery({
    queryKey: queryKeys.catalogSources,
    queryFn: async (): Promise<readonly CatalogSourceRecord[]> => {
      const res = await callDynamicRpc<readonly CatalogSourceRecord[]>("catalog.sources.list", {})
      return Array.isArray(res) ? res : []
    },
  })
}

export function usePluginsQuery() {
  return useQuery({
    queryKey: queryKeys.plugins,
    queryFn: async (): Promise<readonly PluginRecord[]> => {
      const res = await callDynamicRpc<readonly PluginRecord[]>("plugin.list", {})
      return Array.isArray(res) ? res : []
    },
  })
}

export function useMcpServersQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.mcp,
    enabled,
    queryFn: async (): Promise<readonly McpServerView[]> => {
      const res = await rpc.call("mcp.list", {})
      return Array.isArray(res) ? (res as readonly McpServerView[]) : []
    },
  })
}

export interface CatalogToolItem {
  readonly name: string
  readonly slug?: string
  readonly description?: string
}

export function useCatalogToolsQuery(itemId: string, enabled = true) {
  return useQuery({
    queryKey: ["catalog", "tools", itemId] as const,
    queryFn: async (): Promise<readonly CatalogToolItem[]> => {
      if (!itemId) return []
      const res = (await rpc.call("catalog.tools", { itemId })) as {
        readonly tools?: readonly CatalogToolItem[]
      }
      return Array.isArray(res?.tools) ? res.tools : []
    },
    enabled: Boolean(itemId) && enabled,
    staleTime: 10 * 60_000,
  })
}

export function useCatalogInspectPluginQuery(
  slug: string,
  repoUrl: string | null | undefined,
  enabled: boolean,
) {
  const trimmedRepoUrl = repoUrl?.trim() ?? ""
  return useQuery({
    queryKey: ["catalog", "inspectPlugin", slug, trimmedRepoUrl] as const,
    queryFn: async (): Promise<InspectedPluginRecord | null> => {
      if (!slug || !trimmedRepoUrl) return null
      return await callDynamicRpc<InspectedPluginRecord>("catalog.inspectPlugin", {
        slug,
        repoUrl: trimmedRepoUrl,
      })
    },
    enabled: enabled && Boolean(slug) && Boolean(trimmedRepoUrl),
    staleTime: 10 * 60_000,
  })
}

export function useMcpToolsQuery(serverName: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.mcpTools(serverName),
    enabled: enabled && serverName.trim().length > 0,
    queryFn: async (): Promise<readonly McpToolInfo[]> => {
      const res = await rpc.call("mcp.tools", { serverName })
      if (isRecord(res) && Array.isArray(res.tools)) {
        return res.tools as readonly McpToolInfo[]
      }
      return Array.isArray(res) ? (res as readonly McpToolInfo[]) : []
    },
  })
}

export function useSkillsDetailQuery() {
  return useQuery({
    queryKey: queryKeys.skillsDetail,
    queryFn: async (): Promise<readonly SkillDetailRecord[]> => {
      const res = await rpc.call("skill.list", {})
      if (!Array.isArray(res)) return []
      return (res as readonly unknown[])
        .filter((s): s is Record<string, unknown> => isRecord(s) && typeof s.name === "string")
        .map((s) => ({
          name: s.name as string,
          description: typeof s.description === "string" ? s.description : "",
          source: typeof s.source === "string" ? s.source : "local",
          commitSha: typeof s.commitSha === "string" ? s.commitSha : null,
          bodyMd: typeof s.bodyMd === "string" ? s.bodyMd : "",
          filesJson: typeof s.filesJson === "string" ? s.filesJson : "{}",
          enabled: typeof s.enabled === "boolean" ? s.enabled : true,
          updatedAt: typeof s.updatedAt === "number" ? s.updatedAt : 0,
          channels: Array.isArray(s.channels) ? (s.channels as readonly string[]) : null,
        }))
    },
  })
}

export function useRoutinesQuery() {
  return useQuery({
    queryKey: queryKeys.routines,
    queryFn: async (): Promise<readonly RoutineView[]> => {
      const res = await rpc.call("routine.list", {})
      if (!Array.isArray(res)) return []
      return (res as readonly unknown[])
        .filter((r): r is Record<string, unknown> => isRecord(r) && typeof r.id === "string")
        .map((r) => ({
          ...(r as unknown as RoutineView),
          nextRunAt: typeof r.nextRunAt === "number" ? r.nextRunAt : null,
        }))
    },
  })
}

export function useRoutineRunsQuery(routineId?: string) {
  return useQuery({
    queryKey: queryKeys.routineRuns(routineId),
    queryFn: async (): Promise<readonly RoutineRunRecord[]> => {
      const res = await rpc.call("routine.runs", routineId ? { routineId } : {})
      return Array.isArray(res) ? (res as readonly RoutineRunRecord[]) : []
    },
  })
}

export function useCatalogRefreshMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input?: { readonly sourceId?: string }) =>
      callDynamicRpc<unknown>("catalog.refresh", input?.sourceId ? { sourceId: input.sourceId } : {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useCatalogSourceAddMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      readonly kind: CatalogSourceKind
      readonly label: string
      readonly url: string
    }) => callDynamicRpc<CatalogSourceRecord>("catalog.sources.add", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useCatalogSourceToggleMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      readonly id: string
      readonly enabled?: boolean
      readonly autoSync?: boolean
    }) =>
      callDynamicRpc<CatalogSourceRecord>("catalog.sources.toggle", {
        id: input.id,
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.autoSync !== undefined ? { autoSync: input.autoSync } : {}),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useCatalogSourceRemoveMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly id: string; readonly uninstallPlugins?: boolean }) =>
      callDynamicRpc<{ readonly deleted: boolean }>("catalog.sources.remove", {
        id: input.id,
        ...(input.uninstallPlugins !== undefined
          ? { uninstallPlugins: input.uninstallPlugins }
          : {}),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["catalog"] })
      void qc.invalidateQueries({ queryKey: queryKeys.plugins })
      void qc.invalidateQueries({ queryKey: queryKeys.skills })
    },
  })
}

export function usePluginInstallMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      readonly slug: string
      readonly repoUrl: string
      readonly sourceId?: string
    }) =>
      callDynamicRpc<PluginRecord>("plugin.install", {
        slug: input.slug,
        repoUrl: input.repoUrl,
        ...(input.sourceId ? { sourceId: input.sourceId } : {}),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.plugins })
      void qc.invalidateQueries({ queryKey: queryKeys.skills })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function usePluginToggleMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly slug: string; readonly enabled: boolean }) =>
      callDynamicRpc<PluginRecord>("plugin.toggle", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.plugins })
      void qc.invalidateQueries({ queryKey: queryKeys.skills })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function usePluginUninstallMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly slug: string }) =>
      callDynamicRpc<{ readonly deleted: boolean }>("plugin.uninstall", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.plugins })
      void qc.invalidateQueries({ queryKey: queryKeys.skills })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function usePluginRefreshMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly slug: string }) =>
      callDynamicRpc<PluginRecord>("plugin.refresh", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.plugins })
      void qc.invalidateQueries({ queryKey: queryKeys.skills })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export interface PluginReadFileResult {
  readonly path: string
  readonly content: string
}

export function readPluginFile(slug: string, path: string): Promise<PluginReadFileResult> {
  return rpc.call("plugin.readFile", { slug, path })
}

export function readCatalogRepoFile(
  repoUrl: string,
  path: string,
): Promise<PluginReadFileResult> {
  return callDynamicRpc<PluginReadFileResult>("catalog.readRepoFile", {
    repoUrl,
    path,
  })
}

export function usePluginReadFileMutation() {
  return useMutation({
    mutationFn: (input: { readonly slug: string; readonly path: string }) =>
      readPluginFile(input.slug, input.path),
  })
}

export interface PluginUploadResult {
  readonly kind: "plugin" | "skill"
  readonly slug: string
  readonly name: string
}

export function usePluginUploadMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      readonly filename: string
      readonly contentBase64: string
    }): Promise<PluginUploadResult> => rpc.call("plugin.upload", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.plugins })
      void qc.invalidateQueries({ queryKey: queryKeys.skills })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useMcpConnectOAuthMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      readonly name: string
      readonly url: string
      readonly callbackHost?: string
    }): Promise<{
      readonly id: string
      readonly state: string
      readonly authUrl?: string
      readonly clientId?: string
    }> => {
      const callbackHost =
        input.callbackHost ?? (typeof window !== "undefined" ? window.location.origin : "")
      const res = await rpc.call("mcp.connectOAuth", {
        name: input.name,
        url: input.url,
        callbackHost,
      })
      return res as {
        readonly id: string
        readonly state: string
        readonly authUrl?: string
        readonly clientId?: string
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.mcp })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export interface ComposioConnectedAccount {
  readonly id: string
  readonly label?: string
  readonly status?: string
}

export interface ComposioToolkitResult {
  readonly hubConnected: boolean
  readonly connected: boolean
  readonly status: string
  readonly redirectUrl?: string
  readonly accountId?: string
  readonly accounts?: readonly ComposioConnectedAccount[]
  readonly manageUrl?: string
  readonly message?: string
}

export function useComposioToolkitMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      readonly slug: string
      readonly action?: "status" | "connect" | "reconnect" | "disconnect"
    }): Promise<ComposioToolkitResult> => {
      const res = await rpc.call("mcp.composioToolkit", {
        slug: input.slug,
        action: input.action ?? "connect",
      })
      return res as ComposioToolkitResult
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useMcpUpsertMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      readonly name: string
      readonly url: string
      readonly headers?: Record<string, string>
      readonly authMode?: "headers" | "oauth" | "sse"
      readonly allowTools?: readonly string[] | null
      readonly denyTools?: readonly string[] | null
    }): Promise<McpServerView> => {
      const res = await rpc.call("mcp.upsert", input)
      return res as McpServerView
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.mcp })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useMcpEnableMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      readonly idOrName: string
      readonly enabled: boolean
    }): Promise<McpServerView> => {
      const res = await rpc.call("mcp.enable", input)
      return res as McpServerView
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.mcp })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useMcpDeleteMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly idOrName: string }) => rpc.call("mcp.delete", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.mcp })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useMcpReconnectMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      readonly idOrName: string
      readonly callbackHost?: string
    }): Promise<McpServerView> => {
      const callbackHost =
        input.callbackHost ?? (typeof window !== "undefined" ? window.location.origin : undefined)
      const res = await rpc.call("mcp.reconnect", {
        idOrName: input.idOrName,
        ...(callbackHost ? { callbackHost } : {}),
      })
      return res as McpServerView
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.mcp })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useVaultSetMutation() {
  return useMutation({
    mutationFn: (input: {
      readonly name: string
      readonly value: string
      readonly description?: string
      readonly scopes?: string
      readonly origin?: string
    }) => rpc.call("vault.set", input),
  })
}

export function useSkillImportMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly source: string }) => rpc.call("skill.import", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.skills })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useSkillDeleteMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly name: string }) => rpc.call("skill.delete", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.skills })
      void qc.invalidateQueries({ queryKey: ["catalog"] })
    },
  })
}

export function useRoutineUpsertMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { readonly routine: RoutineUpsertInput }): Promise<RoutineView> => {
      const res = await rpc.call("routine.upsert", input)
      return res as RoutineView
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.routines })
    },
  })
}

export function useRoutineDeleteMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly routineId: string }) => rpc.call("routine.delete", input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.routines })
    },
  })
}

export function useRoutineRunNowMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly routineId: string }) =>
      callDynamicRpc<{ readonly started: boolean; readonly routineId: string }>(
        "routine.runNow",
        input,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.routines })
    },
  })
}

export function useRoutineStopRunMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { readonly routineId: string; readonly runId?: string }) =>
      callDynamicRpc<{ readonly stopped: boolean }>("routine.stopRun", {
        routineId: input.routineId,
        ...(input.runId !== undefined ? { runId: input.runId } : {}),
      }),
    onSuccess: (_data, input) => {
      void qc.invalidateQueries({ queryKey: ["routines"] })
      void qc.invalidateQueries({ queryKey: ["routine-runs", input.routineId] })
      void qc.invalidateQueries({ queryKey: queryKeys.routines })
      void qc.invalidateQueries({ queryKey: queryKeys.routineRuns(input.routineId) })
      void qc.invalidateQueries({ queryKey: queryKeys.routineRuns() })
    },
  })
}


export interface PiProviderModelView {
  readonly id: string
  readonly spec: string
  readonly name: string
  readonly reasoning: boolean
  readonly contextWindow: number
  readonly input: readonly string[]
}

export interface PiProviderView {
  readonly id: string
  readonly name: string
  readonly baseUrl: string | null
  readonly supportsApiKey: boolean
  readonly supportsOAuth: boolean
  readonly configured: boolean
  readonly authType: "api_key" | "oauth" | null
  readonly authSource: string | null
  readonly modelCount: number
  readonly models: readonly PiProviderModelView[]
}

export interface ProviderOAuthFlowSnapshot {
  readonly flowId: string
  readonly providerId: string
  readonly status: "starting" | "awaiting_auth" | "awaiting_input" | "completed" | "failed"
  readonly authUrl: string | null
  readonly instructions: string | null
  readonly deviceCode: {
    readonly userCode: string
    readonly verificationUri: string
    readonly expiresInSeconds?: number
  } | null
  readonly prompt: {
    readonly type: "text" | "secret" | "select" | "manual_code"
    readonly message: string
    readonly placeholder?: string
    readonly options?: ReadonlyArray<{ readonly id: string; readonly label: string; readonly description?: string }>
  } | null
  readonly progress: string | null
  readonly error: string | null
}

export const providersQueryKey = ["providers"] as const

export function useProvidersQuery(enabled = true) {
  return useQuery({
    queryKey: providersQueryKey,
    queryFn: async () => (await rpc.call("providers.list", {})) as readonly PiProviderView[],
    enabled,
  })
}

export function useProviderSetApiKeyMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { readonly providerId: string; readonly apiKey: string }) =>
      (await rpc.call("providers.setApiKey", input)) as {
        readonly providerId: string
        readonly modelCount: number
      },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: providersQueryKey })
      void qc.invalidateQueries({ queryKey: ["models"] })
    },
  })
}

export function useProviderOAuthStartMutation() {
  return useMutation({
    mutationFn: async (providerId: string) =>
      (await rpc.call("providers.oauthStart", { providerId })) as ProviderOAuthFlowSnapshot,
  })
}

export function useProviderOAuthSubmitMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { readonly flowId: string; readonly value: string }) =>
      (await rpc.call("providers.oauthSubmit", input)) as ProviderOAuthFlowSnapshot,
    onSuccess: (res) => {
      if (res.status === "completed") {
        void qc.invalidateQueries({ queryKey: providersQueryKey })
        void qc.invalidateQueries({ queryKey: ["models"] })
      }
    },
  })
}

export function useProviderOAuthStatusMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (flowId: string) =>
      (await rpc.call("providers.oauthStatus", { flowId })) as ProviderOAuthFlowSnapshot,
    onSuccess: (res) => {
      if (res.status === "completed") {
        void qc.invalidateQueries({ queryKey: providersQueryKey })
        void qc.invalidateQueries({ queryKey: ["models"] })
      }
    },
  })
}

export function useProviderDisconnectMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (providerId: string) =>
      (await rpc.call("providers.disconnect", { providerId })) as {
        readonly providerId: string
        readonly disconnected: true
      },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: providersQueryKey })
      void qc.invalidateQueries({ queryKey: ["models"] })
    },
  })
}

export function useSettingsUpdateMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: {
      readonly maxSubagents?: number
      readonly model?: string | null
      readonly backgroundModel?: string | null
      readonly timezone?: string
      readonly proactiveHeartbeat?: boolean
      readonly quietHoursStart?: string | null
      readonly quietHoursEnd?: string | null
      readonly morningBriefTime?: string | null
      readonly memoryPaused?: boolean
    }) => rpc.call("settings.update", { patch }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings })
      void qc.invalidateQueries({ queryKey: queryKeys.models })
    },
    onError: (err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t update settings",
        description: err instanceof Error ? err.message : String(err),
      })
    },
  })
}
