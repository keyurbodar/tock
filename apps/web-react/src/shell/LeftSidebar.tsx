import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  Add01Icon,
  ArrowRight01Icon,
  Delete02Icon,
  Globe02Icon,
  HelpCircleIcon,
  InformationCircleIcon,
  KeyboardIcon,
  Logout01Icon,
  Mail01Icon,
  MailOpen01Icon,
  Megaphone01Icon,
  MoreHorizontalCircle01Icon,
  PencilEdit02Icon,
  PinIcon,
  PinOffIcon,
  Search01Icon,
  Settings01Icon,
  SidebarLeft01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from "react"
import {
  Button,
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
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
import { AppIcon } from "~/components/ui/huge-icon"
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
  "absolute end-1 top-1 flex gap-0 opacity-0 transition-opacity duration-fast group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-has-[[aria-expanded=true]]/row:opacity-100 group-has-[[data-popup-open]]/row:opacity-100 pointer-coarse:opacity-100"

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
      className="-mx-1 w-full rounded-sm bg-surface-2 px-1 text-primary caret-(--cds-fill-accent) outline-none"
    />
  )
}

function ChannelActionMenu({
  session,
  onStartRename,
  onDeleted,
  triggerClassName,
}: {
  readonly session: Session
  readonly onStartRename: () => void
  readonly onDeleted: () => void
  readonly triggerClassName: string
}) {
  const label = titleOf(session)
  const unread = Boolean(session.meta?.unread)
  const pinned = Boolean(session.meta?.pinned)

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
    <Menu>
      <MenuTrigger
        data-row-more=""
        aria-label={`More for the ${label} channel`}
        className={triggerClassName}
      >
        <AppIcon icon={MoreHorizontalCircle01Icon} size={15} />
      </MenuTrigger>
      <MenuContent side="bottom" align="start">
        <MenuItem onClick={() => requestAnimationFrame(onStartRename)}>
          <AppIcon icon={PencilEdit02Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Rename
          </span>
        </MenuItem>
        <MenuItem onClick={handleTogglePin}>
          <AppIcon icon={pinned ? PinOffIcon : PinIcon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            {pinned ? "Unpin" : "Pin to grid"}
          </span>
        </MenuItem>
        <MenuItem onClick={handleToggleUnread}>
          <AppIcon icon={unread ? MailOpen01Icon : Mail01Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            {unread ? "Mark read" : "Mark unread"}
          </span>
        </MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={handleDelete}>
          <AppIcon icon={Delete02Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Delete
          </span>
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}

/** Kat's pin grid tile: 50px circular tinted duetoicon badge + 2-line centered label + amber needs-you orb. */
function PinnedTile({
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
  const needsAttention = session.status === "needs" || Boolean(session.meta?.unread)
  const working = session.status === "working" || session.busy
  const tileStyle = { "--pin-tint": g.pinTintVar } as CSSProperties

  return (
    <div
      data-pin-cell=""
      data-id={session.id}
      style={tileStyle}
      className={cn(
        "group/row relative flex w-1/4 min-w-0 flex-col items-center rounded-[12px] px-[3px] pt-2 pb-[9px] transition-colors duration-fast",
        open ? "bg-(--yk-pin-cell-open)" : "hover:bg-fill-ghost-hover",
      )}
      onContextMenu={(e) => {
        e.preventDefault()
        e.currentTarget.querySelector<HTMLElement>("[data-row-more]")?.click()
      }}
    >
      <a
        href={`/t/${session.id}`}
        data-row=""
        aria-current={open ? "page" : undefined}
        aria-label={`${label} pinned channel`}
        onPointerEnter={() => warmThread(session.id)}
        onClick={(e) => {
          e.preventDefault()
          if (!renaming) onSelect()
        }}
        onDoubleClick={() => onStartRename()}
        className="flex w-full min-w-0 cursor-pointer flex-col items-center gap-[7px] text-center no-underline outline-hidden focus-visible:shadow-focus"
      >
        <span
          style={{
            backgroundColor: open
              ? `color-mix(in srgb, ${g.pinTintVar} 18%, var(--cds-surface-0))`
              : `color-mix(in srgb, ${g.pinTintVar} 13%, var(--cds-surface-0))`,
          }}
          className="relative grid size-[50px] flex-none place-items-center rounded-full transition-colors duration-fast"
        >
          <GlyphIcon size={24} className="size-6" />
          {needsAttention && !open ? (
            <span
              aria-label="Needs attention"
              className="absolute end-0 top-0 size-2.5 rounded-full bg-(--yk-needs-you) shadow-[0_0_0_2.5px_var(--cds-surface-sidebar)]"
            />
          ) : working ? (
            <span className="absolute end-0 top-0">
              <Orb status="working" />
            </span>
          ) : null}
        </span>
        <span
          dir={dirOf(label)}
          title={label}
          className="line-clamp-2 w-full break-words px-0.5 text-center text-[12.5px] leading-[15px] font-medium text-primary"
        >
          {renaming ? <RenameField session={session} onClose={onFinishRename} /> : label}
        </span>
      </a>
      <span className="absolute end-0.5 top-0.5 opacity-0 transition-opacity duration-fast group-hover/row:opacity-100 group-has-[[data-popup-open]]/row:opacity-100">
        <ChannelActionMenu
          session={session}
          onStartRename={onStartRename}
          onDeleted={onDeleted}
          triggerClassName={buttonClass("ghost", "icon-xs", "size-5")}
        />
      </span>
    </div>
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
  const orbStatus =
    session.status === "working" || session.status === "needs" || session.status === "failed"
      ? session.status
      : session.busy
        ? "working"
        : null

  return (
    <li
      data-row-wrap=""
      data-id={session.id}
      className={cn(
        "group/row relative rounded-[9px]",
        open && "bg-fill-ghost-selected",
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
          "flex h-[34px] w-full min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-[9px] px-2.5 text-start outline-hidden focus-visible:shadow-focus group-hover/row:pe-8 group-focus-within/row:pe-8 group-has-[[aria-expanded=true]]/row:pe-8 group-has-[[data-popup-open]]/row:pe-8 pointer-coarse:pe-8",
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
        <span className="grid size-[18px] flex-none place-items-center">
          <GlyphIcon size={18} className="size-[18px]" />
        </span>
        <span
          dir={dirOf(label)}
          className={cn(
            "min-w-0 flex-1 truncate text-[14px] font-medium",
            open ? "text-primary" : "text-primary/90",
          )}
          title={label}
        >
          {renaming ? <RenameField session={session} onClose={onFinishRename} /> : label}
        </span>
        {orbStatus === "needs" ? (
          <span
            aria-label="Needs you"
            className="size-[7px] flex-none rounded-full bg-(--yk-needs-you) group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden"
          />
        ) : orbStatus ? (
          <span className="flex-none group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden">
            <Orb status={orbStatus} />
          </span>
        ) : unread && !open ? (
          <span
            aria-label="Unread"
            className="size-[7px] flex-none rounded-full bg-(--yk-needs-you) group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden"
          />
        ) : null}
      </a>
      <span data-part="row-end" className={rowEnd}>
        <ChannelActionMenu
          session={session}
          onStartRename={onStartRename}
          onDeleted={onDeleted}
          triggerClassName={buttonClass("ghost", "icon-xs")}
        />
      </span>
    </li>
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
      <DialogPopup className="max-w-100">
        <form ref={formRef} className="flex min-h-0 flex-col" onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New channel</DialogTitle>
            <DialogDescription>
              A place to talk about one topic. Your main channel stays as it is.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel scrollFade={false}>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="new-channel-name" className="text-footnote font-control text-primary">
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
          </DialogPanel>
          <DialogFooter>
            <DialogClose className={buttonClass("secondary", "sm")}>Cancel</DialogClose>
            <Button type="submit" size="sm" variant="primary" disabled={!name.trim()}>
              Create
            </Button>
          </DialogFooter>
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
          className="grid size-avatar-sm flex-none place-items-center rounded-full bg-fill-accent text-[0.625rem] leading-none font-medium text-on-primary"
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
          <AppIcon icon={Settings01Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Settings
          </span>
        </MenuItem>
        <MenuItem>
          <AppIcon icon={Globe02Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Language
          </span>
          <MenuShortcut>
            <AppIcon icon={ArrowRight01Icon} size={14} />
          </MenuShortcut>
        </MenuItem>
        <MenuItem onClick={onOpenShortcuts}>
          <AppIcon icon={KeyboardIcon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Keyboard shortcuts
          </span>
          <MenuShortcut>⌘ /</MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem>
          <AppIcon icon={HelpCircleIcon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Get help
          </span>
        </MenuItem>
        <MenuItem>
          <AppIcon icon={InformationCircleIcon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Learn more
          </span>
          <MenuShortcut>
            <AppIcon icon={ArrowRight01Icon} size={14} />
          </MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem>
          <AppIcon icon={Logout01Icon} size={15} />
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

  const mainSession = useMemo(
    () => sessions.find((s) => s.id === MAIN_THREAD_ID) ?? null,
    [sessions],
  )
  const channels = useMemo(
    () => sessions.filter((s) => s.id !== MAIN_THREAD_ID && !s.meta?.archived),
    [sessions],
  )
  const pinnedChannels = useMemo(
    () => channels.filter((s) => Boolean(s.meta?.pinned)),
    [channels],
  )
  const unpinnedChannels = useMemo(
    () => channels.filter((s) => !s.meta?.pinned),
    [channels],
  )

  const isEverything = !activeThreadId || activeThreadId === MAIN_THREAD_ID
  const mainGlyph = glyphOf({ id: MAIN_THREAD_ID })
  const MainGlyphIcon = mainGlyph.Icon

  const handleSelectThread = (id: string) => {
    openThread(id)
    onNavigateThread(id)
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 767px)").matches
    ) {
      toggleSidebar(false)
    }
  }

  const handleCreateChannel = (title: string) => {
    const id = createChannel(title)
    handleSelectThread(id)
  }

  const mainPreview =
    mainSession?.preview?.trim() ||
    (mainSession?.busy ? "Working…" : "Main workspace thread")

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
          className="flex h-full w-(--spacing-nav) min-h-0 flex-col overflow-hidden border-e border-hairline bg-surface-sidebar"
        >
          {/* Kat's top bar: Search trigger + New channel (+) + collapse */}
          <div className="flex shrink-0 items-center gap-0.5 px-2 pt-3 pb-1.5">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-start text-[14px] text-secondary transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary outline-hidden focus-visible:shadow-focus"
            >
              <AppIcon icon={Search01Icon} size={17} className="shrink-0" />
              <span className="flex-1 truncate">Search</span>
            </button>
            <IconButton
              variant="ghost-muted"
              size="icon-xs"
              label="New channel"
              side="bottom"
              className="size-7 rounded-lg"
              onClick={() => setNaming(true)}
            >
              <AppIcon icon={Add01Icon} size={18} />
            </IconButton>
            <IconButton
              data-sidebar-close=""
              variant="ghost-muted"
              size="icon-xs"
              label="Hide sidebar"
              side="bottom"
              className="size-7 rounded-lg"
              onClick={() => toggleSidebar(false)}
            >
              <AppIcon icon={SidebarLeft01Icon} size={16} />
            </IconButton>
          </div>

          <ScrollArea
            className="min-h-28 flex-1"
            viewportClassName="overflow-x-hidden"
            orientation="vertical"
          >
            <div className="flex flex-col px-2 py-0.5" data-roster="">
              {/* Kat's 4-column centered pin grid */}
              {pinnedChannels.length > 0 && (
                <div
                  data-pin-grid=""
                  aria-label="Pinned channels"
                  className="-mx-0.5 mt-1 mb-3 flex flex-wrap justify-center gap-y-1"
                >
                  {pinnedChannels.map((session) => (
                    <PinnedTile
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
                </div>
              )}

              {/* Main workspace thread row (Yuki / Everything) */}
              <a
                href={`/t/${MAIN_THREAD_ID}`}
                aria-current={isEverything ? "page" : undefined}
                onPointerEnter={() => warmThread(MAIN_THREAD_ID)}
                onClick={(e) => {
                  e.preventDefault()
                  handleSelectThread(MAIN_THREAD_ID)
                }}
                style={{ "--pin-tint": mainGlyph.pinTintVar } as CSSProperties}
                className={cn(
                  "mb-0.5 flex w-full min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-start no-underline outline-hidden transition-colors duration-fast focus-visible:shadow-focus",
                  isEverything ? "bg-fill-ghost-selected" : "hover:bg-fill-ghost-hover",
                )}
              >
                <span
                  style={{
                    backgroundColor: `color-mix(in srgb, ${mainGlyph.pinTintVar} 15%, var(--cds-surface-0))`,
                  }}
                  className="grid size-8 flex-none place-items-center rounded-full"
                >
                  <MainGlyphIcon size={18} className="size-[18px]" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[15px] leading-5 font-semibold text-primary">
                    Everything
                  </span>
                  <span className="truncate text-[13px] leading-[18px] text-secondary">
                    {mainPreview}
                  </span>
                </span>
                {mainSession?.status === "needs" ? (
                  <span className="size-[7px] flex-none rounded-full bg-(--yk-needs-you)" />
                ) : mainSession?.busy ? (
                  <Orb status="working" />
                ) : null}
              </a>

              {/* Unpinned channels list */}
              <ul
                aria-label="Channels"
                className="m-0 mt-1 flex shrink-0 list-none flex-col gap-0.5 p-0 pb-3"
              >
                {unpinnedChannels.map((session) => (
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
            </div>
          </ScrollArea>

          <div className="flex shrink-0 items-center gap-1 border-t border-hairline px-2.5 py-2">
            <Account owner={owner} onOpenShortcuts={() => setShortcutsOpen(true)} />
            <span className="flex items-center gap-0.5">
              <IconButton label="Get the app" size="icon-xs" variant="ghost-muted">
                <AppIcon icon={SmartPhone01Icon} size={15} />
              </IconButton>
              <IconButton label="Send feedback" size="icon-xs" variant="ghost-muted">
                <AppIcon icon={Megaphone01Icon} size={15} />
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
