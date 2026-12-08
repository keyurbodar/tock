import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { rpc } from "~/lib/rpc"
import { queryKeys } from "~/state/queries"
import type { WorkspacePathEntry } from "~/state/workspace-source"

export interface WorkspaceFolderEntry {
  readonly path: string
  readonly createdAt: number
}

export interface WorkspaceTreeData {
  readonly files: readonly WorkspacePathEntry[]
  readonly folders: readonly WorkspaceFolderEntry[]
}

export interface WorkspaceReadData {
  readonly path: string
  readonly content: string
  readonly size: number
  readonly updatedAt: number
}

export interface WorkspaceMoveItem {
  readonly from: string
  readonly to: string
  readonly size: number
  readonly updatedAt: number
}

export interface WorkspaceMoveResult {
  readonly from: string
  readonly to: string
  readonly moved: readonly WorkspaceMoveItem[]
}

export interface WorkspaceDeleteResult {
  readonly deleted: boolean
  readonly deletedCount?: number
}

export async function workspaceListTreeData(): Promise<WorkspaceTreeData> {
  const res = await rpc.call("workspace.list", {})
  const rawFiles = Array.isArray(res.files) ? res.files : []
  const rawFolders = Array.isArray(res.folders) ? res.folders : []
  const files: WorkspacePathEntry[] = rawFiles.map((entry) => ({
    path: entry.path,
    size: entry.size,
    updatedAt: entry.updatedAt,
  }))
  const folders: WorkspaceFolderEntry[] = rawFolders.map((entry) => ({
    path: entry.path,
    createdAt: entry.createdAt,
  }))
  return { files, folders }
}

export async function workspaceReadFile(path: string): Promise<WorkspaceReadData> {
  const res = await rpc.call("workspace.read", { path })
  if (res.content === null) {
    throw new Error(`File not found: ${path}`)
  }
  return {
    path: res.path,
    content: res.content,
    size: res.size ?? 0,
    updatedAt: res.updatedAt ?? 0,
  }
}

export async function workspaceWriteFile(path: string, content: string): Promise<WorkspacePathEntry> {
  const res = await rpc.call("workspace.write", { path, content })
  return {
    path: res.path,
    size: res.size,
    updatedAt: res.updatedAt,
  }
}

export async function workspaceMovePath(
  fromPath: string,
  toPath: string,
): Promise<WorkspaceMoveResult> {
  return await rpc.call("workspace.move", { fromPath, toPath })
}

export async function workspaceMkdirPath(path: string): Promise<WorkspaceFolderEntry> {
  return await rpc.call("workspace.mkdir", { path })
}

export async function workspaceDeletePath(
  path: string,
  recursive?: boolean,
): Promise<WorkspaceDeleteResult> {
  return await rpc.call(
    "workspace.delete",
    recursive ? { path, recursive: true } : { path },
  )
}

export async function storedFileDelete(fileId: string): Promise<void> {
  await rpc.call("file.delete", { fileId })
}

export const workspaceTreeQueryKey = ["workspace", "tree"] as const

export function workspaceFileQueryKey(path: string) {
  return ["workspace", "read", path] as const
}

export function useWorkspaceTreeDataQuery() {
  return useQuery({
    queryKey: workspaceTreeQueryKey,
    queryFn: workspaceListTreeData,
  })
}

export function useWorkspaceFileReadQuery(path: string | null) {
  return useQuery({
    queryKey: path ? workspaceFileQueryKey(path) : ["workspace", "read", null],
    enabled: path !== null && path.length > 0,
    queryFn: () => workspaceReadFile(path!),
  })
}

export function useWorkspaceWriteMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ path, content }: { readonly path: string; readonly content: string }) =>
      workspaceWriteFile(path, content),
    onSuccess: (entry, variables) => {
      queryClient.setQueryData<WorkspaceReadData>(workspaceFileQueryKey(variables.path), {
        path: entry.path,
        content: variables.content,
        size: entry.size,
        updatedAt: entry.updatedAt,
      })
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFiles })
      void queryClient.invalidateQueries({ queryKey: workspaceTreeQueryKey })
    },
  })
}

export function useWorkspaceMoveMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ fromPath, toPath }: { readonly fromPath: string; readonly toPath: string }) =>
      workspaceMovePath(fromPath, toPath),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFiles })
      void queryClient.invalidateQueries({ queryKey: workspaceTreeQueryKey })
    },
  })
}

export function useWorkspaceMkdirMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ path }: { readonly path: string }) => workspaceMkdirPath(path),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFiles })
      void queryClient.invalidateQueries({ queryKey: workspaceTreeQueryKey })
    },
  })
}

export function useWorkspaceDeleteMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ path, recursive }: { readonly path: string; readonly recursive?: boolean }) =>
      workspaceDeletePath(path, recursive),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFiles })
      void queryClient.invalidateQueries({ queryKey: workspaceTreeQueryKey })
    },
  })
}

export function useDeleteStoredFileMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ fileId }: { readonly fileId: string }) => storedFileDelete(fileId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.files })
    },
  })
}
