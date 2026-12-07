import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { buttonClass, IconButton, Pressable } from "~/components/ui/button"
import { writeTextToClipboard } from "~/components/ui/copy"
import { Input } from "~/components/ui/field"
import { Icon, type IconName } from "~/components/ui/icon"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { ScrollArea } from "~/components/ui/scroll-area"
import { SegmentedControl, SegmentedControlItem } from "~/components/ui/segmented-control"
import { toast } from "~/components/ui/toast"
import { Toolbar } from "~/components/ui/toolbar"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import { selectedChat } from "~/state/app"
import {
  deleteArtifactById,
  openQuickPeek,
  openRightTab,
  workspace,
  type ArtifactSummary,
  type RightSidebarTab,
  type WorkspaceFile,
  type WorkspacePathEntry,
} from "~/state/workspace"
import { fileKindFromName, formatFileSize } from "~/state/workspace-tree"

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

const SORT_LABELS: Record<SortMode, string> = {
  recent: "Recent",
  az: "A to Z",
  za: "Z to A",
}

const TYPE_LABELS: Record<TypeFilter, string> = {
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

function channelFromWorkspacePath(path: string): string | null {
  const cleaned = path.replace(/^\/+/, "").replace(/^workspace\/+/, "")
  if (!cleaned.startsWith("channels/")) return null
  const seg = cleaned.slice("channels/".length).split("/")[0]
  return normalizeChannelId(seg)
}

function basename(path: string): string {
  const parts = path.split("/").filter(Boolean)
  return parts[parts.length - 1] ?? path
}

function classifyArtifact(artifact: ArtifactSummary): {
  category: Exclude<TypeFilter, "all">
  previewKind: PreviewKind
  typeLabel: string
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
  category: Exclude<TypeFilter, "all">
  previewKind: PreviewKind
  typeLabel: string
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

function iconForPreview(kind: PreviewKind): { icon: IconName; chip: string; ink: string } {
  switch (kind) {
    case "dashboard":
      return { icon: "chart-bar", chip: "bg-kind-violet", ink: "text-tint-violet" }
    case "webpage":
      return { icon: "globe", chip: "bg-kind-orange", ink: "text-tint-orange" }
    case "markdown":
      return { icon: "file-text", chip: "bg-kind-blue", ink: "text-tint-blue" }
    case "pdf":
      return { icon: "file-pdf", chip: "bg-tint-red", ink: "text-tint-red" }
    case "image":
      return { icon: "image", chip: "bg-tint-aqua", ink: "text-tint-aqua" }
    case "code":
      return { icon: "code", chip: "bg-neutral", ink: "text-secondary" }
    case "table":
      return { icon: "sheet", chip: "bg-tint-green", ink: "text-tint-green" }
    default:
      return { icon: "file", chip: "bg-neutral", ink: "text-secondary" }
  }
}

function isChangedToday(updatedAt: number): boolean {
  if (!updatedAt || !Number.isFinite(updatedAt)) return false
  const now = new Date()
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return updatedAt >= startOfDay
}

function MiniPreview(props: { item: UnifiedFileItem; compact?: boolean }) {
  const badge = () => iconForPreview(props.item.previewKind)
  const heightCls = () => (props.compact ? "h-11 w-16 rounded-md" : "h-22 w-full rounded-t-card")

  return (
    <div
      class={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border-b border-hairline bg-surface-2",
        props.compact && "border-b-0 shadow-card-ring",
        heightCls(),
      )}
    >
      <Switch>
        <Match when={props.item.previewKind === "image" && props.item.imageUrl}>
          <img
            src={props.item.imageUrl}
            alt=""
            loading="lazy"
            class="size-full object-cover"
          />
        </Match>

        <Match when={props.item.previewKind === "dashboard" || props.item.previewKind === "table"}>
          <div class={cn("flex size-full items-end justify-center gap-1.5 px-3 pb-2.5 pt-3", badge().chip)}>
            <span class="h-[42%] w-2 rounded-t-xs bg-fill-accent opacity-70" />
            <span class="h-[78%] w-2 rounded-t-xs bg-fill-accent" />
            <span class="h-[56%] w-2 rounded-t-xs bg-fill-brand opacity-85" />
            <span class="h-[88%] w-2 rounded-t-xs bg-fill-success opacity-80" />
            <Show when={!props.compact}>
              <span class="h-[64%] w-2 rounded-t-xs bg-fill-accent opacity-60" />
            </Show>
          </div>
        </Match>

        <Match when={props.item.previewKind === "webpage"}>
          <div class={cn("flex size-full flex-col justify-between p-2", badge().chip)}>
            <div class="flex items-center gap-1">
              <span class="size-1.5 rounded-full bg-ink-muted" />
              <span class="size-1.5 rounded-full bg-ink-muted" />
              <span class="ms-1 h-1 flex-1 rounded-full bg-fill-secondary" />
            </div>
            <div class="flex flex-1 flex-col gap-1 pt-1.5">
              <span class="h-2.5 w-3/4 rounded-xs bg-surface-1" />
              <div class="grid flex-1 grid-cols-2 gap-1">
                <span class="rounded-xs bg-surface-2" />
                <span class="rounded-xs bg-surface-2" />
              </div>
            </div>
          </div>
        </Match>

        <Match when={props.item.previewKind === "markdown" || props.item.previewKind === "pdf"}>
          <div class={cn("flex size-full items-center justify-center p-2", badge().chip)}>
            <div class="flex h-full w-[76%] flex-col gap-1 rounded-xs border border-hairline bg-surface-1 p-1.5 shadow-sm">
              <span class="h-1 w-2/3 rounded-full bg-ink-secondary" />
              <span class="h-0.5 w-full rounded-full bg-ink-muted" />
              <span class="h-0.5 w-5/6 rounded-full bg-ink-muted" />
              <Show when={!props.compact}>
                <span class="h-0.5 w-4/5 rounded-full bg-ink-muted" />
                <span class="mt-auto h-1 w-1/2 rounded-full bg-line" />
              </Show>
            </div>
          </div>
        </Match>

        <Match when={true}>
          <div class={cn("grid size-full place-items-center", badge().chip)}>
            <Icon name={badge().icon} class={cn(props.compact ? "size-4" : "size-5", badge().ink)} />
          </div>
        </Match>
      </Switch>

      <Show when={!props.compact}>
        <span
          class={cn(
            "absolute start-2 bottom-2 grid size-5.5 place-items-center rounded-md bg-surface-1 shadow-sm",
            badge().ink,
          )}
        >
          <Icon name={badge().icon} class="size-3.5" />
        </span>
      </Show>
    </div>
  )
}

function toRightTabPayload(item: UnifiedFileItem): RightSidebarTab {
  const icon = iconForPreview(item.previewKind).icon
  if (item.source === "artifact" && item.artifactId) {
    return {
      id: `artifact:${item.artifactId}`,
      kind: "artifact",
      title: item.title,
      subtitle: item.typeLabel,
      icon,
      artifactId: item.artifactId,
    }
  }
  if (item.source === "workspace" && item.filePath) {
    return {
      id: `file:${item.filePath}`,
      kind: "file",
      title: item.title,
      subtitle: item.meta || item.typeLabel,
      icon,
      filePath: item.filePath,
    }
  }
  const fileUrl = item.fileId ? `/api/files/${encodeURIComponent(item.fileId)}` : undefined
  return {
    id: `file:${item.fileId ?? item.id}`,
    kind: "file",
    title: item.title,
    subtitle: item.meta || item.typeLabel,
    icon,
    fileUrl,
    mime: item.mime,
  }
}

function ItemActionsMenu(props: {
  item: UnifiedFileItem
  onOpen: () => void
  onQuickPeek: () => void
  onCopyLink: () => void
  onDelete?: () => void
  class?: string
}) {
  return (
    <Menu
      onAction={(val) => {
        if (val === "open") props.onOpen()
        else if (val === "preview") props.onQuickPeek()
        else if (val === "copy") props.onCopyLink()
        else if (val === "delete") props.onDelete?.()
      }}
    >
      <MenuTrigger
        aria-label={`More options for ${props.item.title}`}
        class={cn(buttonClass("ghost-muted", "icon-xs"), props.class)}
      >
        <Icon name="dots-three" class="size-4" />
      </MenuTrigger>
      <MenuContent align="end" width="content">
        <MenuItem value="open">
          <Icon name="arrow-square-out" />
          Open in tab
        </MenuItem>
        <MenuItem value="preview">
          <Icon name="eye" />
          Preview
        </MenuItem>
        <MenuItem value="copy">
          <Icon name="link-simple" />
          Copy link
        </MenuItem>
        <Show when={props.onDelete}>
          <MenuSeparator />
          <MenuItem value="delete" variant="destructive">
            <Icon name="trash" />
            Delete
          </MenuItem>
        </Show>
      </MenuContent>
    </Menu>
  )
}

export function FilesTab() {
  const [scope, setScope] = createSignal<Scope>("all")
  const [sort, setSort] = createSignal<SortMode>("recent")
  const [typeFilter, setTypeFilter] = createSignal<TypeFilter>("all")
  const [viewMode, setViewMode] = createSignal<ViewMode>("list")
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [query, setQuery] = createSignal("")

  let searchInputRef: HTMLInputElement | undefined

  const currentChannel = () => normalizeChannelId(selectedChat())

  const unifiedItems = createMemo<UnifiedFileItem[]>(() => {
    const out: UnifiedFileItem[] = []
    const seenIds = new Set<string>()
    const seenPaths = new Set<string>()
    const seenNamesByChannel = new Set<string>()

    const artifacts = workspace.artifacts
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

    const wsFiles = (workspace.workspaceFiles ?? []) as readonly WorkspacePathEntry[]
    for (const entry of wsFiles) {
      const path = entry.path?.trim()
      if (!path) continue
      if (path.startsWith("/workspace/.scratch/") || path === "/workspace/.scratch") continue
      if (seenPaths.has(path)) continue
      seenPaths.add(path)
      const name = basename(path)
      const ch = channelFromWorkspacePath(path)
      seenNamesByChannel.add(`${ch ?? "__shared__"}:${name.toLowerCase()}`)
      const info = classifyFile(name)
      out.push({
        id: `workspace:${path}`,
        source: "workspace",
        title: name,
        category: info.category,
        previewKind: info.previewKind,
        typeLabel: info.typeLabel,
        meta: formatFileSize(entry.size),
        channelId: ch,
        updatedAt: entry.updatedAt || 0,
        hidden: false,
        filePath: path,
      })
    }

    const uploaded = (workspace.files ?? []) as readonly WorkspaceFile[]
    for (const file of uploaded) {
      if (!file?.id || !file.name || seenIds.has(`file:${file.id}`)) continue
      const ch = normalizeChannelId(file.sessionId)
      const dedupeKey = `${ch ?? "__shared__"}:${file.name.toLowerCase()}`
      if (seenNamesByChannel.has(dedupeKey)) continue
      seenIds.add(`file:${file.id}`)
      seenNamesByChannel.add(dedupeKey)
      const info = classifyFile(file.name, file.mime)
      const isImage = info.previewKind === "image"
      out.push({
        id: `file:${file.id}`,
        source: "file",
        title: file.title || file.name,
        category: info.category,
        previewKind: info.previewKind,
        typeLabel: info.typeLabel,
        meta: file.meta || formatFileSize(file.size),
        channelId: ch,
        updatedAt: file.updatedAt || 0,
        hidden: false,
        fileId: file.id,
        mime: file.mime,
        imageUrl: isImage ? `/api/files/${encodeURIComponent(file.id)}` : undefined,
      })
    }

    return out
  })

  const scopedItems = createMemo(() => {
    const sc = scope()
    const ch = currentChannel()
    return unifiedItems().filter((item) => {
      if (sc === "hidden") return item.hidden
      if (item.hidden) return false
      if (sc === "channel" && ch) {
        return item.channelId === ch || item.channelId === null
      }
      return true
    })
  })

  const changedToday = createMemo(() =>
    scopedItems()
      .filter((item) => isChangedToday(item.updatedAt))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 12),
  )

  const visibleItems = createMemo(() => {
    const q = query().trim().toLowerCase()
    const tf = typeFilter()
    const filtered = scopedItems().filter((item) => {
      if (tf !== "all" && item.category !== tf) return false
      if (q) {
        const hay = `${item.title} ${item.typeLabel} ${item.filePath ?? ""}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    const mode = sort()
    return [...filtered].sort((a, b) => {
      if (mode === "az") return a.title.localeCompare(b.title)
      if (mode === "za") return b.title.localeCompare(a.title)
      return b.updatedAt - a.updatedAt || a.title.localeCompare(b.title)
    })
  })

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
    void writeTextToClipboard(target).then(
      () => toast({ type: "success", title: "Link copied" }),
      () => toast({ type: "error", title: "Couldn’t copy link" }),
    )
  }

  const removeArtifact = (item: UnifiedFileItem) => {
    if (!item.artifactId) return
    void Promise.resolve(deleteArtifactById(item.artifactId)).then(
      () => toast({ type: "success", title: `Deleted ${item.title}` }),
      () => toast({ type: "error", title: "Couldn’t delete artifact" }),
    )
  }

  const openSearch = () => {
    setSearchOpen(true)
    queueMicrotask(() => searchInputRef?.focus())
  }

  const closeSearch = () => {
    setQuery("")
    setSearchOpen(false)
  }

  return (
    <div class="flex h-full min-h-0 flex-col">
      <div class="flex flex-none items-center px-lg pt-sm pb-2">
        <SegmentedControl
          aria-label="Scope of files and artifacts"
          value={scope()}
          onValueChange={(val) => void (val && setScope(val as Scope))}
        >
          <SegmentedControlItem value="channel">This channel</SegmentedControlItem>
          <SegmentedControlItem value="all">All</SegmentedControlItem>
          <SegmentedControlItem value="hidden">Hidden</SegmentedControlItem>
        </SegmentedControl>
      </div>

      <ScrollArea class="min-h-0 flex-1">
        <div class="px-lg pb-8">
          <Show when={changedToday().length > 0 && !searchOpen()}>
            <section aria-label="Changed today" class="mt-3 mb-4">
              <div class="mb-2.5 flex items-center gap-1.5">
                <h3 class="m-0 text-footnote font-header text-primary">Changed today</h3>
                <span class="text-caption text-muted tabular-nums">{changedToday().length}</span>
              </div>
              <div class="-mx-lg flex gap-2.5 overflow-x-auto px-lg pb-1.5">
                <For each={changedToday()} keyed={(item) => item.id}>
                  {(item, index) => (
                    <div class="group/card relative w-40 flex-none rounded-card bg-surface-1 shadow-card-ring transition-[background-color] duration-fast hover:bg-fill-card-hover">
                      <Pressable
                        onClick={() => openItemTab(item())}
                        onKeyDown={(e: KeyboardEvent) => {
                          if (e.key === " ") {
                            e.preventDefault()
                            triggerQuickPeek(changedToday(), index())
                          }
                        }}
                        class="flex w-full flex-col overflow-hidden rounded-card text-start outline-hidden focus-visible:shadow-focus"
                      >
                        <MiniPreview item={item()} />
                        <span class="flex flex-col gap-0.5 p-2.5">
                          <span class="truncate text-footnote font-control text-primary">{item().title}</span>
                          <span class="truncate text-caption text-muted tabular-nums">
                            {item().updatedAt ? shortTime(item().updatedAt) : item().typeLabel}
                          </span>
                        </span>
                      </Pressable>
                    </div>
                  )}
                </For>
              </div>
            </section>
          </Show>

          <Show
            when={!searchOpen()}
            fallback={
              <div class="mt-2 mb-3 flex items-center gap-1.5 rounded-lg bg-fill-field px-1.5 py-1 shadow-field-ring focus-within:shadow-focus">
                <IconButton
                  variant="ghost-muted"
                  size="icon-xs"
                  label="Back"
                  onClick={closeSearch}
                >
                  <Icon name="caret-left" class="size-4" />
                </IconButton>
                <Input
                  ref={(el: HTMLInputElement) => {
                    searchInputRef = el
                  }}
                  bare
                  aria-label="Search files and artifacts"
                  placeholder="Search files and artifacts..."
                  value={query()}
                  onValueChange={(v: string) => setQuery(v)}
                  onKeyDown={(e: KeyboardEvent) => {
                    if (e.key === "Escape") closeSearch()
                  }}
                  class="h-6 min-w-0 flex-1 bg-transparent text-base text-primary outline-none placeholder:text-muted pointer-fine:text-body"
                />
                <Show when={query()}>
                  <IconButton
                    variant="ghost-muted"
                    size="icon-xs"
                    label="Clear search"
                    onClick={() => {
                      setQuery("")
                      searchInputRef?.focus()
                    }}
                  >
                    <Icon name="x" class="size-3.5" />
                  </IconButton>
                </Show>
              </div>
            }
          >
            <Toolbar aria-label="File view options" class="mt-2 mb-2.5">
              <Menu onAction={(val) => setSort(val as SortMode)}>
                <MenuTrigger class={buttonClass("ghost", "sm", "-ms-2 gap-1")}>
                  <span>{SORT_LABELS[sort()]}</span>
                  <Icon name="caret-down" class="size-3.5 text-secondary" />
                </MenuTrigger>
                <MenuContent align="start" width="content">
                  <For each={["recent", "az", "za"] as const}>
                    {(mode) => (
                      <MenuItem value={mode}>
                        <span class="flex-1">{SORT_LABELS[mode]}</span>
                        <Show when={sort() === mode}>
                          <Icon name="check" class="size-3.5 text-accent" />
                        </Show>
                      </MenuItem>
                    )}
                  </For>
                </MenuContent>
              </Menu>

              <Menu onAction={(val) => setTypeFilter(val as TypeFilter)}>
                <MenuTrigger class={buttonClass("ghost", "sm", "gap-1")}>
                  <span>{TYPE_LABELS[typeFilter()]}</span>
                  <Icon name="caret-down" class="size-3.5 text-secondary" />
                </MenuTrigger>
                <MenuContent align="start" width="content">
                  <For each={["all", "dashboards", "pages", "markdown", "files"] as const}>
                    {(filter) => (
                      <MenuItem value={filter}>
                        <span class="flex-1">{TYPE_LABELS[filter]}</span>
                        <Show when={typeFilter() === filter}>
                          <Icon name="check" class="size-3.5 text-accent" />
                        </Show>
                      </MenuItem>
                    )}
                  </For>
                </MenuContent>
              </Menu>

              <div class="ms-auto flex items-center gap-0.5">
                <IconButton
                  variant="ghost-muted"
                  size="icon-sm"
                  label="Search files"
                  onClick={openSearch}
                >
                  <Icon name="magnifying-glass" class="size-4" />
                </IconButton>
                <IconButton
                  variant="ghost-muted"
                  size="icon-sm"
                  label={viewMode() === "list" ? "Switch to grid view" : "Switch to list view"}
                  onClick={() => setViewMode((m) => (m === "list" ? "grid" : "list"))}
                >
                  <Icon name={viewMode() === "list" ? "squares-four" : "list-checks"} class="size-4" />
                </IconButton>
              </div>
            </Toolbar>
          </Show>

          <Show
            when={visibleItems().length > 0}
            fallback={
              <div class="flex flex-col items-center gap-1.5 px-4 py-12 text-center">
                <Icon name="files" class="size-6 text-muted" />
                <p class="m-0 text-body font-control text-secondary">
                  {query().trim()
                    ? `No results for “${query().trim()}”`
                    : scope() === "hidden"
                      ? "No hidden files or artifacts"
                      : "No files or artifacts yet"}
                </p>
                <p class="m-0 text-footnote text-muted">
                  {query().trim()
                    ? "Try a different search term or type filter."
                    : "Files, documents, and live artifacts appear here automatically."}
                </p>
              </div>
            }
          >
            <Show
              when={viewMode() === "list"}
              fallback={
                <div class="grid grid-cols-2 gap-2.5">
                  <For each={visibleItems()} keyed={(item) => item.id}>
                    {(item, index) => (
                      <div class="group/item relative flex flex-col rounded-card bg-surface-1 shadow-card-ring transition-[background-color] duration-fast hover:bg-fill-card-hover has-[[aria-expanded=true]]:bg-fill-card-hover">
                        <Pressable
                          onClick={() => openItemTab(item())}
                          onKeyDown={(e: KeyboardEvent) => {
                            if (e.key === " ") {
                              e.preventDefault()
                              triggerQuickPeek(visibleItems(), index())
                            }
                          }}
                          class="flex flex-1 flex-col overflow-hidden rounded-card text-start outline-hidden focus-visible:shadow-focus"
                        >
                          <MiniPreview item={item()} />
                          <span class="flex flex-col gap-0.5 p-2.5">
                            <span class="truncate pe-5 text-footnote font-control text-primary">{item().title}</span>
                            <span class="truncate text-caption text-secondary tabular-nums">
                              {item().typeLabel}
                              <Show when={item().updatedAt}> · {shortTime(item().updatedAt)}</Show>
                            </span>
                          </span>
                        </Pressable>
                        <div class="absolute end-1.5 top-1.5 opacity-0 transition-opacity duration-fast group-hover/item:opacity-100 group-focus-within/item:opacity-100 group-has-[[aria-expanded=true]]/item:opacity-100 pointer-coarse:opacity-100">
                          <ItemActionsMenu
                            item={item()}
                            onOpen={() => openItemTab(item())}
                            onQuickPeek={() => triggerQuickPeek(visibleItems(), index())}
                            onCopyLink={() => copyItemLink(item())}
                            onDelete={item().source === "artifact" ? () => removeArtifact(item()) : undefined}
                            class="bg-surface-1 shadow-sm"
                          />
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              }
            >
              <ul class="m-0 flex list-none flex-col gap-1 p-0">
                <For each={visibleItems()} keyed={(item) => item.id}>
                  {(item, index) => (
                    <li class="group/item relative flex items-center gap-3 rounded-xl px-2 py-1.5 transition-[background-color] duration-fast hover:bg-fill-ghost-hover has-[[aria-expanded=true]]:bg-fill-ghost-hover">
                      <MiniPreview item={item()} compact />
                      <span class="min-w-0 flex-1">
                        <Pressable
                          onClick={() => openItemTab(item())}
                          onKeyDown={(e: KeyboardEvent) => {
                            if (e.key === " ") {
                              e.preventDefault()
                              triggerQuickPeek(visibleItems(), index())
                            }
                          }}
                          class="block max-w-full truncate rounded-sm text-start text-body font-control text-primary outline-none before:absolute before:inset-0 before:rounded-xl focus-visible:before:shadow-focus"
                        >
                          {item().title}
                        </Pressable>
                        <span class="block truncate text-footnote text-secondary tabular-nums">
                          {item().typeLabel}
                          <Show when={item().meta && item().meta !== item().typeLabel}> · {item().meta}</Show>
                          <Show when={item().updatedAt}> · {shortTime(item().updatedAt)}</Show>
                        </span>
                      </span>
                      <div class="relative z-1 opacity-0 transition-opacity duration-fast group-hover/item:opacity-100 group-focus-within/item:opacity-100 group-has-[[aria-expanded=true]]/item:opacity-100 pointer-coarse:opacity-100">
                        <ItemActionsMenu
                          item={item()}
                          onOpen={() => openItemTab(item())}
                          onQuickPeek={() => triggerQuickPeek(visibleItems(), index())}
                          onCopyLink={() => copyItemLink(item())}
                          onDelete={item().source === "artifact" ? () => removeArtifact(item()) : undefined}
                        />
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </Show>
        </div>
      </ScrollArea>
    </div>
  )
}
