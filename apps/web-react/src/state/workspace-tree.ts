import { MAIN_THREAD_ID } from "@tock/protocol"
import type { FileKind, WorkspaceFile, WorkspacePathEntry } from "./workspace-source"

export interface ChannelTitleLike {
  readonly id: string
  readonly title?: string
  readonly meta?: { readonly title?: string | null }
}

export type TreeFileRef =
  | {
      readonly source: "workspace"
      readonly id: string
      readonly path: string
      readonly name: string
      readonly size: number
      readonly updatedAt: number
      readonly channelId: string | null
      readonly breadcrumb: string
      readonly folderBreadcrumb: string
      readonly kind: FileKind
    }
  | {
      readonly source: "file"
      readonly id: string
      readonly name: string
      readonly size: number
      readonly updatedAt: number
      readonly channelId: string | null
      readonly breadcrumb: string
      readonly folderBreadcrumb: string
      readonly kind: FileKind
      readonly mime?: string
      readonly meta: string
    }

export interface WorkspaceTreeFolder {
  readonly kind: "folder"
  readonly id: string
  readonly name: string
  readonly path: string
  readonly zone: "current-channel" | "shared" | "other-channel" | "subfolder"
  readonly channelId: string | null
  readonly defaultExpanded: boolean
  readonly fileCount: number
  readonly children: readonly WorkspaceTreeNode[]
}

export interface WorkspaceTreeFile {
  readonly kind: "file"
  readonly file: TreeFileRef
}

export type WorkspaceTreeNode = WorkspaceTreeFolder | WorkspaceTreeFile

export interface BuildWorkspaceTreeInput {
  readonly workspaceFiles: readonly WorkspacePathEntry[]
  readonly files: readonly WorkspaceFile[]
  readonly sessions: readonly ChannelTitleLike[]
  readonly currentChannelId?: string | null
  readonly includeScratch?: boolean
}

const SHARED_ZONE_KEY = "__shared__"
const SCRATCH_PREFIX = "/workspace/.scratch/"

export function fileKindFromName(name: string, mime?: string): FileKind {
  const m = (mime ?? "").toLowerCase()
  if (m.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|avif|ico)$/i.test(name)) return "image"
  if (m.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(name)) return "video"
  if (m === "application/pdf" || /\.pdf$/i.test(name)) return "pdf"
  if (m.includes("spreadsheet") || m === "text/csv" || /\.(csv|tsv|xlsx)$/i.test(name)) return "table"
  if (
    m.includes("json") ||
    m.includes("javascript") ||
    m.includes("typescript") ||
    /\.(ts|tsx|js|jsx|mjs|cjs|py|rs|go|html?|css|json|ya?ml|toml|sql|sh|xml)$/i.test(name)
  ) {
    return "code"
  }
  if (m.startsWith("text/") || m.includes("word") || /\.(md|markdown|txt|docx|rtf)$/i.test(name)) return "doc"
  return "other"
}

export function formatFileSize(size: number | undefined): string {
  if (!size || !Number.isFinite(size) || size <= 0) return "0 B"
  if (size < 1024) return `${Math.round(size)} B`
  const kb = size / 1024
  if (kb < 1024) return kb >= 10 ? `${Math.round(kb)} KB` : `${kb.toFixed(1).replace(/\.0$/, "")} KB`
  const mb = kb / 1024
  return `${mb.toFixed(1).replace(/\.0$/, "")} MB`
}

function normalizeChannelId(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed === "main" || trimmed === "root" || trimmed === MAIN_THREAD_ID) return MAIN_THREAD_ID
  return trimmed
}

function buildTitleMap(sessions: readonly ChannelTitleLike[]): Map<string, string> {
  const map = new Map<string, string>()
  map.set(MAIN_THREAD_ID, "Everything")
  for (const session of sessions) {
    const title = session.meta?.title?.trim() || session.title?.trim()
    if (title) map.set(session.id, title)
  }
  return map
}

function channelLabel(channelId: string, titles: ReadonlyMap<string, string>): string {
  if (channelId === MAIN_THREAD_ID) return "Everything"
  return titles.get(channelId) || channelId
}

export function formatWorkspaceBreadcrumb(
  input: { readonly folder: string; readonly channelId: string | null; readonly name?: string },
  sessions: readonly ChannelTitleLike[],
): string {
  const titles = buildTitleMap(sessions)
  const parts: string[] = []
  const cleaned = input.folder.replace(/^\/+/, "").replace(/^workspace\/+/, "")
  if (cleaned.startsWith("channels/")) {
    const rest = cleaned.slice("channels/".length).split("/").filter(Boolean)
    const chKey = normalizeChannelId(rest[0] ?? input.channelId) ?? MAIN_THREAD_ID
    parts.push(channelLabel(chKey, titles))
    for (const seg of rest.slice(1)) parts.push(seg)
  } else if (cleaned === "shared" || cleaned.startsWith("shared/")) {
    parts.push("shared")
    const rest = cleaned.slice("shared".length).split("/").filter(Boolean)
    for (const seg of rest) parts.push(seg)
  } else if (input.channelId) {
    const chKey = normalizeChannelId(input.channelId) ?? MAIN_THREAD_ID
    parts.push(channelLabel(chKey, titles))
    if (cleaned) {
      for (const seg of cleaned.split("/").filter(Boolean)) parts.push(seg)
    }
  } else {
    parts.push("shared")
    if (cleaned) {
      for (const seg of cleaned.split("/").filter(Boolean)) parts.push(seg)
    }
  }
  if (input.name) parts.push(input.name)
  return parts.join(" › ")
}

interface MutableFolder {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly zone: WorkspaceTreeFolder["zone"]
  readonly channelId: string | null
  readonly defaultExpanded: boolean
  readonly subfolders: Map<string, MutableFolder>
  readonly files: TreeFileRef[]
}

function createFolder(
  id: string,
  name: string,
  path: string,
  zone: WorkspaceTreeFolder["zone"],
  channelId: string | null,
  defaultExpanded: boolean,
): MutableFolder {
  return { id, name, path, zone, channelId, defaultExpanded, subfolders: new Map(), files: [] }
}

function insertIntoFolder(root: MutableFolder, subSegments: readonly string[], file: TreeFileRef): void {
  let cur = root
  let curPath = root.path
  for (const seg of subSegments) {
    curPath = `${curPath}/${seg}`
    let next = cur.subfolders.get(seg)
    if (!next) {
      next = createFolder(`dir:${curPath}`, seg, curPath, "subfolder", root.channelId, root.zone === "current-channel")
      cur.subfolders.set(seg, next)
    }
    cur = next
  }
  cur.files.push(file)
}

function finalizeFolder(folder: MutableFolder): WorkspaceTreeFolder {
  const dirs = [...folder.subfolders.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(finalizeFolder)
  const files: WorkspaceTreeFile[] = [...folder.files]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((file) => ({ kind: "file", file }))
  const children: WorkspaceTreeNode[] = [...dirs, ...files]
  const fileCount = files.length + dirs.reduce((sum, dir) => sum + dir.fileCount, 0)
  return {
    kind: "folder",
    id: folder.id,
    name: folder.name,
    path: folder.path,
    zone: folder.zone,
    channelId: folder.channelId,
    defaultExpanded: folder.defaultExpanded,
    fileCount,
    children,
  }
}

export function buildWorkspaceTree(input: BuildWorkspaceTreeInput): WorkspaceTreeFolder[] {
  const titles = buildTitleMap(input.sessions)
  const currentChannel = normalizeChannelId(input.currentChannelId)
  const includeScratch = input.includeScratch === true

  const channelFolders = new Map<string, MutableFolder>()
  const sharedFolder = createFolder("zone:shared", "shared", "/workspace/shared", "shared", null, false)

  const getChannelFolder = (channelId: string): MutableFolder => {
    let existing = channelFolders.get(channelId)
    if (!existing) {
      const isCurrent = currentChannel !== null && channelId === currentChannel
      const slug = channelId === MAIN_THREAD_ID ? "main" : channelId
      existing = createFolder(
        `zone:channel:${channelId}`,
        channelLabel(channelId, titles),
        `/workspace/channels/${slug}`,
        isCurrent ? "current-channel" : "other-channel",
        channelId,
        isCurrent,
      )
      channelFolders.set(channelId, existing)
    }
    return existing
  }

  const seenWorkspacePaths = new Set<string>()
  const seenZoneNames = new Set<string>()

  for (const entry of input.workspaceFiles) {
    const rawPath = entry.path.trim()
    if (!rawPath) continue
    const normPath = rawPath.startsWith("/workspace/") ? rawPath : `/workspace/${rawPath.replace(/^\/+/, "")}`
    if (!includeScratch && (normPath === "/workspace/.scratch" || normPath.startsWith(SCRATCH_PREFIX))) {
      continue
    }
    if (seenWorkspacePaths.has(normPath)) continue
    seenWorkspacePaths.add(normPath)

    const rel = normPath.slice("/workspace/".length)
    const segments = rel.split("/").filter(Boolean)
    if (segments.length === 0) continue
    const name = segments[segments.length - 1]!

    if (segments[0] === "channels" && segments.length >= 3) {
      const chId = normalizeChannelId(segments[1]!) ?? MAIN_THREAD_ID
      const subSegments = segments.slice(2, -1)
      const root = getChannelFolder(chId)
      const folderBreadcrumb = [root.name, ...subSegments].join(" › ")
      seenZoneNames.add(`${chId}:${name.toLowerCase()}`)
      insertIntoFolder(root, subSegments, {
        source: "workspace",
        id: normPath,
        path: normPath,
        name,
        size: entry.size,
        updatedAt: entry.updatedAt,
        channelId: chId,
        folderBreadcrumb,
        breadcrumb: `${folderBreadcrumb} › ${name}`,
        kind: fileKindFromName(name),
      })
      continue
    }

    const subSegments = segments[0] === "shared" ? segments.slice(1, -1) : segments.slice(0, -1)
    const folderBreadcrumb = ["shared", ...subSegments].join(" › ")
    seenZoneNames.add(`${SHARED_ZONE_KEY}:${name.toLowerCase()}`)
    insertIntoFolder(sharedFolder, subSegments, {
      source: "workspace",
      id: normPath,
      path: normPath,
      name,
      size: entry.size,
      updatedAt: entry.updatedAt,
      channelId: null,
      folderBreadcrumb,
      breadcrumb: `${folderBreadcrumb} › ${name}`,
      kind: fileKindFromName(name),
    })
  }

  const seenFileIds = new Set<string>()
  for (const file of input.files) {
    if (!file.id || !file.name || seenFileIds.has(file.id)) continue
    seenFileIds.add(file.id)
    const chId = normalizeChannelId(file.sessionId)
    const zoneKey = chId ?? SHARED_ZONE_KEY
    if (seenZoneNames.has(`${zoneKey}:${file.name.toLowerCase()}`)) continue

    const size = file.size ?? 0
    const updatedAt = file.updatedAt ?? 0
    if (chId) {
      const root = getChannelFolder(chId)
      const folderBreadcrumb = root.name
      insertIntoFolder(root, [], {
        source: "file",
        id: file.id,
        name: file.name,
        size,
        updatedAt,
        channelId: chId,
        folderBreadcrumb,
        breadcrumb: `${folderBreadcrumb} › ${file.name}`,
        kind: file.kind,
        mime: file.mime,
        meta: file.meta,
      })
    } else {
      const folderBreadcrumb = "shared"
      insertIntoFolder(sharedFolder, [], {
        source: "file",
        id: file.id,
        name: file.name,
        size,
        updatedAt,
        channelId: null,
        folderBreadcrumb,
        breadcrumb: `${folderBreadcrumb} › ${file.name}`,
        kind: file.kind,
        mime: file.mime,
        meta: file.meta,
      })
    }
  }

  const topLevel: WorkspaceTreeFolder[] = []
  if (currentChannel && channelFolders.has(currentChannel)) {
    const currentFolder = finalizeFolder(channelFolders.get(currentChannel)!)
    if (currentFolder.fileCount > 0) topLevel.push(currentFolder)
  }

  const shared = finalizeFolder(sharedFolder)
  if (shared.fileCount > 0) topLevel.push(shared)

  const others = [...channelFolders.entries()]
    .filter(([chId]) => chId !== currentChannel)
    .map(([, folder]) => finalizeFolder(folder))
    .filter((folder) => folder.fileCount > 0)
    .sort((a, b) => a.name.localeCompare(b.name))

  topLevel.push(...others)
  return topLevel
}

export function flattenWorkspaceTree(nodes: readonly WorkspaceTreeNode[]): TreeFileRef[] {
  const out: TreeFileRef[] = []
  const visit = (list: readonly WorkspaceTreeNode[]): void => {
    for (const node of list) {
      if (node.kind === "file") {
        out.push(node.file)
      } else {
        visit(node.children)
      }
    }
  }
  visit(nodes)
  return out
}
