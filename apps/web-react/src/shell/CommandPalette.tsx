import { Dialog } from "@base-ui/react/dialog"
import { MAIN_THREAD_ID, type ChannelTone } from "@tock/protocol"
import { Command } from "cmdk"
import {
  CalendarClock,
  CheckSquare,
  File,
  FileCode2,
  FolderOpen,
  Keyboard,
  Layers,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Sparkles,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { channelIconComponent, channelToneClass } from "~/lib/glyph"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import {
  createChannel,
  openThread,
  plainText,
  titleOf,
  useSessions,
} from "~/state/app-store"
import {
  useArtifactsQuery,
  useSchedulesQuery,
  useSessionSearchQuery,
  useStoredFilesQuery,
  useTasksQuery,
  useWorkspaceFilesQuery,
} from "~/state/queries"
import { useWorkspaceStore } from "~/state/workspace-store"
import { fileKindFromName, formatFileSize } from "~/state/workspace-tree"

export interface CommandPaletteProps {
  readonly onNavigateThread: (id: string) => void
}

const ITEM_CLASS =
  "flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-footnote text-primary outline-none transition-colors duration-fast data-[selected=true]:bg-fill-ghost-selected"

const GROUP_HEADING_CLASS =
  "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-muted"

export function CommandPalette({ onNavigateThread }: CommandPaletteProps) {
  const open = useWorkspaceStore((s) => s.paletteOpen)
  const setOpen = useWorkspaceStore((s) => s.setPaletteOpen)
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar)
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar)
  const selectRightTab = useWorkspaceStore((s) => s.selectRightTab)
  const setTaskTab = useWorkspaceStore((s) => s.setTaskTab)
  const openTaskTab = useWorkspaceStore((s) => s.openTaskTab)
  const openArtifactTab = useWorkspaceStore((s) => s.openArtifactTab)
  const openFileTab = useWorkspaceStore((s) => s.openFileTab)
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen)

  const [query, setQuery] = useState("")

  useEffect(() => {
    if (!open) setQuery("")
  }, [open])

  const sessions = useSessions()
  const sessionSearch = useSessionSearchQuery(query, open)
  const tasksQuery = useTasksQuery()
  const artifactsQuery = useArtifactsQuery()
  const workspaceFilesQuery = useWorkspaceFilesQuery()
  const storedFilesQuery = useStoredFilesQuery()
  const schedulesQuery = useSchedulesQuery()

  const tasks = tasksQuery.data ?? []
  const artifacts = artifactsQuery.data ?? []
  const workspaceFiles = workspaceFilesQuery.data ?? []
  const storedFiles = storedFilesQuery.data ?? []
  const schedules = schedulesQuery.data?.entries ?? []

  // Merge local sessions with live server search hits (deduplicated)
  const mergedChannels = useMemo(() => {
    const map = new Map<
      string,
      {
        readonly id: string
        readonly title: string
        readonly preview: string
        readonly icon?: string | null
        readonly tone?: ChannelTone | null
        readonly updatedAt?: number | null
        readonly fromSearch: boolean
      }
    >()

    for (const s of sessions) {
      if (s.meta?.archived) continue
      map.set(s.id, {
        id: s.id,
        title: titleOf(s),
        preview: plainText(s.preview ?? ""),
        icon: s.meta?.icon,
        tone: s.meta?.tone,
        updatedAt: s.updatedAt,
        fromSearch: false,
      })
    }

    for (const hit of sessionSearch.data ?? []) {
      const existing = map.get(hit.id)
      const hitTitle =
        (hit.id === MAIN_THREAD_ID ? "Everything" : undefined) ||
        hit.meta?.title ||
        plainText(hit.title ?? "") ||
        existing?.title ||
        "Untitled channel"
      map.set(hit.id, {
        id: hit.id,
        title: hitTitle,
        preview: plainText(hit.preview ?? "") || existing?.preview || "",
        icon: hit.meta?.icon ?? existing?.icon,
        tone: hit.meta?.tone ?? existing?.tone,
        updatedAt: hit.updatedAt ?? existing?.updatedAt,
        fromSearch: true,
      })
    }

    return [...map.values()]
  }, [sessions, sessionSearch.data])

  const runAndClose = (fn: () => void) => {
    setOpen(false)
    fn()
  }

  const navigateChannel = (id: string) => {
    runAndClose(() => {
      openThread(id)
      onNavigateThread(id)
    })
  }

  const trimmedQuery = query.trim()

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop fixed inset-0 z-50 transition-opacity duration-fast" />
        <Dialog.Popup className="glass-palette fixed top-[14vh] left-1/2 z-50 w-[min(640px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden border border-hairline text-primary outline-none">
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Dialog.Description className="sr-only">
            Search channels, tasks, artifacts, files, schedules, and workspace actions.
          </Dialog.Description>

          <Command label="Command palette" loop className="flex flex-col">
            {/* Search input */}
            <div className="flex items-center gap-2.5 border-b border-hairline px-3.5 py-3">
              <Search className="size-4 shrink-0 text-muted" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                autoFocus
                placeholder="Jump to channel, task, artifact, file, or action…"
                className="min-w-0 flex-1 bg-transparent text-body text-primary placeholder:text-muted outline-none"
              />
              {sessionSearch.isFetching && trimmedQuery.length > 0 && (
                <span className="size-2 shrink-0 animate-pulse rounded-full bg-fill-accent" />
              )}
              <kbd className="rounded-md border border-line bg-surface-1 px-1.5 py-0.5 font-mono text-2xs text-muted">
                Esc
              </kbd>
            </div>

            {/* Results list */}
            <Command.List className="tk-scroll max-h-[min(60vh,460px)] overflow-y-auto p-2">
              <Command.Empty className="py-10 text-center text-footnote text-muted">
                No matching results.
              </Command.Empty>

              {/* Actions */}
              <Command.Group heading="Actions" className={GROUP_HEADING_CLASS}>
                <Command.Item
                  value={
                    trimmedQuery
                      ? `create new channel ${trimmedQuery}`
                      : "create new channel"
                  }
                  keywords={["new", "channel", "thread", "create", trimmedQuery]}
                  onSelect={() => {
                    const name = trimmedQuery || "New channel"
                    const id = createChannel(name)
                    navigateChannel(id)
                  }}
                  className={ITEM_CLASS}
                >
                  <Plus className="size-4 shrink-0 text-accent" />
                  <span className="flex-1 truncate">
                    {trimmedQuery ? `Create channel “${trimmedQuery}”` : "Create new channel"}
                  </span>
                  <span className="text-2xs text-muted">Channel</span>
                </Command.Item>

                <Command.Item
                  value="go to everything main channel"
                  keywords={["home", "main", "everything"]}
                  onSelect={() => navigateChannel(MAIN_THREAD_ID)}
                  className={ITEM_CLASS}
                >
                  <Layers className="size-4 shrink-0 text-channel-clay-ink" />
                  <span className="flex-1 truncate">Go to Everything</span>
                </Command.Item>

                <Command.Item
                  value="open tasks panel"
                  keywords={["todo", "tasks", "checklist"]}
                  onSelect={() => runAndClose(() => selectRightTab("tasks"))}
                  className={ITEM_CLASS}
                >
                  <CheckSquare className="size-4 shrink-0 text-secondary" />
                  <span className="flex-1 truncate">Open Tasks</span>
                </Command.Item>

                <Command.Item
                  value="open files panel"
                  keywords={["files", "workspace", "artifacts", "explorer"]}
                  onSelect={() => runAndClose(() => selectRightTab("files"))}
                  className={ITEM_CLASS}
                >
                  <FolderOpen className="size-4 shrink-0 text-secondary" />
                  <span className="flex-1 truncate">Open Files</span>
                </Command.Item>

                <Command.Item
                  value="toggle left channels sidebar"
                  keywords={["sidebar", "channels", "hide", "show"]}
                  onSelect={() => runAndClose(() => toggleSidebar())}
                  className={ITEM_CLASS}
                >
                  <PanelLeft className="size-4 shrink-0 text-secondary" />
                  <span className="flex-1 truncate">Toggle channels sidebar</span>
                  <kbd className="font-mono text-2xs text-muted">⌘B</kbd>
                </Command.Item>

                <Command.Item
                  value="toggle right workspace sidebar"
                  keywords={["sidebar", "workspace", "right", "panel"]}
                  onSelect={() => runAndClose(() => toggleRightSidebar())}
                  className={ITEM_CLASS}
                >
                  <PanelRight className="size-4 shrink-0 text-secondary" />
                  <span className="flex-1 truncate">Toggle workspace panel</span>
                  <kbd className="font-mono text-2xs text-muted">⌘.</kbd>
                </Command.Item>

                <Command.Item
                  value="keyboard shortcuts"
                  keywords={["help", "hotkeys", "keys"]}
                  onSelect={() => runAndClose(() => setShortcutsOpen(true))}
                  className={ITEM_CLASS}
                >
                  <Keyboard className="size-4 shrink-0 text-secondary" />
                  <span className="flex-1 truncate">Keyboard shortcuts</span>
                  <kbd className="font-mono text-2xs text-muted">⌘/</kbd>
                </Command.Item>
              </Command.Group>

              {/* Channels */}
              {mergedChannels.length > 0 && (
                <Command.Group heading="Channels" className={GROUP_HEADING_CLASS}>
                  {mergedChannels.map((ch) => {
                    const IconComp = channelIconComponent(ch.icon, ch.id)
                    const toneCls = channelToneClass(ch.tone, ch.id)
                    return (
                      <Command.Item
                        key={ch.id}
                        value={`channel ${ch.title} ${ch.id}`}
                        keywords={[
                          ch.title,
                          ch.preview,
                          ...(ch.fromSearch && trimmedQuery ? [trimmedQuery] : []),
                        ]}
                        onSelect={() => navigateChannel(ch.id)}
                        className={ITEM_CLASS}
                      >
                        <IconComp className={cn("size-4 shrink-0", toneCls)} />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate font-medium">{ch.title}</span>
                          {ch.preview && (
                            <span className="truncate text-2xs text-muted">{ch.preview}</span>
                          )}
                        </div>
                        {ch.updatedAt ? (
                          <span className="shrink-0 text-2xs text-muted tabular-nums">
                            {shortTime(ch.updatedAt)}
                          </span>
                        ) : null}
                      </Command.Item>
                    )
                  })}
                </Command.Group>
              )}

              {/* Tasks */}
              {tasks.length > 0 && (
                <Command.Group heading="Tasks" className={GROUP_HEADING_CLASS}>
                  {tasks.map((task) => (
                    <Command.Item
                      key={task.id}
                      value={`task ${task.title} ${task.id}`}
                      keywords={[task.title, task.note, task.status]}
                      onSelect={() => runAndClose(() => openTaskTab(task.id, task.title))}
                      className={ITEM_CLASS}
                    >
                      <CheckSquare
                        className={cn(
                          "size-4 shrink-0",
                          task.resolved ? "text-success" : "text-secondary",
                        )}
                      />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span
                          className={cn(
                            "truncate",
                            task.resolved && "text-muted line-through",
                          )}
                        >
                          {task.title}
                        </span>
                        {task.note && (
                          <span className="truncate text-2xs text-muted">{task.note}</span>
                        )}
                      </div>
                      <span className="shrink-0 text-2xs text-muted">{task.age}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              {/* Artifacts */}
              {artifacts.length > 0 && (
                <Command.Group heading="Artifacts" className={GROUP_HEADING_CLASS}>
                  {artifacts.map((art) => (
                    <Command.Item
                      key={art.id}
                      value={`artifact ${art.title} ${art.slug} ${art.id}`}
                      keywords={[art.title, art.kind, art.slug]}
                      onSelect={() =>
                        runAndClose(() => openArtifactTab(art.id, art.title, art.kind))
                      }
                      className={ITEM_CLASS}
                    >
                      <Sparkles className="size-4 shrink-0 text-accent" />
                      <span className="min-w-0 flex-1 truncate">{art.title}</span>
                      <span className="shrink-0 font-mono text-2xs text-muted">
                        {art.publishedVersion > 0 ? `v${art.publishedVersion}` : art.kind}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              {/* Files (workspace + stored) */}
              {(workspaceFiles.length > 0 || storedFiles.length > 0) && (
                <Command.Group heading="Files" className={GROUP_HEADING_CLASS}>
                  {workspaceFiles.map((wf) => {
                    const name = wf.path.split("/").pop() || wf.path
                    const kind = fileKindFromName(name)
                    return (
                      <Command.Item
                        key={`ws:${wf.path}`}
                        value={`file ${name} ${wf.path}`}
                        keywords={[name, wf.path]}
                        onSelect={() =>
                          runAndClose(() =>
                            openFileTab({
                              id: `file:${wf.path}`,
                              title: name,
                              subtitle: wf.path,
                              filePath: wf.path,
                            }),
                          )
                        }
                        className={ITEM_CLASS}
                      >
                        {kind === "code" ? (
                          <FileCode2 className="size-4 shrink-0 text-tint-orange" />
                        ) : (
                          <File className="size-4 shrink-0 text-secondary" />
                        )}
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate">{name}</span>
                          <span className="truncate text-2xs text-muted">{wf.path}</span>
                        </div>
                        <span className="shrink-0 text-2xs text-muted tabular-nums">
                          {formatFileSize(wf.size)}
                        </span>
                      </Command.Item>
                    )
                  })}

                  {storedFiles.map((sf) => (
                    <Command.Item
                      key={`stored:${sf.id}`}
                      value={`stored file ${sf.name} ${sf.id}`}
                      keywords={[sf.name, sf.mime ?? ""]}
                      onSelect={() =>
                        runAndClose(() =>
                          openFileTab({
                            id: `file:${sf.id}`,
                            title: sf.name,
                            fileUrl: `/api/files/${encodeURIComponent(sf.id)}`,
                            mime: sf.mime,
                          }),
                        )
                      }
                      className={ITEM_CLASS}
                    >
                      <File className="size-4 shrink-0 text-secondary" />
                      <span className="min-w-0 flex-1 truncate">{sf.name}</span>
                      <span className="shrink-0 text-2xs text-muted tabular-nums">
                        {sf.meta}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              {/* Schedules */}
              {schedules.length > 0 && (
                <Command.Group heading="Schedules" className={GROUP_HEADING_CLASS}>
                  {schedules.map((sched) => (
                    <Command.Item
                      key={sched.id}
                      value={`schedule ${sched.name} ${sched.id}`}
                      keywords={[sched.name, sched.humanSchedule, sched.prompt]}
                      onSelect={() =>
                        runAndClose(() => {
                          setTaskTab("scheduled")
                          selectRightTab("tasks")
                        })
                      }
                      className={ITEM_CLASS}
                    >
                      <CalendarClock
                        className={cn(
                          "size-4 shrink-0",
                          sched.enabled ? "text-accent" : "text-muted",
                        )}
                      />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{sched.name}</span>
                        <span className="truncate text-2xs text-muted">
                          {sched.humanSchedule}
                        </span>
                      </div>
                      <span className="shrink-0 text-2xs text-muted">
                        {sched.enabled ? "Active" : "Paused"}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>

            {/* Footer hints */}
            <div className="flex items-center justify-between border-t border-hairline px-3.5 py-2 text-2xs text-muted">
              <div className="flex items-center gap-3">
                <span>↑↓ Navigate</span>
                <span>↵ Open</span>
              </div>
              <span>⌘K</span>
            </div>
          </Command>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
