import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  ChartBar,
  Check,
  ChevronDown,
  ChevronLeft,
  Code2,
  ExternalLink,
  Eye,
  File,
  FileSpreadsheet,
  FileText,
  Files,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  ListChecks,
  MoreHorizontal,
  Search,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react"
import { useMemo, useRef, useState } from "react"
import { buttonClass, IconButton } from "~/components/ui/button"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { ScrollArea } from "~/components/ui/scroll-area"
import { glyphOf } from "~/lib/glyph"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import { pushAppToast, titleOf, useActiveThreadId, useSessions, type Session } from "~/state/app-store"
import {
  useArtifactsQuery,
  useDeleteArtifactMutation,
  useStoredFilesQuery,
  useWorkspaceFilesQuery,
} from "~/state/queries"
import type { ArtifactSummary } from "~/state/workspace-source"
import { useWorkspaceStore, type RightSidebarTab } from "~/state/workspace-store"
import { buildWorkspaceTree, fileKindFromName, flattenWorkspaceTree, formatFileSize } from "~/state/workspace-tree"

type Scope = "channel" | "all" | "hidden"
type SortMode = "recent" | "az" | "za"
type TypeFilter = "all" | "dashboards" | "pages" | "markdown" | "files"
type ViewMode = "list" | "grid"
type PreviewKind = "dashboard" | "webpage" | "markdown" | "pdf" | "image" | "code" | "table" | "file"

interface UnifiedFileItem {
  readonly id: string
  readonly source: "artifact" | "workspace" | "file"
  readonly title: string
  readonly category: Exclude<TypeFilter, "all">
  readonly previewKind: PreviewKind
  readonly typeLabel: string
  readonly meta: string
  readonly channelId: string | null
  readonly updatedAt: number
  readonly hidden: boolean
  readonly artifactId?: string
  readonly fileId?: string
  readonly filePath?: string
  readonly mime?: string
  readonly imageUrl?: string
}

const SORT_LABELS: Readonly<Record<SortMode, string>> = {
  recent: "Recent",
  az: "A to Z",
  za: "Z to A",
}

const TYPE_LABELS: Readonly<Record<TypeFilter, string>> = {
  all: "All types",
  dashboards: "Dashboards",
  pages: "Pages",
  markdown: "Markdown",
  files: "Files",
}

function normalizeChannelId(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed === "main" || trimmed === "root" || trimmed === MAIN_THREAD_ID) return MAIN_THREAD_ID
  return trimmed
}

function classifyArtifact(artifact: ArtifactSummary): {
  readonly category: Exclude<TypeFilter, "all">
  readonly previewKind: PreviewKind
  readonly typeLabel: string
} {
  const kind = (artifact.kind ?? "").toLowerCase()
  const format = (artifact.format ?? "").toLowerCase()
  if (kind === "dashboard" || kind === "data") {
    return { category: "dashboards", previewKind: "dashboard", typeLabel: "Dashboard" }
  }
  if (kind === "webpage" || kind === "web page" || kind === "design" || kind === "presentation") {
    return {
      category: "pages",
      previewKind: "webpage",
      typeLabel: kind === "design" ? "Design" : kind === "presentation" ? "Slides" : "Page",
    }
  }
  if (kind === "markdown" || kind === "document" || format === "markdown") {
    return { category: "markdown", previewKind: "markdown", typeLabel: "Markdown" }
  }
  return { category: "pages", previewKind: "webpage", typeLabel: "Artifact" }
}

function classifyFile(name: string, mime?: string): {
  readonly category: Exclude<TypeFilter, "all">
  readonly previewKind: PreviewKind
  readonly typeLabel: string
} {
  if (/\.(md|markdown|mdx)$/i.test(name) || mime === "text/markdown") {
    return { category: "markdown", previewKind: "markdown", typeLabel: "Markdown" }
  }
  const kind = fileKindFromName(name, mime)
  switch (kind) {
    case "image":
      return { category: "files", previewKind: "image", typeLabel: "Image" }
    case "pdf":
      return { category: "files", previewKind: "pdf", typeLabel: "PDF" }
    case "table":
      return { category: "dashboards", previewKind: "table", typeLabel: "Table" }
    case "code":
      return { category: "files", previewKind: "code", typeLabel: "Code" }
    case "doc":
      return { category: "markdown", previewKind: "markdown", typeLabel: "Document" }
    default:
      return { category: "files", previewKind: "file", typeLabel: "File" }
  }
}

function iconForPreview(kind: PreviewKind): {
  readonly Icon: LucideIcon
  readonly chip: string
  readonly ink: string
} {
  switch (kind) {
    case "dashboard":
      return { Icon: ChartBar, chip: "bg-kind-violet", ink: "text-tint-violet" }
    case "webpage":
      return { Icon: Globe, chip: "bg-kind-orange", ink: "text-tint-orange" }
    case "markdown":
      return { Icon: FileText, chip: "bg-kind-blue", ink: "text-tint-blue" }
    case "pdf":
      return { Icon: FileText, chip: "bg-tint-red", ink: "text-tint-red" }
    case "image":
      return { Icon: ImageIcon, chip: "bg-tint-aqua", ink: "text-tint-aqua" }
    case "code":
      return { Icon: Code2, chip: "bg-neutral", ink: "text-secondary" }
    case "table":
      return { Icon: FileSpreadsheet, chip: "bg-tint-green", ink: "text-tint-green" }
    default:
      return { Icon: File, chip: "bg-neutral", ink: "text-secondary" }
  }
}

function isChangedToday(updatedAt: number): boolean {
  if (!updatedAt || !Number.isFinite(updatedAt)) return false
  const now = new Date()
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return updatedAt >= startOfDay
}

function MiniPreview({
  item,
  compact,
}: {
  readonly item: UnifiedFileItem
  readonly compact?: boolean
}) {
  const badge = iconForPreview(item.previewKind)
  const BadgeIcon = badge.Icon
  const heightCls = compact ? "h-11 w-16 rounded-md" : "h-22 w-full rounded-t-card"

  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border-b border-hairline bg-surface-2",
        compact && "border-b-0 shadow-card-ring",
        heightCls,
      )}
    >
      {item.previewKind === "image" && item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt=""
          loading="lazy"
          className="size-full object-cover"
        />
      ) : item.previewKind === "dashboard" || item.previewKind === "table" ? (
        <div className={cn("flex size-full items-end justify-center gap-1.5 px-3 pb-2.5 pt-3", badge.chip)}>
          <span className="h-[42%] w-2 rounded-t-xs bg-fill-accent opacity-70" />
          <span className="h-[78%] w-2 rounded-t-xs bg-fill-accent" />
          <span className="h-[56%] w-2 rounded-t-xs bg-fill-brand opacity-85" />
          <span className="h-[88%] w-2 rounded-t-xs bg-fill-success opacity-80" />
          {!compact && <span className="h-[64%] w-2 rounded-t-xs bg-fill-accent opacity-60" />}
        </div>
      ) : item.previewKind === "webpage" ? (
        <div className={cn("flex size-full flex-col justify-between p-2", badge.chip)}>
          <div className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-ink-muted" />
            <span className="size-1.5 rounded-full bg-ink-muted" />
            <span className="ms-1 h-1 flex-1 rounded-full bg-fill-secondary" />
          </div>
          <div className="flex flex-1 flex-col gap-1 pt-1.5">
            <span className="h-2.5 w-3/4 rounded-xs bg-surface-1" />
            <div className="grid flex-1 grid-cols-2 gap-1">
              <span className="rounded-xs bg-surface-2" />
              <span className="rounded-xs bg-surface-2" />
            </div>
          </div>
        </div>
      ) : item.previewKind === "markdown" || item.previewKind === "pdf" ? (
        <div className={cn("flex size-full items-center justify-center p-2", badge.chip)}>
          <div className="flex h-full w-[76%] flex-col gap-1 rounded-xs border border-hairline bg-surface-1 p-1.5 shadow-sm">
            <span className="h-1 w-2/3 rounded-full bg-ink-secondary" />
            <span className="h-0.5 w-full rounded-full bg-ink-muted" />
            <span className="h-0.5 w-5/6 rounded-full bg-ink-muted" />
            {!compact && (
              <>
                <span className="h-0.5 w-4/5 rounded-full bg-ink-muted" />
                <span className="mt-auto h-1 w-1/2 rounded-full bg-line" />
              </>
            )}
          </div>
        </div>
      ) : (
        <div className={cn("grid size-full place-items-center", badge.chip)}>
          <BadgeIcon className={cn(compact ? "size-4" : "size-5", badge.ink)} />
        </div>
      )}

      {!compact && (
        <span
          className={cn(
            "absolute start-2 bottom-2 grid size-5.5 place-items-center rounded-md bg-surface-1 shadow-sm",
            badge.ink,
          )}
        >
          <BadgeIcon className="size-3.5" />
        </span>
      )}
    </div>
  )
}

function toRightTabPayload(item: UnifiedFileItem): RightSidebarTab {
  if (item.source === "artifact" && item.artifactId) {
    return {
      id: `artifact:${item.artifactId}`,
      kind: "artifact",
      title: item.title,
      subtitle: item.typeLabel,
      artifactId: item.artifactId,
    }
  }
  if (item.source === "workspace" && item.filePath) {
    return {
      id: `file:${item.filePath}`,
      kind: "file",
      title: item.title,
      subtitle: item.meta || item.typeLabel,
      filePath: item.filePath,
      fileKind: fileKindFromName(item.title, item.mime),
    }
  }
  const fileUrl = item.fileId ? `/api/files/${encodeURIComponent(item.fileId)}` : undefined
  return {
    id: `file:${item.fileId ?? item.id}`,
    kind: "file",
    title: item.title,
    subtitle: item.meta || item.typeLabel,
    fileUrl,
    mime: item.mime,
    fileKind: fileKindFromName(item.title, item.mime),
  }
}

function ItemActionsMenu({
  item,
  onOpen,
  onQuickPeek,
  onCopyLink,
  onDelete,
  className,
}: {
  readonly item: UnifiedFileItem
  readonly onOpen: () => void
  readonly onQuickPeek: () => void
  readonly onCopyLink: () => void
  readonly onDelete?: () => void
  readonly className?: string
}) {
  return (
    <Menu>
      <MenuTrigger
        aria-label={`More options for ${item.title}`}
        className={cn(buttonClass("ghost-muted", "icon-xs"), className)}
      >
        <MoreHorizontal className="size-4" />
      </MenuTrigger>
      <MenuContent align="end" width="content">
        <MenuItem onClick={onOpen}>
          <ExternalLink className="size-4" />
          Open in tab
        </MenuItem>
        <MenuItem onClick={onQuickPeek}>
          <Eye className="size-4" />
          Preview
        </MenuItem>
        <MenuItem onClick={onCopyLink}>
          <Link2 className="size-4" />
          Copy link
        </MenuItem>
        {onDelete && (
          <>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={onDelete}>
              <Trash2 className="size-4" />
              Delete
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  )
}

export function FilesTab() {
  const activeThreadId = useActiveThreadId()
  const sessions = useSessions()
  const openRightTab = useWorkspaceStore((s) => s.openRightTab)
  const openQuickPeek = useWorkspaceStore((s) => s.openQuickPeek)

  const workspaceFilesQuery = useWorkspaceFilesQuery()
  const storedFilesQuery = useStoredFilesQuery()
  const artifactsQuery = useArtifactsQuery()
  const deleteArtifact = useDeleteArtifactMutation()

  const [scope, setScope] = useState<Scope>("all")
  const [sort, setSort] = useState<SortMode>("recent")
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all")
  const [viewMode, setViewMode] = useState<ViewMode>("list")
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState("")

  const searchInputRef = useRef<HTMLInputElement>(null)

  const currentChannel = normalizeChannelId(activeThreadId)
  const workspaceFiles = workspaceFilesQuery.data ?? []
  const storedFiles = storedFilesQuery.data ?? []
  const artifacts = artifactsQuery.data ?? []

  const sessionById = useMemo(() => {
    const map = new Map<string, Session>()
    for (const s of sessions) map.set(s.id, s)
    return map
  }, [sessions])

  const treeFiles = useMemo(() => {
    const tree = buildWorkspaceTree({
      workspaceFiles,
      files: storedFiles,
      sessions,
      currentChannelId: currentChannel,
    })
    return flattenWorkspaceTree(tree)
  }, [workspaceFiles, storedFiles, sessions, currentChannel])

  const unifiedItems = useMemo<UnifiedFileItem[]>(() => {
    const out: UnifiedFileItem[] = []
    const seenIds = new Set<string>()

    for (const art of artifacts) {
      if (!art?.id || seenIds.has(`artifact:${art.id}`)) continue
      seenIds.add(`artifact:${art.id}`)
      const info = classifyArtifact(art)
      const ch = normalizeChannelId(art.channelId)
      const updatedAt = art.updatedAt || art.createdAt || 0
      out.push({
        id: `artifact:${art.id}`,
        source: "artifact",
        title: art.title || art.slug || "Untitled",
        category: info.category,
        previewKind: info.previewKind,
        typeLabel: info.typeLabel,
        meta: info.typeLabel,
        channelId: ch,
        updatedAt,
        hidden: false,
        artifactId: art.id,
      })
    }

    for (const ref of treeFiles) {
      if (ref.source === "workspace") {
        const key = `workspace:${ref.path}`
        if (seenIds.has(key)) continue
        seenIds.add(key)
        const info = classifyFile(ref.name)
        out.push({
          id: key,
          source: "workspace",
          title: ref.name,
          category: info.category,
          previewKind: info.previewKind,
          typeLabel: info.typeLabel,
          meta: formatFileSize(ref.size),
          channelId: ref.channelId,
          updatedAt: ref.updatedAt || 0,
          hidden: false,
          filePath: ref.path,
        })
      } else {
        const key = `file:${ref.id}`
        if (seenIds.has(key)) continue
        seenIds.add(key)
        const info = classifyFile(ref.name, ref.mime)
        const isImage = info.previewKind === "image"
        out.push({
          id: key,
          source: "file",
          title: ref.name,
          category: info.category,
          previewKind: info.previewKind,
          typeLabel: info.typeLabel,
          meta: ref.meta || formatFileSize(ref.size),
          channelId: ref.channelId,
          updatedAt: ref.updatedAt || 0,
          hidden: false,
          fileId: ref.id,
          mime: ref.mime,
          imageUrl: isImage ? `/api/files/${encodeURIComponent(ref.id)}` : undefined,
        })
      }
    }

    return out
  }, [artifacts, treeFiles])

  const scopedItems = useMemo(() => {
    return unifiedItems.filter((item) => {
      if (scope === "hidden") return item.hidden
      if (item.hidden) return false
      if (scope === "channel" && currentChannel) {
        return item.channelId === currentChannel || item.channelId === null
      }
      return true
    })
  }, [unifiedItems, scope, currentChannel])

  const changedToday = useMemo(
    () =>
      scopedItems
        .filter((item) => isChangedToday(item.updatedAt))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 12),
    [scopedItems],
  )

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = scopedItems.filter((item) => {
      if (typeFilter !== "all" && item.category !== typeFilter) return false
      if (q) {
        const hay = `${item.title} ${item.typeLabel} ${item.filePath ?? ""}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    return [...filtered].sort((a, b) => {
      if (sort === "az") return a.title.localeCompare(b.title)
      if (sort === "za") return b.title.localeCompare(a.title)
      return b.updatedAt - a.updatedAt || a.title.localeCompare(b.title)
    })
  }, [scopedItems, typeFilter, query, sort])

  const openItemTab = (item: UnifiedFileItem) => {
    openRightTab(toRightTabPayload(item))
  }

  const triggerQuickPeek = (list: readonly UnifiedFileItem[], index: number) => {
    openQuickPeek(list.map(toRightTabPayload), index)
  }

  const copyItemLink = (item: UnifiedFileItem) => {
    const origin = typeof window !== "undefined" ? window.location.origin : ""
    const target = item.artifactId
      ? `${origin}/api/artifacts/${encodeURIComponent(item.artifactId)}`
      : item.fileId
        ? `${origin}/api/files/${encodeURIComponent(item.fileId)}`
        : (item.filePath ?? item.title)
    void navigator.clipboard?.writeText(target).then(
      () => pushAppToast({ type: "success", title: "Link copied" }),
      () => pushAppToast({ type: "error", title: "Couldn’t copy link" }),
    )
  }

  const removeArtifact = (item: UnifiedFileItem) => {
    if (!item.artifactId) return
    deleteArtifact.mutate(item.artifactId, {
      onSuccess: () => pushAppToast({ type: "success", title: `Deleted ${item.title}` }),
      onError: () => pushAppToast({ type: "error", title: "Couldn’t delete artifact" }),
    })
  }

  const openSearch = () => {
    setSearchOpen(true)
    queueMicrotask(() => searchInputRef.current?.focus())
  }

  const closeSearch = () => {
    setQuery("")
    setSearchOpen(false)
  }

  const loading =
    workspaceFilesQuery.isPending &&
    storedFilesQuery.isPending &&
    artifactsQuery.isPending &&
    unifiedItems.length === 0

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-none items-center px-lg pt-sm pb-2">
        <div
          role="radiogroup"
          aria-label="Scope of files and artifacts"
          data-size="sm"
          className="inline-flex h-control items-stretch rounded bg-neutral p-px"
        >
          {(
            [
              ["channel", "This channel"],
              ["all", "All"],
              ["hidden", "Hidden"],
            ] as const
          ).map(([val, label]) => {
            const checked = scope === val
            return (
              <button
                key={val}
                type="button"
                role="radio"
                aria-checked={checked}
                data-checked={checked ? "" : undefined}
                onClick={() => setScope(val)}
                className={cn(
                  "relative inline-flex h-full cursor-pointer items-center rounded-[calc(var(--cds-radius)-2px)] px-2.5 text-body font-control outline-none transition-colors duration-fast focus-visible:shadow-focus",
                  checked
                    ? "bg-fill-secondary text-primary shadow-card-ring"
                    : "text-secondary hover:text-primary",
                )}
              >
                {label}
              </button>
            )
          })}
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="px-lg pb-8">
          {changedToday.length > 0 && !searchOpen && (
            <section aria-label="Changed today" className="mt-3 mb-4">
              <div className="mb-2.5 flex items-center gap-1.5">
                <h3 className="m-0 text-footnote font-header text-primary">Changed today</h3>
                <span className="text-caption text-muted tabular-nums">
                  {changedToday.length}
                </span>
              </div>
              <div className="-mx-lg flex gap-2.5 overflow-x-auto px-lg pb-1.5">
                {changedToday.map((item, index) => (
                  <div
                    key={item.id}
                    className="group/card relative w-40 flex-none rounded-card bg-surface-1 shadow-card-ring transition-[background-color] duration-fast hover:bg-fill-card-hover"
                  >
                    <button
                      type="button"
                      onClick={() => openItemTab(item)}
                      onKeyDown={(e) => {
                        if (e.key === " ") {
                          e.preventDefault()
                          triggerQuickPeek(changedToday, index)
                        }
                      }}
                      className="flex w-full cursor-pointer flex-col overflow-hidden rounded-card text-start outline-hidden focus-visible:shadow-focus"
                    >
                      <MiniPreview item={item} />
                      <span className="flex flex-col gap-0.5 p-2.5">
                        <span className="truncate text-footnote font-control text-primary">
                          {item.title}
                        </span>
                        <span className="truncate text-caption text-muted tabular-nums">
                          {item.updatedAt ? shortTime(item.updatedAt) : item.typeLabel}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        triggerQuickPeek(changedToday, index)
                      }}
                      aria-label={`Quick peek ${item.title}`}
                      className="absolute end-1.5 top-1.5 grid size-6 cursor-pointer place-items-center rounded-md bg-surface-1 text-secondary opacity-0 shadow-sm transition-opacity duration-fast hover:text-primary group-hover/card:opacity-100 focus-visible:opacity-100 focus-visible:shadow-focus"
                    >
                      <Eye className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {searchOpen ? (
            <div className="mt-2 mb-3 flex items-center gap-1.5 rounded-lg bg-fill-field px-1.5 py-1 shadow-field-ring focus-within:shadow-focus">
              <IconButton
                variant="ghost-muted"
                size="icon-xs"
                label="Back"
                onClick={closeSearch}
              >
                <ChevronLeft className="size-4" />
              </IconButton>
              <input
                ref={searchInputRef}
                aria-label="Search files and artifacts"
                placeholder="Search files and artifacts..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") closeSearch()
                }}
                className="h-6 min-w-0 flex-1 bg-transparent text-base text-primary outline-none placeholder:text-muted pointer-fine:text-body"
              />
              {query && (
                <IconButton
                  variant="ghost-muted"
                  size="icon-xs"
                  label="Clear search"
                  onClick={() => {
                    setQuery("")
                    searchInputRef.current?.focus()
                  }}
                >
                  <X className="size-3.5" />
                </IconButton>
              )}
            </div>
          ) : (
            <div
              role="toolbar"
              aria-label="File view options"
              className="mt-2 mb-2.5 flex items-center gap-1"
            >
              <Menu>
                <MenuTrigger className={buttonClass("ghost", "sm", "-ms-2 gap-1")}>
                  <span>{SORT_LABELS[sort]}</span>
                  <ChevronDown className="size-3.5 text-secondary" />
                </MenuTrigger>
                <MenuContent align="start" width="content">
                  {(["recent", "az", "za"] as const).map((mode) => (
                    <MenuItem key={mode} onClick={() => setSort(mode)}>
                      <span className="flex-1">{SORT_LABELS[mode]}</span>
                      {sort === mode && <Check className="size-3.5 text-accent" />}
                    </MenuItem>
                  ))}
                </MenuContent>
              </Menu>

              <Menu>
                <MenuTrigger className={buttonClass("ghost", "sm", "gap-1")}>
                  <span>{TYPE_LABELS[typeFilter]}</span>
                  <ChevronDown className="size-3.5 text-secondary" />
                </MenuTrigger>
                <MenuContent align="start" width="content">
                  {(["all", "dashboards", "pages", "markdown", "files"] as const).map((filter) => (
                    <MenuItem key={filter} onClick={() => setTypeFilter(filter)}>
                      <span className="flex-1">{TYPE_LABELS[filter]}</span>
                      {typeFilter === filter && <Check className="size-3.5 text-accent" />}
                    </MenuItem>
                  ))}
                </MenuContent>
              </Menu>

              <div className="ms-auto flex items-center gap-0.5">
                <IconButton
                  variant="ghost-muted"
                  size="icon-sm"
                  label="Search files"
                  onClick={openSearch}
                >
                  <Search className="size-4" />
                </IconButton>
                <IconButton
                  variant="ghost-muted"
                  size="icon-sm"
                  label={viewMode === "list" ? "Switch to grid view" : "Switch to list view"}
                  onClick={() => setViewMode((m) => (m === "list" ? "grid" : "list"))}
                >
                  {viewMode === "list" ? (
                    <LayoutGrid className="size-4" />
                  ) : (
                    <ListChecks className="size-4" />
                  )}
                </IconButton>
              </div>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col gap-2">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-14 animate-skeleton rounded-xl bg-fill-control" />
              ))}
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-4 py-12 text-center">
              <Files className="size-6 text-muted" />
              <p className="m-0 text-body font-control text-secondary">
                {query.trim()
                  ? `No results for “${query.trim()}”`
                  : scope === "hidden"
                    ? "No hidden files or artifacts"
                    : "No files or artifacts yet"}
              </p>
              <p className="m-0 text-footnote text-muted">
                {query.trim()
                  ? "Try a different search term or type filter."
                  : "Files, documents, and live artifacts appear here automatically."}
              </p>
            </div>
          ) : viewMode === "grid" ? (
            <div className="grid grid-cols-2 gap-2.5">
              {visibleItems.map((item, index) => (
                <div
                  key={item.id}
                  className="group/item relative flex flex-col rounded-card bg-surface-1 shadow-card-ring transition-[background-color] duration-fast hover:bg-fill-card-hover has-[[aria-expanded=true]]:bg-fill-card-hover"
                >
                  <button
                    type="button"
                    onClick={() => openItemTab(item)}
                    onKeyDown={(e) => {
                      if (e.key === " ") {
                        e.preventDefault()
                        triggerQuickPeek(visibleItems, index)
                      }
                    }}
                    className="flex flex-1 cursor-pointer flex-col overflow-hidden rounded-card text-start outline-hidden focus-visible:shadow-focus"
                  >
                    <MiniPreview item={item} />
                    <span className="flex flex-col gap-0.5 p-2.5">
                      <span className="truncate pe-5 text-footnote font-control text-primary">
                        {item.title}
                      </span>
                      <span className="truncate text-caption text-secondary tabular-nums">
                        {item.typeLabel}
                        {item.updatedAt ? ` · ${shortTime(item.updatedAt)}` : ""}
                      </span>
                    </span>
                  </button>
                  <div className="absolute end-1.5 top-1.5 flex items-center gap-0.5 opacity-0 transition-opacity duration-fast group-hover/item:opacity-100 group-focus-within/item:opacity-100 group-has-[[aria-expanded=true]]/item:opacity-100 pointer-coarse:opacity-100">
                    <button
                      type="button"
                      aria-label={`Quick peek ${item.title}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        triggerQuickPeek(visibleItems, index)
                      }}
                      className={cn(buttonClass("ghost-muted", "icon-xs"), "bg-surface-1 shadow-sm")}
                    >
                      <Eye className="size-3.5" />
                    </button>
                    <ItemActionsMenu
                      item={item}
                      onOpen={() => openItemTab(item)}
                      onQuickPeek={() => triggerQuickPeek(visibleItems, index)}
                      onCopyLink={() => copyItemLink(item)}
                      onDelete={item.source === "artifact" ? () => removeArtifact(item) : undefined}
                      className="bg-surface-1 shadow-sm"
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {visibleItems.map((item, index) => {
                const session = item.channelId ? sessionById.get(item.channelId) : undefined
                const glyph = session ? glyphOf(session) : null
                const GlyphIcon = glyph?.Icon
                return (
                  <li
                    key={item.id}
                    className="group/item relative flex items-center gap-3 rounded-xl px-2 py-1.5 transition-[background-color] duration-fast hover:bg-fill-ghost-hover has-[[aria-expanded=true]]:bg-fill-ghost-hover"
                  >
                    <MiniPreview item={item} compact />
                    <span className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => openItemTab(item)}
                        onKeyDown={(e) => {
                          if (e.key === " ") {
                            e.preventDefault()
                            triggerQuickPeek(visibleItems, index)
                          }
                        }}
                        className="block max-w-full cursor-pointer truncate rounded-sm text-start text-body font-control text-primary outline-none before:absolute before:inset-0 before:rounded-xl focus-visible:before:shadow-focus"
                      >
                        {item.title}
                      </button>
                      <span className="flex items-center gap-1 truncate text-footnote text-secondary tabular-nums">
                        <span className="truncate">
                          {item.typeLabel}
                          {item.meta && item.meta !== item.typeLabel ? ` · ${item.meta}` : ""}
                          {item.updatedAt ? ` · ${shortTime(item.updatedAt)}` : ""}
                        </span>
                        {session && GlyphIcon && glyph && (
                          <span
                            className="inline-flex shrink-0 items-center gap-1 text-caption text-muted"
                            title={item.channelId === MAIN_THREAD_ID ? "Everything" : titleOf(session)}
                          >
                            <span>·</span>
                            <GlyphIcon className={cn("size-3 shrink-0", glyph.hue)} />
                          </span>
                        )}
                      </span>
                    </span>
                    <div className="relative z-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-fast group-hover/item:opacity-100 group-focus-within/item:opacity-100 group-has-[[aria-expanded=true]]/item:opacity-100 pointer-coarse:opacity-100">
                      <button
                        type="button"
                        aria-label={`Quick peek ${item.title}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          triggerQuickPeek(visibleItems, index)
                        }}
                        className={buttonClass("ghost-muted", "icon-xs")}
                      >
                        <Eye className="size-3.5" />
                      </button>
                      <ItemActionsMenu
                        item={item}
                        onOpen={() => openItemTab(item)}
                        onQuickPeek={() => triggerQuickPeek(visibleItems, index)}
                        onCopyLink={() => copyItemLink(item)}
                        onDelete={
                          item.source === "artifact" ? () => removeArtifact(item) : undefined
                        }
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
