import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  ChevronRight,
  Globe,
  HelpCircle,
  Info,
  Keyboard,
  Layers,
  LogOut,
  Mail,
  MailOpen,
  Megaphone,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Smartphone,
  Trash2,
  X,
} from "lucide-react"
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import {
  Button,
  Dialog,
  DialogClose,
  DialogDescription,
  DialogPopup,
  DialogTitle,
  IconButton,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
  Orb,
  ScrollArea,
  buttonClass,
} from "~/components/ui"
import { dirOf } from "~/lib/dir"
import { glyphOf } from "~/lib/glyph"
import { cn } from "~/lib/utils"
import {
  createChannel,
  deleteThread,
  openThread,
  pushAppToast,
  titleOf,
  updateThread,
  useActiveThreadId,
  useOwner,
  useSessions,
  warmThread,
  type OwnerProfile,
  type Session,
} from "~/state/app-store"
import { useWorkspaceStore } from "~/state/workspace-store"

export interface LeftSidebarProps {
  readonly onNavigateThread: (id: string) => void
  readonly className?: string
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const initialOf = (name: string) =>
  graphemes.segment(name.trim())[Symbol.iterator]().next().value?.segment.toLocaleUpperCase()

const rowEnd =
  "absolute end-1 top-1.5 flex gap-0 opacity-0 transition-opacity duration-fast group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-has-[[aria-expanded=true]]/row:opacity-100 group-has-[[data-popup-open]]/row:opacity-100 pointer-coarse:opacity-100"

function RenameField({
  session,
  onClose,
}: {
  readonly session: Session
  readonly onClose: () => void
}) {
  const label = titleOf(session)
  const [draft, setDraft] = useState(label)
  const inputRef = useRef<HTMLInputElement>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    el.select()
  }, [])

  const commit = (value: string | undefined) => {
    if (doneRef.current) return
    doneRef.current = true
    onClose()
    const title = value?.trim()
    if (!title || title === label) return
    void updateThread(session.id, { title }).catch((err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t rename channel",
        description: err instanceof Error ? err.message : String(err),
      })
    })
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation()
    if (e.key === "Enter") {
      e.preventDefault()
      commit(e.currentTarget.value)
    } else if (e.key === "Escape") {
      e.preventDefault()
      commit(undefined)
    }
  }

  return (
    <input
      ref={inputRef}
      data-rename=""
      maxLength={200}
      aria-label="Channel name"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onKeyDown={handleKeyDown}
      onBlur={(e) => commit(e.currentTarget.value)}
      className="-mx-1 w-full rounded-sm bg-surface-panel px-1 text-primary caret-(--cds-text-accent) outline-none"
    />
  )
}

function ChannelRow({
  session,
  open,
  renaming,
  onStartRename,
  onFinishRename,
  onSelect,
  onDeleted,
}: {
  readonly session: Session
  readonly open: boolean
  readonly renaming: boolean
  readonly onStartRename: () => void
  readonly onFinishRename: () => void
  readonly onSelect: () => void
  readonly onDeleted: () => void
}) {
  const g = glyphOf(session)
  const GlyphIcon = g.Icon
  const label = titleOf(session)
  const unread = Boolean(session.meta?.unread)
  const pinned = Boolean(session.meta?.pinned)
  const orbStatus =
    session.status === "working" || session.status === "needs" || session.status === "failed"
      ? session.status
      : session.busy
        ? "working"
        : null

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

  return (
    <li
      data-row-wrap=""
      data-id={session.id}
      className={cn(
        "group/row relative ms-6 rounded-lg before:pointer-events-none before:absolute before:-start-2 before:top-1.5 before:h-3 before:w-2 before:rounded-es-sm before:border-s before:border-b before:border-strong",
        open && "bg-fill-ghost-selected hover:layers-1-fill-ghost-hover",
      )}
      onContextMenu={(e) => {
        e.preventDefault()
        e.currentTarget.querySelector<HTMLElement>("[data-row-more]")?.click()
      }}
    >
      <a
        href={`/t/${session.id}`}
        data-row=""
        className={cn(
          "flex h-9 w-full min-w-0 cursor-pointer select-none items-center gap-xs rounded-lg px-sm text-start outline-hidden focus-visible:shadow-focus group-hover/row:pe-8 group-focus-within/row:pe-8 group-has-[[aria-expanded=true]]/row:pe-8 group-has-[[data-popup-open]]/row:pe-8 pointer-coarse:pe-8",
          !open &&
            "group-hover/row:bg-fill-ghost-hover group-has-[[aria-expanded=true]]/row:bg-fill-ghost-hover group-has-[[data-popup-open]]/row:bg-fill-ghost-hover",
        )}
        aria-current={open ? "page" : undefined}
        aria-label={`${label} channel`}
        onPointerEnter={() => warmThread(session.id)}
        onClick={(e) => {
          e.preventDefault()
          if (!renaming) onSelect()
        }}
        onDoubleClick={() => onStartRename()}
      >
        <span className="grid h-4 w-6 flex-none place-items-center">
          <GlyphIcon className={cn("size-4", g.hue)} />
        </span>
        <span
          dir={dirOf(label)}
          className={cn(
            "min-w-0 flex-1 truncate text-body",
            open ? "text-primary" : "text-secondary",
          )}
          title={label}
        >
          {renaming ? <RenameField session={session} onClose={onFinishRename} /> : label}
        </span>
        {orbStatus ? (
          <span className="flex-none group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden">
            <Orb status={orbStatus} />
          </span>
        ) : unread && !open ? (
          <span
            aria-label="Unread"
            className="size-1.75 flex-none rounded-full bg-fill-accent group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden"
          />
        ) : null}
      </a>
      <span data-part="row-end" className={rowEnd}>
        <Menu>
          <MenuTrigger
            data-row-more=""
            aria-label={`More for the ${label} channel`}
            className={buttonClass("ghost", "icon-xs")}
          >
            <MoreHorizontal />
          </MenuTrigger>
          <MenuContent side="bottom" align="start">
            <MenuItem onClick={() => requestAnimationFrame(onStartRename)}>
              <Pencil />
              <span data-slot="menu-item-label" className="min-w-0 truncate">
                Rename
              </span>
            </MenuItem>
            <MenuItem onClick={handleTogglePin}>
              {pinned ? <PinOff /> : <Pin />}
              <span data-slot="menu-item-label" className="min-w-0 truncate">
                {pinned ? "Unpin" : "Pin"}
              </span>
            </MenuItem>
            <MenuItem onClick={handleToggleUnread}>
              {unread ? <MailOpen /> : <Mail />}
              <span data-slot="menu-item-label" className="min-w-0 truncate">
                {unread ? "Mark read" : "Mark unread"}
              </span>
            </MenuItem>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={handleDelete}>
              <Trash2 />
              <span data-slot="menu-item-label" className="min-w-0 truncate">
                Delete
              </span>
            </MenuItem>
          </MenuContent>
        </Menu>
      </span>
    </li>
  )
}

function NewMenu({
  triggerClassName,
  onNewChannel,
  children,
}: {
  readonly triggerClassName: string
  readonly onNewChannel: () => void
  readonly children: ReactNode
}) {
  return (
    <Menu>
      <MenuTrigger className={triggerClassName} aria-label="New channel or group">
        {children}
      </MenuTrigger>
      <MenuContent side="bottom" align="start">
        <MenuItem onClick={onNewChannel}>
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            New channel
          </span>
        </MenuItem>
        <MenuItem disabled>
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            New group
          </span>
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}

function NewChannelDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  readonly open: boolean
  readonly onOpenChange: (next: boolean) => void
  readonly onCreate: (name: string) => void
}) {
  const [name, setName] = useState("")
  const formRef = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => {
        formRef.current?.querySelector<HTMLInputElement>("input")?.focus()
      })
    } else {
      setName("")
    }
  }, [open])

  const close = () => {
    onOpenChange(false)
    setName("")
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    const title = name.trim()
    if (!title) return
    close()
    onCreate(title)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogPopup className="max-w-100" showCloseButton={false}>
        <form ref={formRef} className="flex flex-col" onSubmit={handleSubmit}>
          <div className="flex items-start gap-xs ps-6 pe-4.5 pt-4.5">
            <DialogTitle className="min-w-0 flex-1 text-title font-header text-primary">
              New channel
            </DialogTitle>
            <DialogClose aria-label="Close" className={buttonClass("ghost", "icon-sm")}>
              <X className="size-5" />
            </DialogClose>
          </div>
          <div className="flex flex-col gap-lg px-6 pt-1 pb-6">
            <DialogDescription>
              A place to talk about one topic. Your main channel stays as it is.
            </DialogDescription>
            <div className="flex flex-col gap-1">
              <label htmlFor="new-channel-name" className="text-body font-control text-primary">
                Name
              </label>
              <Input
                id="new-channel-name"
                autoFocus
                placeholder="Q4 planning"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>
          <div className="flex justify-end gap-xs px-6 pb-6">
            <DialogClose className={buttonClass("secondary", "sm")}>Cancel</DialogClose>
            <Button type="submit" size="sm" variant="primary" disabled={!name.trim()}>
              Create
            </Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  )
}

function Account({
  owner,
  onOpenShortcuts,
}: {
  readonly owner: OwnerProfile | null
  readonly onOpenShortcuts: () => void
}) {
  const displayName = owner?.name || "Owner"

  return (
    <Menu>
      <MenuTrigger
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-xl py-sm ps-1.5 pe-sm text-start outline-hidden transition-[background-color] duration-fast hover:bg-fill-ghost-hover focus-visible:shadow-focus aria-expanded:bg-fill-ghost-hover data-popup-open:bg-fill-ghost-hover"
        aria-label="Account"
      >
        <span
          className="grid size-avatar-sm flex-none place-items-center rounded-full bg-fill-warning text-[0.5625rem] leading-none font-control text-on-warning"
          aria-hidden="true"
        >
          {initialOf(displayName) ?? "·"}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-1 text-body">
          <span className="min-w-0 truncate font-control text-primary">{displayName}</span>
          <span className="text-secondary">·</span>
          <span className="text-secondary">Pro</span>
        </span>
      </MenuTrigger>
      <MenuContent side="top" align="start" className="w-65.5">
        {owner?.email && (
          <div className="px-2.5 pt-1.5 pb-2 text-footnote text-secondary">{owner.email}</div>
        )}
        <MenuItem>
          <Settings />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Settings
          </span>
        </MenuItem>
        <MenuItem>
          <Globe />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Language
          </span>
          <MenuShortcut>
            <ChevronRight className="size-3.5" />
          </MenuShortcut>
        </MenuItem>
        <MenuItem onClick={onOpenShortcuts}>
          <Keyboard />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Keyboard shortcuts
          </span>
          <MenuShortcut>⌘ /</MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem>
          <HelpCircle />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Get help
          </span>
        </MenuItem>
        <MenuItem>
          <Info />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Learn more
          </span>
          <MenuShortcut>
            <ChevronRight className="size-3.5" />
          </MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem>
          <LogOut />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Log out
          </span>
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}

export function LeftSidebar({ onNavigateThread, className }: LeftSidebarProps) {
  const sessions = useSessions()
  const activeThreadId = useActiveThreadId()
  const owner = useOwner()

  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen)
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen)
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen)
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar)

  const [naming, setNaming] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)

  const channels = useMemo(
    () => sessions.filter((s) => s.id !== MAIN_THREAD_ID && !s.meta?.archived),
    [sessions],
  )
  const isEverything = !activeThreadId || activeThreadId === MAIN_THREAD_ID

  const handleSelectThread = (id: string) => {
    openThread(id)
    onNavigateThread(id)
  }

  const handleCreateChannel = (title: string) => {
    const id = createChannel(title)
    handleSelectThread(id)
  }

  return (
    <>
      <aside
        data-app-sidebar=""
        data-collapsed={sidebarOpen ? undefined : ""}
        inert={!sidebarOpen || undefined}
        className={cn(
          "relative min-h-0 w-(--spacing-nav) flex-none overflow-hidden transition-[width,opacity] duration-sheet ease-snap data-collapsed:w-0 data-collapsed:opacity-0",
          className,
        )}
      >
        <nav
          aria-label="Channels"
          className="flex h-full w-(--spacing-nav) min-h-0 flex-col overflow-hidden border-e bg-page"
        >
          <div className="mx-pad-sm flex shrink-0 items-center gap-1 border-b pt-[calc(var(--cds-pad-md)+(var(--cds-h-control)-var(--cds-avatar-md))/2)] pb-sm">
            <span className="grid size-avatar-md flex-none place-items-center">
              <IconButton
                data-sidebar-close=""
                variant="ghost-muted"
                size="icon-sm"
                label="Hide sidebar"
                side="right"
                onClick={() => toggleSidebar(false)}
              >
                <PanelLeft className="size-5" />
              </IconButton>
            </span>
            <h2 className="m-0 flex min-w-0 flex-1 items-center">
              <a
                href={`/t/${MAIN_THREAD_ID}`}
                className="rounded-sm font-voice text-wordmark text-primary no-underline outline-hidden focus-visible:shadow-focus"
                onClick={(e) => {
                  e.preventDefault()
                  handleSelectThread(MAIN_THREAD_ID)
                }}
              >
                Tock
              </a>
            </h2>
            <Menu>
              <MenuTrigger
                className={buttonClass("ghost-muted", "icon-sm", "cds-size-base")}
                aria-label="More options"
              >
                <MoreHorizontal className="size-5" />
              </MenuTrigger>
              <MenuContent side="bottom" align="center">
                <MenuItem onClick={() => setShortcutsOpen(true)}>
                  <Keyboard />
                  <span data-slot="menu-item-label" className="min-w-0 truncate">
                    Keyboard shortcuts
                  </span>
                </MenuItem>
              </MenuContent>
            </Menu>
            <IconButton
              variant="ghost-muted"
              size="icon-sm"
              label="Search"
              side="bottom"
              onClick={() => setPaletteOpen(true)}
            >
              <Search className="size-5" />
            </IconButton>
          </div>

          <ScrollArea
            className="min-h-28 flex-1"
            viewportClassName="overflow-x-hidden"
            orientation="vertical"
          >
            <div className="flex flex-col" data-roster="">
              <ul className="m-0 flex shrink-0 list-none flex-col gap-xs px-sm pt-1">
                <li
                  className={cn(
                    "group/row relative rounded-xl",
                    isEverything && "bg-fill-ghost-selected hover:layers-1-fill-ghost-hover",
                  )}
                >
                  <a
                    href={`/t/${MAIN_THREAD_ID}`}
                    aria-current={isEverything ? "page" : undefined}
                    className={cn(
                      "flex w-full min-w-0 flex-1 cursor-pointer select-none items-center gap-1.5 rounded-xl px-sm py-1 ps-0.5 text-start outline-hidden focus-visible:shadow-focus group-hover/row:pe-14 group-focus-within/row:pe-14 pointer-coarse:pe-14",
                      !isEverything && "group-hover/row:bg-fill-ghost-hover",
                    )}
                    onClick={(e) => {
                      e.preventDefault()
                      handleSelectThread(MAIN_THREAD_ID)
                    }}
                  >
                    <span className="grid size-7 flex-none place-items-center">
                      <Layers className="size-4 text-channel-clay-ink" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-body font-control text-primary">
                      Everything
                    </span>
                  </a>
                  <span data-part="row-end" className={rowEnd}>
                    <NewMenu
                      triggerClassName={buttonClass("ghost", "icon-xs")}
                      onNewChannel={() => setNaming(true)}
                    >
                      <Plus />
                    </NewMenu>
                  </span>
                </li>
              </ul>

              <div className="relative flex shrink-0 flex-col gap-0.5 px-sm pb-sm">
                <ul
                  aria-label="Channels"
                  className="-mx-2 -my-0.5 flex shrink-0 list-none flex-col gap-0.5 px-2 py-0.5"
                >
                  {channels.map((session) => (
                    <ChannelRow
                      key={session.id}
                      session={session}
                      open={activeThreadId === session.id}
                      renaming={renamingId === session.id}
                      onStartRename={() => setRenamingId(session.id)}
                      onFinishRename={() => setRenamingId(null)}
                      onSelect={() => handleSelectThread(session.id)}
                      onDeleted={() => {
                        if (activeThreadId === session.id) handleSelectThread(MAIN_THREAD_ID)
                      }}
                    />
                  ))}
                </ul>
                <div className="flex shrink-0 items-center gap-xs pe-1">
                  <NewMenu
                    triggerClassName="ms-6 flex h-9 w-full min-w-0 cursor-pointer items-center gap-xs rounded-lg px-sm text-start text-body text-secondary outline-hidden transition-[background-color] duration-fast hover:bg-fill-ghost-hover focus-visible:shadow-focus data-popup-open:bg-fill-ghost-hover"
                    onNewChannel={() => setNaming(true)}
                  >
                    <span className="grid h-4 w-6 flex-none place-items-center">
                      <Plus className="size-4" />
                    </span>
                    New channel
                  </NewMenu>
                </div>
              </div>
            </div>
          </ScrollArea>

          <div className="flex shrink-0 items-center gap-xs border-t p-sm">
            <Account owner={owner} onOpenShortcuts={() => setShortcutsOpen(true)} />
            <span className="flex items-center gap-xs">
              <IconButton label="Get the app" size="icon-xs" variant="ghost-muted">
                <Smartphone />
              </IconButton>
              <IconButton label="Send feedback" size="icon-xs" variant="ghost-muted">
                <Megaphone />
              </IconButton>
            </span>
          </div>
        </nav>
      </aside>

      <NewChannelDialog
        open={naming}
        onOpenChange={setNaming}
        onCreate={handleCreateChannel}
      />
    </>
  )
}
