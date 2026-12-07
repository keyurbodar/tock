import { Menu } from "@base-ui/react/menu"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  Check,
  Keyboard,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  Mail,
  MailOpen,
  X,
} from "lucide-react"
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { dirOf } from "~/lib/dir"
import { channelIconComponent, channelToneClass } from "~/lib/glyph"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import type { ConnectionState } from "~/lib/rpc"
import {
  createChannel,
  deleteThread,
  openThread,
  pushAppToast,
  titleOf,
  updateThread,
  useActiveThreadId,
  useConnection,
  useOwner,
  useSessions,
  useSessionsLoaded,
  warmThread,
  type Session,
} from "~/state/app-store"
import { useWorkspaceStore } from "~/state/workspace-store"

export interface LeftSidebarProps {
  readonly onNavigateThread: (id: string) => void
  readonly className?: string
}

const CONNECTION_META: Readonly<
  Record<ConnectionState, { readonly label: string; readonly dot: string }>
> = {
  open: { label: "Connected", dot: "bg-fill-success" },
  connecting: { label: "Connecting…", dot: "bg-fill-warning animate-pulse" },
  closed: { label: "Offline", dot: "bg-fill-danger" },
  unauthorized: { label: "Signed out", dot: "bg-fill-danger" },
}

function ChannelRow({
  session,
  active,
  renaming,
  onStartRename,
  onFinishRename,
  onSelect,
  onDeleted,
}: {
  readonly session: Session
  readonly active: boolean
  readonly renaming: boolean
  readonly onStartRename: () => void
  readonly onFinishRename: () => void
  readonly onSelect: () => void
  readonly onDeleted: () => void
}) {
  const isMain = session.id === MAIN_THREAD_ID
  const label = titleOf(session)
  const IconComp = channelIconComponent(session.meta?.icon, session.id)
  const toneClass = channelToneClass(session.meta?.tone, session.id)
  const unread = Boolean(session.meta?.unread)
  const pinned = Boolean(session.meta?.pinned)
  const working = session.status === "working" || session.busy
  const needs = session.status === "needs"

  const [draft, setDraft] = useState(label)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (renaming) {
      setDraft(label)
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
    }
  }, [renaming, label])

  const commitRename = async () => {
    const trimmed = draft.trim()
    onFinishRename()
    if (!trimmed || trimmed === label) return
    try {
      await updateThread(session.id, { title: trimmed })
    } catch (err) {
      pushAppToast({
        type: "error",
        title: "Couldn’t rename channel",
        description: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const handleRenameKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault()
      void commitRename()
    } else if (e.key === "Escape") {
      e.preventDefault()
      onFinishRename()
    }
  }

  const handleTogglePin = () => {
    void updateThread(session.id, { pinned: !pinned }).catch((err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t update pin",
        description: err instanceof Error ? err.message : String(err),
      })
    })
  }

  const handleToggleUnread = () => {
    void updateThread(session.id, { unread: !unread }).catch((err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t update unread state",
        description: err instanceof Error ? err.message : String(err),
      })
    })
  }

  const handleDelete = () => {
    void deleteThread(session.id)
      .then(() => {
        onDeleted()
        pushAppToast({ type: "info", title: `Deleted ${label}` })
      })
      .catch((err) => {
        pushAppToast({
          type: "error",
          title: `Couldn’t delete ${label}`,
          description: err instanceof Error ? err.message : String(err),
        })
      })
  }

  if (renaming) {
    return (
      <div className="flex h-8 items-center gap-1.5 rounded-lg bg-fill-field px-2 shadow-field-ring">
        <IconComp className={cn("size-3.5 shrink-0", toneClass)} />
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleRenameKeyDown}
          onBlur={() => void commitRename()}
          aria-label="Channel name"
          className="min-w-0 flex-1 bg-transparent text-footnote text-primary outline-none"
        />
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void commitRename()}
          aria-label="Save name"
          className="flex size-5 items-center justify-center rounded text-secondary hover:bg-fill-ghost-hover hover:text-primary"
        >
          <Check className="size-3.5" />
        </button>
      </div>
    )
  }

  return (
    <div
      className={cn(
        "group relative flex h-8 items-center gap-2 rounded-lg px-2 transition-colors duration-fast",
        active
          ? "bg-fill-ghost-selected text-primary"
          : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
      )}
      onMouseEnter={() => warmThread(session.id)}
    >
      <button
        type="button"
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center gap-2 text-start outline-none"
      >
        <IconComp className={cn("size-3.5 shrink-0", toneClass)} />
        <span
          dir={dirOf(label)}
          className={cn(
            "min-w-0 flex-1 truncate text-footnote",
            active || unread ? "font-medium text-primary" : "font-normal",
          )}
        >
          {label}
        </span>
      </button>

      <div className="flex shrink-0 items-center gap-1.5">
        {needs ? (
          <span
            title="Needs your attention"
            className="size-2 rounded-full bg-fill-warning"
          />
        ) : working ? (
          <span
            title="Working"
            className="size-2 animate-pulse rounded-full bg-fill-accent"
          />
        ) : unread ? (
          <span
            title="Unread"
            className="size-1.5 rounded-full bg-fill-accent"
          />
        ) : pinned && !isMain ? (
          <Pin className="size-3 text-muted group-hover:hidden" />
        ) : session.updatedAt ? (
          <span className="text-2xs text-muted tabular-nums group-hover:hidden">
            {shortTime(session.updatedAt)}
          </span>
        ) : null}

        <Menu.Root>
          <Menu.Trigger
            aria-label={`Channel options for ${label}`}
            className={cn(
              "flex size-6 items-center justify-center rounded-md text-muted transition-opacity duration-fast hover:bg-fill-button-ghost-hover hover:text-primary focus-visible:opacity-100",
              "opacity-0 group-hover:opacity-100 data-[popup-open]:opacity-100",
            )}
          >
            <MoreHorizontal className="size-3.5" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
              <Menu.Popup className="glass-menu min-w-40 border border-hairline p-1 text-footnote text-primary outline-none">
                {!isMain && (
                  <Menu.Item
                    onClick={onStartRename}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-fill-ghost-hover"
                  >
                    <Pencil className="size-3.5 text-secondary" />
                    <span>Rename</span>
                  </Menu.Item>
                )}
                {!isMain && (
                  <Menu.Item
                    onClick={handleTogglePin}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-fill-ghost-hover"
                  >
                    {pinned ? (
                      <>
                        <PinOff className="size-3.5 text-secondary" />
                        <span>Unpin</span>
                      </>
                    ) : (
                      <>
                        <Pin className="size-3.5 text-secondary" />
                        <span>Pin to top</span>
                      </>
                    )}
                  </Menu.Item>
                )}
                <Menu.Item
                  onClick={handleToggleUnread}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-fill-ghost-hover"
                >
                  {unread ? (
                    <>
                      <MailOpen className="size-3.5 text-secondary" />
                      <span>Mark read</span>
                    </>
                  ) : (
                    <>
                      <Mail className="size-3.5 text-secondary" />
                      <span>Mark unread</span>
                    </>
                  )}
                </Menu.Item>
                {!isMain && (
                  <>
                    <Menu.Separator className="my-1 h-px bg-hairline" />
                    <Menu.Item
                      onClick={handleDelete}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-danger outline-none data-[highlighted]:bg-danger"
                    >
                      <Trash2 className="size-3.5" />
                      <span>Delete channel</span>
                    </Menu.Item>
                  </>
                )}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </div>
  )
}

export function LeftSidebar({ onNavigateThread, className }: LeftSidebarProps) {
  const sessions = useSessions()
  const sessionsLoaded = useSessionsLoaded()
  const activeThreadId = useActiveThreadId()
  const connection = useConnection()
  const owner = useOwner()

  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen)
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen)
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar)

  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState("")
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const createInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (creating) {
      requestAnimationFrame(() => createInputRef.current?.focus())
    }
  }, [creating])

  const mainSession: Session =
    sessions.find((s) => s.id === MAIN_THREAD_ID) ?? {
      id: MAIN_THREAD_ID,
      busy: false,
      status: "idle",
      title: "Everything",
      plainTitle: "Everything",
      preview: "",
      messageCount: 0,
      updatedAt: 0,
      needs: null,
      needsKind: null,
      meta: {
        title: "Everything",
        titleSource: null,
        icon: null,
        tone: null,
        readAt: 0,
        pinned: true,
        pinnedAt: null,
        folder: null,
        snoozedUntil: null,
        archived: false,
        settledAt: null,
        unread: false,
      },
    }

  const userChannels = sessions.filter((s) => s.id !== MAIN_THREAD_ID && !s.meta?.archived)
  const pinnedChannels = userChannels.filter((s) => Boolean(s.meta?.pinned))
  const regularChannels = userChannels.filter((s) => !s.meta?.pinned)

  const handleSelectThread = (id: string) => {
    openThread(id)
    onNavigateThread(id)
  }

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = newName.trim()
    if (!trimmed) {
      setCreating(false)
      return
    }
    const id = createChannel(trimmed)
    setNewName("")
    setCreating(false)
    handleSelectThread(id)
  }

  const conn = CONNECTION_META[connection]

  return (
    <aside
      aria-label="Channels navigation"
      className={cn(
        "flex h-full w-nav shrink-0 flex-col border-e border-hairline bg-surface-sidebar text-primary select-none",
        className,
      )}
    >
      {/* Top header */}
      <div className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 px-3">
        <button
          type="button"
          onClick={() => handleSelectThread(MAIN_THREAD_ID)}
          className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-start transition-colors hover:bg-fill-ghost-hover"
        >
          <span className="font-voice text-wordmark tracking-tight text-primary">tock</span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            title="Search & commands (⌘K)"
            aria-label="Open command palette"
            className="flex h-7 items-center gap-1.5 rounded-lg border border-hairline bg-surface-1 px-2 text-caption text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary"
          >
            <Search className="size-3.5" />
            <kbd className="font-mono text-2xs text-muted">⌘K</kbd>
          </button>

          <button
            type="button"
            onClick={() => toggleSidebar(false)}
            title="Hide sidebar (⌘B)"
            aria-label="Hide sidebar"
            className="flex size-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary"
          >
            <PanelLeftClose className="size-4" />
          </button>
        </div>
      </div>

      {/* Scrollable channels list */}
      <div className="tk-scroll flex-1 overflow-y-auto px-2 py-1">
        {/* Everything pinned at top */}
        <div className="mb-2">
          <ChannelRow
            session={mainSession}
            active={activeThreadId === MAIN_THREAD_ID}
            renaming={false}
            onStartRename={() => undefined}
            onFinishRename={() => undefined}
            onSelect={() => handleSelectThread(MAIN_THREAD_ID)}
            onDeleted={() => undefined}
          />
        </div>

        {/* Pinned channels */}
        {pinnedChannels.length > 0 && (
          <div className="mb-3">
            <div className="px-2 pb-1 text-2xs font-medium uppercase text-muted">Pinned</div>
            <div className="flex flex-col gap-0.5">
              {pinnedChannels.map((session) => (
                <ChannelRow
                  key={session.id}
                  session={session}
                  active={activeThreadId === session.id}
                  renaming={renamingId === session.id}
                  onStartRename={() => setRenamingId(session.id)}
                  onFinishRename={() => setRenamingId(null)}
                  onSelect={() => handleSelectThread(session.id)}
                  onDeleted={() => {
                    if (activeThreadId === session.id) handleSelectThread(MAIN_THREAD_ID)
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {/* Channels section */}
        <div>
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="text-2xs font-medium uppercase text-muted">Channels</span>
            <button
              type="button"
              onClick={() => setCreating(true)}
              title="New channel"
              aria-label="New channel"
              className="flex size-5 items-center justify-center rounded text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary"
            >
              <Plus className="size-3.5" />
            </button>
          </div>

          {!sessionsLoaded && userChannels.length === 0 ? (
            <div className="flex flex-col gap-1 px-1 py-1">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-7 animate-skeleton rounded-lg bg-fill-control"
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {regularChannels.map((session) => (
                <ChannelRow
                  key={session.id}
                  session={session}
                  active={activeThreadId === session.id}
                  renaming={renamingId === session.id}
                  onStartRename={() => setRenamingId(session.id)}
                  onFinishRename={() => setRenamingId(null)}
                  onSelect={() => handleSelectThread(session.id)}
                  onDeleted={() => {
                    if (activeThreadId === session.id) handleSelectThread(MAIN_THREAD_ID)
                  }}
                />
              ))}
            </div>
          )}

          {/* Inline "+ New Channel" input */}
          <div className="mt-1.5">
            {creating ? (
              <form
                onSubmit={handleCreateSubmit}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-fill-field px-2 shadow-field-ring"
              >
                <Plus className="size-3.5 shrink-0 text-muted" />
                <input
                  ref={createInputRef}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setCreating(false)
                      setNewName("")
                    }
                  }}
                  placeholder="Channel name…"
                  aria-label="New channel name"
                  className="min-w-0 flex-1 bg-transparent text-footnote text-primary placeholder:text-muted outline-none"
                />
                <button
                  type="submit"
                  aria-label="Create channel"
                  className="flex size-5 items-center justify-center rounded text-secondary hover:bg-fill-ghost-hover hover:text-primary"
                >
                  <Check className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false)
                    setNewName("")
                  }}
                  aria-label="Cancel"
                  className="flex size-5 items-center justify-center rounded text-muted hover:bg-fill-ghost-hover hover:text-primary"
                >
                  <X className="size-3.5" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-footnote text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary"
              >
                <Plus className="size-3.5 shrink-0" />
                <span>New channel</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Connection status footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-hairline px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn("size-2 shrink-0 rounded-full", conn.dot)} />
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-caption font-medium text-primary">
              {owner?.name || conn.label}
            </span>
            {owner?.name && (
              <span className="truncate text-2xs text-muted">{conn.label}</span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShortcutsOpen(true)}
          title="Keyboard shortcuts (⌘/)"
          aria-label="Keyboard shortcuts"
          className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary"
        >
          <Keyboard className="size-3.5" />
        </button>
      </div>
    </aside>
  )
}
