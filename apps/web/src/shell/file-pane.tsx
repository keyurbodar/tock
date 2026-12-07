import type { WorkspaceRevision } from "@tock/protocol"
import { Dynamic } from "@solidjs/web"
import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { Button, IconButton, Pressable } from "~/components/ui/button"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { Input } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { confirm } from "~/components/ui/overlays"
import { ScrollArea } from "~/components/ui/scroll-area"
import { SegmentedControl, SegmentedControlItem } from "~/components/ui/segmented-control"
import { toast } from "~/components/ui/toast"
import { behavior } from "~/lib/behavior"
import { highlightCode, SUGAR_HIGH } from "~/lib/code-highlight"
import { lazyModule } from "~/lib/lazy"
import { rpc } from "~/lib/rpc"
import { cn } from "~/lib/utils"

const [markdownMod, setMarkdownMod] = createSignal<typeof import("~/components/ChatMarkdown")>()
const loadChatMarkdown = lazyModule(() =>
  import("~/components/ChatMarkdown").then((mod) => void setMarkdownMod(() => mod)),
)
import { FilePreview } from "../chat/file-card"
import { app, selectedChat } from "../state/app"
import {
  closePane,
  openFile,
  openFilesBrowser,
  openWorkspaceFile,
  refreshWorkspace,
  workspace,
  type WorkspaceFile,
} from "../state/workspace"
import {
  buildWorkspaceTree,
  formatFileSize,
  formatWorkspaceBreadcrumb,
  type TreeFileRef,
  type WorkspaceTreeFolder,
  type WorkspaceTreeNode,
} from "../state/workspace-tree"
import type { ConfirmQuestion } from "./confirm-dialog"

type ViewMode = "preview" | "code" | "raw"

interface LoadedWorkspaceFile {
  readonly path: string
  readonly content: string | null
  readonly size: number
  readonly updatedAt: number
  readonly revisions: readonly WorkspaceRevision[]
}

const isMarkdownFile = (name: string): boolean => /\.(md|markdown|mdx)$/i.test(name)

const languageOfFile = (name: string): string => {
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "text"
}

const folderOfWorkspacePath = (path: string): string => {
  const rel = path.replace(/^\/workspace\/?/, "")
  const idx = rel.lastIndexOf("/")
  return idx > 0 ? rel.slice(0, idx) : ""
}

const channelIdOfWorkspacePath = (path: string): string | null => {
  const match = /^\/workspace\/channels\/([^/]+)(?:\/|$)/.exec(path)
  return match ? match[1]! : null
}

function formatRevisionTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return ""
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return "just now"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  return new Date(ts).toLocaleDateString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
}

function filterTree(folders: readonly WorkspaceTreeFolder[], needle: string): WorkspaceTreeFolder[] {
  const q = needle.trim().toLowerCase()
  if (!q) return [...folders]

  const filterNode = (node: WorkspaceTreeNode): WorkspaceTreeNode | null => {
    if (node.kind === "file") {
      const hay = `${node.file.name} ${node.file.breadcrumb}`.toLowerCase()
      return hay.includes(q) ? node : null
    }
    const kept = node.children.map(filterNode).filter((child): child is WorkspaceTreeNode => child !== null)
    if (kept.length === 0) return null
    const fileCount = kept.reduce((sum, child) => sum + (child.kind === "file" ? 1 : child.fileCount), 0)
    return { ...node, defaultExpanded: true, fileCount, children: kept }
  }

  return folders.map(filterNode).filter((node): node is WorkspaceTreeFolder => node !== null && node.kind === "folder")
}

function triggerTextDownload(name: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
  const href = URL.createObjectURL(blob)
  setTimeout(() => URL.revokeObjectURL(href), behavior.undoMs)
  const anchor = document.createElement("a")
  anchor.href = href
  anchor.download = name
  anchor.click()
}

function TreeRow(props: {
  node: WorkspaceTreeNode
  depth: number
  expanded: Readonly<Record<string, boolean>>
  onToggle: (id: string, current: boolean) => void
  forceExpand: boolean
}) {
  const open = () => {
    if (props.node.kind !== "folder") return false
    if (props.forceExpand) return true
    const explicit = props.expanded[props.node.id]
    return explicit !== undefined ? explicit : props.node.defaultExpanded
  }

  const indentStyle = () => ({ "padding-inline-start": `${8 + props.depth * 14}px` })

  const openItem = (file: TreeFileRef) => {
    if (file.source === "workspace") openWorkspaceFile(file.path)
    else openFile(file.id)
  }

  return (
    <Switch>
      <Match when={props.node.kind === "folder" && props.node} keyed>
        {(folder) => (
          <li>
            <Collapsible open={open()} onOpenChange={(next) => props.onToggle(folder.id, !next)}>
              <CollapsibleTrigger
                class="flex h-8 w-full items-center gap-1.5 rounded-lg pe-2.5 text-start text-body text-primary outline-hidden transition-[background-color] duration-fast hover:bg-fill-ghost-hover focus-visible:shadow-focus"
                style={indentStyle()}
              >
                <Icon class="size-3.5 shrink-0 text-secondary" name={open() ? "caret-down" : "caret-right"} />
                <Icon class="size-4 shrink-0 text-secondary" name={open() ? "folder" : "folder-simple"} />
                <span class={cn("min-w-0 flex-1 truncate", folder.zone === "current-channel" && "font-control")}>
                  {folder.name}
                </span>
                <span class="shrink-0 text-caption tabular-nums text-muted">{folder.fileCount}</span>
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <ul class="m-0 flex list-none flex-col gap-0.5 p-0">
                  <For each={folder.children}>
                    {(child) => (
                      <TreeRow
                        node={child}
                        depth={props.depth + 1}
                        expanded={props.expanded}
                        onToggle={props.onToggle}
                        forceExpand={props.forceExpand}
                      />
                    )}
                  </For>
                </ul>
              </CollapsiblePanel>
            </Collapsible>
          </li>
        )}
      </Match>
      <Match when={props.node.kind === "file" && props.node} keyed>
        {(leaf) => {
          const active = () =>
            leaf.file.source === "workspace"
              ? workspace.workspaceFile === leaf.file.path
              : workspace.file === leaf.file.id
          return (
            <li>
              <Pressable
                class={cn(
                  "flex h-8 w-full items-center gap-2 rounded-lg pe-2.5 text-start text-body outline-hidden transition-[background-color] duration-fast focus-visible:shadow-focus",
                  active()
                    ? "bg-fill-ghost-selected text-primary"
                    : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                )}
                style={indentStyle()}
                onClick={() => openItem(leaf.file)}
              >
                <span class="flex size-4 shrink-0 items-center justify-center">
                  <PierreEntryIcon pathValue={leaf.file.name} kind="file" class="size-4" />
                </span>
                <span class="min-w-0 flex-1 truncate text-primary">{leaf.file.name}</span>
                <span class="shrink-0 text-caption tabular-nums text-muted">
                  {leaf.file.source === "workspace" ? formatFileSize(leaf.file.size) : leaf.file.meta}
                </span>
              </Pressable>
            </li>
          )
        }}
      </Match>
    </Switch>
  )
}

function WorkspaceTreeBrowser() {
  const [filter, setFilter] = createSignal("")
  const [expanded, setExpanded] = createSignal<Record<string, boolean>>({})

  const tree = createMemo(() =>
    buildWorkspaceTree({
      workspaceFiles: workspace.workspaceFiles,
      files: workspace.files,
      sessions: app.sessions,
      currentChannelId: selectedChat(),
    }),
  )

  const filtered = createMemo(() => filterTree(tree(), filter()))
  const totalCount = createMemo(() => tree().reduce((sum, folder) => sum + folder.fileCount, 0))

  const toggle = (id: string, current: boolean) => {
    setExpanded((prev) => ({ ...prev, [id]: !current }))
  }

  return (
    <div class="flex h-full flex-col">
      <div class="flex h-12 flex-none items-center justify-between gap-sm px-lg pt-md pb-sm">
        <span class="flex min-w-0 items-center gap-sm">
          <h2 class="m-0 min-w-0 truncate text-body font-control text-primary">Files</h2>
          <Show when={totalCount() > 0}>
            <span class="text-caption tabular-nums text-secondary">{totalCount()}</span>
          </Show>
        </span>
        <span class="flex items-center gap-1">
          <IconButton variant="ghost-muted" label="Refresh files" onClick={() => void refreshWorkspace()}>
            <Icon class="size-4.5" name="arrow-clockwise" />
          </IconButton>
          <IconButton variant="ghost" label="Hide files" onClick={closePane}>
            <Icon class="size-5" name="x" />
          </IconButton>
        </span>
      </div>
      <div class="flex-none px-lg pb-sm">
        <div class="relative flex items-center">
          <Icon class="pointer-events-none absolute start-3 size-4 text-secondary" name="magnifying-glass" />
          <Input
            bare
            aria-label="Filter files"
            placeholder="Filter files…"
            value={filter()}
            onValueChange={setFilter}
            class="h-8.5 w-full rounded-lg border border-hairline bg-fill-field ps-8.5 pe-3 text-base text-primary placeholder:text-muted outline-none focus:border-fill-accent focus:shadow-focus pointer-fine:text-body"
          />
        </div>
      </div>
      <ScrollArea class="flex-1">
        <div class="px-sm pb-6">
          <Show
            when={filtered().length > 0}
            fallback={
              <div class="flex flex-col items-center gap-2 px-6 py-12 text-center">
                <Icon class="size-6 text-muted" name="folder-simple" />
                <p class="m-0 text-body text-secondary">
                  {filter().trim() ? "No files match your filter." : "No workspace files yet."}
                </p>
                <Show when={!filter().trim()}>
                  <p class="m-0 max-w-64 text-footnote text-muted">
                    Files created in channels or shared folders appear here automatically.
                  </p>
                </Show>
              </div>
            }
          >
            <ul class="m-0 flex list-none flex-col gap-0.5 p-0" aria-label="Workspace files">
              <For each={filtered()}>
                {(folder) => (
                  <TreeRow
                    node={folder}
                    depth={0}
                    expanded={expanded()}
                    onToggle={toggle}
                    forceExpand={filter().trim().length > 0}
                  />
                )}
              </For>
            </ul>
          </Show>
        </div>
      </ScrollArea>
    </div>
  )
}

function WorkspaceFileViewer(props: { path: string }) {
  const [loaded, setLoaded] = createSignal<LoadedWorkspaceFile | null>(null)
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)
  const [viewMode, setViewMode] = createSignal<ViewMode>("code")
  const [historyOpen, setHistoryOpen] = createSignal(false)
  const [busyAction, setBusyAction] = createSignal(false)

  const fileName = () => props.path.slice(props.path.lastIndexOf("/") + 1)
  const markdown = () => isMarkdownFile(fileName())
  const breadcrumb = () =>
    formatWorkspaceBreadcrumb(
      { folder: folderOfWorkspacePath(props.path), channelId: channelIdOfWorkspacePath(props.path) },
      app.sessions,
    )

  createEffect(
    () => [props.path, workspace.workspaceVersion] as const,
    ([path]) => {
      let cancelled = false
      setLoading(true)
      setError(null)
      const isMd = isMarkdownFile(path)
      setViewMode(isMd ? "preview" : "code")
      if (isMd) void loadChatMarkdown()
      void rpc
        .call("workspace.read", { path, includeHistory: true })
        .then((res) => {
          if (cancelled) return
          setLoaded({
            path: res.path,
            content: res.content,
            size: res.size,
            updatedAt: res.updatedAt,
            revisions: res.revisions ?? [],
          })
          setLoading(false)
        })
        .catch((err) => {
          if (cancelled) return
          setError(err instanceof Error ? err.message : String(err))
          setLoading(false)
        })
      return () => {
        cancelled = true
      }
    },
  )

  const highlighted = createMemo(() => {
    const content = loaded()?.content
    if (content === null || content === undefined) return ""
    return highlightCode(content, languageOfFile(fileName()))
  })

  const handleDownload = () => {
    const content = loaded()?.content
    if (content === null || content === undefined) return
    triggerTextDownload(fileName(), content)
  }

  const handleRollback = async (revisionId: number) => {
    if (busyAction()) return
    setBusyAction(true)
    try {
      const next = await rpc.call("workspace.rollback", { path: props.path, revisionId })
      const refreshed = await rpc.call("workspace.read", { path: props.path, includeHistory: true })
      setLoaded({
        path: refreshed.path,
        content: refreshed.content ?? next.content,
        size: refreshed.size,
        updatedAt: refreshed.updatedAt,
        revisions: refreshed.revisions ?? [],
      })
      toast({ type: "success", title: `Rolled back ${fileName()}` })
    } catch (err) {
      toast({ type: "error", title: "Rollback failed", description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAction(false)
    }
  }

  const handleDelete = async () => {
    if (busyAction()) return
    const ok = await confirm({
      title: `Delete ${fileName()}?`,
      description: `${props.path} and its revision history will be removed permanently.`,
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      variant: "destructive",
    } as ConfirmQuestion)
    if (!ok) return
    setBusyAction(true)
    try {
      const res = await rpc.call("workspace.delete", { path: props.path })
      if (res.deleted) {
        toast({ type: "info", title: `Deleted ${fileName()}` })
        openFilesBrowser()
        void refreshWorkspace()
      }
    } catch (err) {
      toast({ type: "error", title: "Delete failed", description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAction(false)
    }
  }

  return (
    <div class="flex h-full flex-col">
      <div class="flex min-h-13 flex-none items-center gap-1 border-b border-hairline ps-2 pe-2.5 py-1.5">
        <IconButton variant="ghost" label="Back to files" onClick={openFilesBrowser}>
          <Icon class="size-4.5" name="caret-left" />
        </IconButton>
        <div class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-body font-control text-primary" title={props.path}>
            {fileName()}
          </span>
          <span class="truncate text-caption text-secondary">
            {breadcrumb()}
            <Show when={loaded() && loaded()!.size > 0}> · {formatFileSize(loaded()!.size)}</Show>
          </span>
        </div>
        <IconButton
          variant={historyOpen() ? "secondary" : "ghost-muted"}
          label="Revision history"
          onClick={() => setHistoryOpen((prev) => !prev)}
        >
          <Icon class="size-4.5" name="clock" />
        </IconButton>
        <IconButton
          variant="ghost-muted"
          label="Download file"
          disabled={loaded()?.content === null || loaded()?.content === undefined}
          onClick={handleDownload}
        >
          <Icon class="size-4.5" name="download-simple" />
        </IconButton>
        <IconButton variant="ghost-muted" label="Delete file" disabled={busyAction()} onClick={() => void handleDelete()}>
          <Icon class="size-4.5" name="trash" />
        </IconButton>
        <IconButton variant="ghost" label="Close file" onClick={closePane}>
          <Icon class="size-5" name="x" />
        </IconButton>
      </div>

      <div class="flex flex-none items-center justify-between gap-2 border-b border-hairline px-3 py-1.5">
        <SegmentedControl
          aria-label="File view mode"
          value={viewMode()}
          onValueChange={(value) => void (value && setViewMode(value as ViewMode))}
        >
          <Show when={markdown()}>
            <SegmentedControlItem value="preview">Preview</SegmentedControlItem>
          </Show>
          <SegmentedControlItem value="code">Code</SegmentedControlItem>
          <SegmentedControlItem value="raw">Raw</SegmentedControlItem>
        </SegmentedControl>
        <Show when={(loaded()?.revisions.length ?? 0) > 0}>
          <Button size="xs" variant="ghost" onClick={() => setHistoryOpen((prev) => !prev)}>
            {loaded()!.revisions.length} {loaded()!.revisions.length === 1 ? "revision" : "revisions"}
          </Button>
        </Show>
      </div>

      <Show when={historyOpen()}>
        <div class="max-h-48 flex-none overflow-y-auto border-b border-hairline bg-surface-2 px-3 py-2">
          <div class="mb-1.5 flex items-center justify-between">
            <span class="text-footnote font-control text-primary">Revision History</span>
            <IconButton size="icon-xs" variant="ghost-muted" label="Close history" onClick={() => setHistoryOpen(false)}>
              <Icon class="size-3.5" name="x" />
            </IconButton>
          </div>
          <Show
            when={(loaded()?.revisions.length ?? 0) > 0}
            fallback={<p class="m-0 py-1 text-caption text-secondary">No previous revisions recorded yet.</p>}
          >
            <ul class="m-0 flex list-none flex-col gap-1 p-0">
              <For each={loaded()?.revisions ?? []}>
                {(rev) => (
                  <li class="flex items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-fill-ghost-hover">
                    <span class="flex min-w-0 flex-col">
                      <span class="text-caption text-primary">Revision #{rev.id}</span>
                      <span class="text-2xs text-secondary">
                        {formatRevisionTime(rev.createdAt)} · {formatFileSize(rev.patchBytes)} diff
                      </span>
                    </span>
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={busyAction()}
                      onClick={() => void handleRollback(rev.id)}
                    >
                      Rollback
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      </Show>

      <ScrollArea class="flex-1">
        <Switch>
          <Match when={loading()}>
            <div class="flex flex-col gap-2 p-4">
              <i class="h-4 w-[55%] animate-skeleton rounded-md bg-fill-ghost-hover" />
              <i class="h-4 w-[80%] animate-skeleton rounded-md bg-fill-ghost-hover" />
              <i class="h-4 w-[65%] animate-skeleton rounded-md bg-fill-ghost-hover" />
            </div>
          </Match>
          <Match when={error()}>
            {(msg) => (
              <div class="p-6 text-body text-danger" role="alert">
                {msg()}
              </div>
            )}
          </Match>
          <Match when={loaded()?.content === null}>
            <div class="p-6 text-body text-secondary">This file no longer exists in the workspace.</div>
          </Match>
          <Match when={viewMode() === "preview" && markdown()}>
            <div class="p-5">
              <Show
                when={markdownMod()}
                fallback={
                  <pre class="m-0 whitespace-pre-wrap break-words font-mono text-code text-primary">
                    {loaded()?.content ?? ""}
                  </pre>
                }
              >
                {(mod) => <Dynamic component={mod().ChatMarkdown} text={loaded()?.content ?? ""} />}
              </Show>
            </div>
          </Match>
          <Match when={viewMode() === "raw"}>
            <pre class="m-0 whitespace-pre-wrap break-words p-4 font-mono text-code text-primary">
              {loaded()?.content ?? ""}
            </pre>
          </Match>
          <Match when={true}>
            <div class={cn("chat-markdown-shiki p-4", SUGAR_HIGH)}>
              <pre class="m-0 overflow-x-auto font-mono text-code leading-relaxed">
                <code innerHTML={highlighted()} />
              </pre>
            </div>
          </Match>
        </Switch>
      </ScrollArea>
    </div>
  )
}

function StoredFileViewer(props: { file: WorkspaceFile }) {
  const download = () => {
    const anchor = document.createElement("a")
    anchor.href = `/api/files/${props.file.id}`
    anchor.download = props.file.name
    anchor.click()
  }

  return (
    <div class="flex h-full flex-col">
      <div class="flex h-13 flex-none items-center gap-1.5 border-b border-hairline ps-2 pe-2.5">
        <IconButton variant="ghost" label="Back to files" onClick={openFilesBrowser}>
          <Icon class="size-4.5" name="caret-left" />
        </IconButton>
        <span class="min-w-0 flex-1 truncate text-heading text-primary">{props.file.name}</span>
        <span class="me-1.5 text-caption text-secondary">{props.file.meta}</span>
        <IconButton variant="ghost-muted" label="Download" onClick={download}>
          <Icon name="download-simple" />
        </IconButton>
        <IconButton variant="ghost" label="Close file" onClick={closePane}>
          <Icon class="size-5" name="x" />
        </IconButton>
      </div>
      <ScrollArea class="flex-1">
        <div class="grid place-items-center p-4">
          <FilePreview file={props.file} large />
        </div>
      </ScrollArea>
    </div>
  )
}

export function FilePane() {
  const storedFile = () => workspace.files.find((f) => f.id === workspace.file)
  return (
    <Switch fallback={<WorkspaceTreeBrowser />}>
      <Match when={workspace.workspaceFile} keyed>
        {(path) => <WorkspaceFileViewer path={path} />}
      </Match>
      <Match when={storedFile()} keyed>
        {(f) => <StoredFileViewer file={f} />}
      </Match>
    </Switch>
  )
}
