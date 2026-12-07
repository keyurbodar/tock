import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  Check,
  Clock,
  FileText,
  Keyboard,
  Layers,
  Search,
  Settings,
  Sparkles,
  SquarePen,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  Orb,
} from "~/components/ui"
import { dirOf } from "~/lib/dir"
import { glyphOf } from "~/lib/glyph"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import {
  newThreadId,
  openThread,
  plainText,
  titleOf,
  useActiveThreadId,
  useSessions,
  warmThread,
  type Session,
} from "~/state/app-store"
import {
  useArtifactsQuery,
  useSchedulesQuery,
  useSessionSearchQuery,
  useStoredFilesQuery,
  useTasksQuery,
  useWorkspaceFilesQuery,
} from "~/state/queries"
import type { TaskStatus } from "~/state/workspace-source"
import { useWorkspaceStore } from "~/state/workspace-store"

export interface CommandPaletteProps {
  readonly onNavigateThread: (id: string) => void
}

const RECENT_THREAD_LIMIT = 12
const RECENT_TASK_LIMIT = 6
const RECENT_ARTIFACT_LIMIT = 6
const RECENT_FILE_LIMIT = 6
const RECENT_SCHEDULE_LIMIT = 4

const FOOTER_HINTS: readonly (readonly [readonly string[], string])[] = [
  [["↑", "↓"], "Navigate"],
  [["Enter"], "Open"],
  [["Esc"], "Close"],
]

function TaskMark({ status }: { readonly status: TaskStatus }) {
  if (status === "working") {
    return (
      <span className="size-4 animate-spin rounded-full border-[1.5px] border-line border-t-fill-accent" />
    )
  }
  if (status === "needs-input") {
    return (
      <svg viewBox="0 0 16 16" className="size-4 text-warning" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 1.75a6.25 6.25 0 0 1 0 12.5Z" fill="currentColor" />
      </svg>
    )
  }
  if (status === "ready") {
    return (
      <svg viewBox="0 0 16 16" className="size-4 text-success" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="2.25" fill="currentColor" />
      </svg>
    )
  }
  if (status === "done") {
    return (
      <span
        className="grid size-4 place-items-center rounded-full bg-fill-success text-on-success"
        aria-hidden="true"
      >
        <Check className="size-2.5 text-on-success" />
      </span>
    )
  }
  return (
    <svg viewBox="0 0 16 16" className="size-4 text-secondary" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r="6.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray="2.2 2.6"
      />
    </svg>
  )
}

export function CommandPalette({ onNavigateThread }: CommandPaletteProps) {
  const open = useWorkspaceStore((s) => s.paletteOpen)
  const setOpen = useWorkspaceStore((s) => s.setPaletteOpen)
  const selectRightTab = useWorkspaceStore((s) => s.selectRightTab)
  const setTaskTab = useWorkspaceStore((s) => s.setTaskTab)
  const openTaskTab = useWorkspaceStore((s) => s.openTaskTab)
  const openArtifactTab = useWorkspaceStore((s) => s.openArtifactTab)
  const openFileTab = useWorkspaceStore((s) => s.openFileTab)
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen)

  const activeThreadId = useActiveThreadId()
  const [query, setQuery] = useState("")
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!open) {
      setQuery("")
      return
    }
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [open])

  const sessions = useSessions()
  const sessionSearch = useSessionSearchQuery(query, open)
  const tasksQuery = useTasksQuery()
  const artifactsQuery = useArtifactsQuery()
  const workspaceFilesQuery = useWorkspaceFilesQuery()
  const storedFilesQuery = useStoredFilesQuery()
  const schedulesQuery = useSchedulesQuery()

  const trimmedQuery = query.trim()
  const typed = trimmedQuery.length > 0

  const matchedIds = useMemo(
    () => new Set((sessionSearch.data ?? []).map((s) => s.id)),
    [sessionSearch.data],
  )

  const channelItems = useMemo(() => {
    const loaded = sessions.filter((s) => s.id !== MAIN_THREAD_ID && !s.meta?.archived)
    if (!typed) {
      const others = loaded.filter((s) => s.id !== activeThreadId)
      const list = others.length > 0 ? others : loaded
      return [...list]
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        .slice(0, RECENT_THREAD_LIMIT)
    }

    const known = new Set(loaded.map((s) => s.id))
    const extras: Session[] = (sessionSearch.data ?? [])
      .filter((hit) => hit.id !== MAIN_THREAD_ID && !known.has(hit.id))
      .map((hit) => ({
        ...hit,
        busy: Boolean(hit.busy),
        status: "idle" as const,
      }))
    return [...loaded, ...extras]
  }, [sessions, sessionSearch.data, typed, activeThreadId])

  const tasks = useMemo(() => {
    const all = tasksQuery.data ?? []
    return typed ? all : all.slice(0, RECENT_TASK_LIMIT)
  }, [tasksQuery.data, typed])

  const artifacts = useMemo(() => {
    const all = artifactsQuery.data ?? []
    return typed ? all : all.slice(0, RECENT_ARTIFACT_LIMIT)
  }, [artifactsQuery.data, typed])

  const paletteFiles = useMemo(() => {
    const items: {
      readonly value: string
      readonly label: string
      readonly detail: string
      readonly keywords: readonly string[]
      readonly updatedAt: number
      readonly onOpen: () => void
    }[] = []

    for (const entry of workspaceFilesQuery.data ?? []) {
      const name = entry.path.split("/").filter(Boolean).at(-1) || entry.path
      items.push({
        value: `wsfile:${entry.path}`,
        label: name,
        detail: entry.path,
        keywords: [entry.path],
        updatedAt: entry.updatedAt,
        onOpen: () =>
          openFileTab({
            id: `file:${entry.path}`,
            title: name,
            subtitle: entry.path,
            filePath: entry.path,
          }),
      })
    }

    for (const file of storedFilesQuery.data ?? []) {
      items.push({
        value: `file:${file.id}`,
        label: file.name,
        detail: file.meta,
        keywords: [file.kind, file.meta],
        updatedAt: file.updatedAt ?? 0,
        onOpen: () =>
          openFileTab({
            id: `file:${file.id}`,
            title: file.name,
            subtitle: file.meta,
            fileUrl: `/api/files/${encodeURIComponent(file.id)}`,
            mime: file.mime,
          }),
      })
    }

    items.sort((a, b) => b.updatedAt - a.updatedAt)
    return typed ? items : items.slice(0, RECENT_FILE_LIMIT)
  }, [workspaceFilesQuery.data, storedFilesQuery.data, typed, openFileTab])

  const schedules = useMemo(() => {
    const all = schedulesQuery.data?.entries ?? []
    return typed ? all : all.slice(0, RECENT_SCHEDULE_LIMIT)
  }, [schedulesQuery.data, typed])

  const runAndClose = (fn: () => void) => {
    setOpen(false)
    fn()
  }

  const navigateChannel = (id: string) => {
    runAndClose(() => {
      warmThread(id)
      openThread(id)
      onNavigateThread(id)
    })
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Search or run a command"
      description="Search channels, tasks, artifacts, files, schedules, and commands."
      className="rounded-[calc(var(--cds-radius)+var(--spacing)*1.5)]"
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        autoFocus
        icon={<Search className="size-4" />}
        aria-label="Search or run a command"
        placeholder="Search or run a command"
      />
      <div role="status" aria-live="polite" className="sr-only">
        {sessionSearch.isFetching && typed ? "Searching…" : null}
      </div>
      <CommandList>
        <CommandEmpty>No matches. Try a channel name or command.</CommandEmpty>

        <CommandGroup heading="Actions">
          <CommandItem
            value="action:new New Chat"
            keywords={["new", "chat", "channel", "thread"]}
            onSelect={() => navigateChannel(newThreadId())}
          >
            <span className="flex h-5 shrink-0 items-center self-start pt-0.5">
              <SquarePen className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
              <span className="truncate" dir="auto">
                New Chat
              </span>
            </span>
            <CommandShortcut keys="Mod+N" />
          </CommandItem>

          <CommandItem
            value="action:settings Open Settings…"
            keywords={["settings", "preferences"]}
            disabled
          >
            <span className="flex h-5 shrink-0 items-center self-start pt-0.5">
              <Settings className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
              <span className="truncate" dir="auto">
                Open Settings…
              </span>
            </span>
            <CommandShortcut keys="Mod+," />
          </CommandItem>

          <CommandItem
            value="action:shortcuts Keyboard Shortcuts"
            keywords={["keyboard", "shortcuts", "hotkeys", "help"]}
            onSelect={() => runAndClose(() => setShortcutsOpen(true))}
          >
            <span className="flex h-5 shrink-0 items-center self-start pt-0.5">
              <Keyboard className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
              <span className="truncate" dir="auto">
                Keyboard Shortcuts
              </span>
            </span>
            <CommandShortcut keys="Mod+/" />
          </CommandItem>
        </CommandGroup>

        <CommandGroup heading={typed ? "Channels" : "Recent"}>
          {channelItems.map((session) => {
            const g = glyphOf(session)
            const GlyphIcon = g.Icon
            const label = titleOf(session)
            const keywords = [
              plainText(session.preview ?? ""),
              ...(matchedIds.has(session.id) && typed ? [trimmedQuery] : []),
            ]
            return (
              <CommandItem
                key={session.id}
                value={`chat:${session.id} ${label}`}
                keywords={keywords}
                onSelect={() => navigateChannel(session.id)}
              >
                <span className="flex h-5 shrink-0 items-center self-start pt-0.5">
                  <GlyphIcon className={cn("size-4", g.hue)} />
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
                  <span className="truncate" dir={dirOf(label)}>
                    {label}
                  </span>
                </span>
                <span className="min-w-12 shrink-0 text-right text-caption tabular-nums text-secondary">
                  {session.busy ? (
                    <Orb status="working" className="ms-auto" />
                  ) : (
                    shortTime(session.updatedAt, now)
                  )}
                </span>
              </CommandItem>
            )
          })}

          <CommandItem
            value={`chat:${MAIN_THREAD_ID} Everything`}
            keywords={["main", "channel", "everything"]}
            onSelect={() => navigateChannel(MAIN_THREAD_ID)}
          >
            <span className="flex h-5 shrink-0 items-center self-start pt-0.5">
              <Layers className="size-4 text-channel-clay-ink" />
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
              <span className="truncate">Everything</span>
            </span>
          </CommandItem>
        </CommandGroup>

        {tasks.length > 0 && (
          <CommandGroup heading="Tasks">
            {tasks.map((task) => (
              <CommandItem
                key={task.id}
                value={`task:${task.id} ${task.title}`}
                keywords={[task.note, task.status]}
                onSelect={() => runAndClose(() => openTaskTab(task.id, task.title))}
              >
                <span className="flex h-5 shrink-0 items-center self-start pt-0.5">
                  <TaskMark status={task.status} />
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
                  <span className="truncate" dir={dirOf(task.title)}>
                    {task.title}
                  </span>
                </span>
                {task.status === "needs-input" && (
                  <span className="shrink-0 text-caption text-accent">Needs input</span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {artifacts.length > 0 && (
          <CommandGroup heading="Artifacts">
            {artifacts.map((artifact) => (
              <CommandItem
                key={artifact.id}
                value={`artifact:${artifact.id} ${artifact.title}`}
                keywords={[artifact.kind, artifact.slug]}
                onSelect={() =>
                  runAndClose(() => openArtifactTab(artifact.id, artifact.title, artifact.kind))
                }
              >
                <span className="flex h-5 shrink-0 items-center self-start pt-0.5">
                  <Sparkles className="size-4" />
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
                  <span className="truncate" dir={dirOf(artifact.title)}>
                    {artifact.title}
                  </span>
                </span>
                <span className="min-w-12 shrink-0 text-right text-caption tabular-nums text-secondary">
                  {shortTime(artifact.updatedAt, now)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {paletteFiles.length > 0 && (
          <CommandGroup heading="Files">
            {paletteFiles.map((item) => (
              <CommandItem
                key={item.value}
                value={`${item.value} ${item.label}`}
                keywords={[...item.keywords]}
                onSelect={() => runAndClose(item.onOpen)}
              >
                <span className="flex h-5 shrink-0 items-center self-start pt-0.5">
                  <FileText className="size-4" />
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
                  <span className="truncate" dir={dirOf(item.label)}>
                    {item.label}
                  </span>
                </span>
                <span className="max-w-44 shrink-0 truncate text-caption text-muted">
                  {item.detail}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {schedules.length > 0 && (
          <CommandGroup heading="Schedules">
            {schedules.map((entry) => (
              <CommandItem
                key={entry.id}
                value={`schedule:${entry.id} ${entry.name}`}
                keywords={[entry.humanSchedule, entry.cron]}
                onSelect={() =>
                  runAndClose(() => {
                    setTaskTab("scheduled")
                    selectRightTab("tasks")
                  })
                }
              >
                <span className="flex h-5 shrink-0 items-center self-start pt-0.5">
                  <Clock className="size-4" />
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
                  <span className="truncate" dir={dirOf(entry.name)}>
                    {entry.name}
                  </span>
                </span>
                <span className="shrink-0 text-caption text-muted">{entry.humanSchedule}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>

      <div
        data-slot="command-footer"
        className="relative flex flex-none items-center justify-between gap-2 rounded-b-[calc(var(--cds-radius)+var(--spacing)*1.5)] bg-neutral px-(--command-content-inset) py-2.5 font-medium text-body text-secondary [&_[data-slot=kbd-group]]:font-sans [&_[data-slot=kbd]]:bg-fill-ghost-hover [&_[data-slot=kbd]]:text-primary [&_[data-slot=kbd]]:ring-0"
        aria-hidden="true"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          {FOOTER_HINTS.map(([keys, label]) => (
            <span key={label} data-slot="kbd-group" className="inline-flex items-center gap-1">
              {keys.map((k) => (
                <kbd
                  key={k}
                  data-slot="kbd"
                  className="pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-1 rounded-sm px-1 font-medium font-sans text-caption"
                >
                  {k}
                </kbd>
              ))}
              <span>{label}</span>
            </span>
          ))}
        </div>
      </div>
    </CommandDialog>
  )
}
