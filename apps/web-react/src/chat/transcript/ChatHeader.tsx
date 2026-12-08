import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  Delete02Icon,
  Folder01Icon,
  Mail01Icon,
  MailOpen01Icon,
  PencilEdit02Icon,
  PinIcon,
  PinOffIcon,
  Search01Icon,
  SidebarLeft01Icon,
  SidebarRight01Icon,
} from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Button, buttonClass, IconButton } from "~/components/ui/button"
import { Input } from "~/components/ui/controls"
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { dirOf } from "~/lib/dir"
import { glyphOf } from "~/lib/glyph"
import { STATUS_LABEL } from "~/lib/status"
import { cn } from "~/lib/utils"
import {
  deleteThread,
  titleOf,
  updateThread,
  useSessionById,
  type Session,
} from "~/state/app-store"
import { useArtifactsQuery, useStoredFilesQuery, useWorkspaceFilesQuery } from "~/state/queries"
import { useWorkspaceStore } from "~/state/workspace-store"

export interface ChatHeaderProps {
  readonly sessionId: string
  readonly onNavigateThread?: (id: string) => void
  readonly className?: string
}

function Finder({ onClose }: { readonly onClose: () => void }) {
  const [query, setQuery] = useState("")
  const [at, setAt] = useState(0)
  const [count, setCount] = useState(0)
  const rangesRef = useRef<Range[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  const paint = useCallback((q: string, index: number) => {
    const root = document.querySelector("[data-timeline-viewport][data-timeline-column], [data-timeline-column]")
    const highlights = typeof Highlight === "undefined" ? undefined : CSS.highlights
    const all = highlights ? new Highlight() : undefined
    const current = highlights ? new Highlight() : undefined
    const ranges: Range[] = []

    if (root && q.trim()) {
      const needle = q.toLowerCase()
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent?.toLowerCase() ?? ""
        for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) {
          const range = new Range()
          range.setStart(node, i)
          range.setEnd(node, i + needle.length)
          ranges.push(range)
        }
      }
    }

    rangesRef.current = ranges
    const pick = ranges.length ? ((index % ranges.length) + ranges.length) % ranges.length : 0
    if (highlights && all && current) {
      ranges.forEach((range, i) => (i === pick ? current : all).add(range))
      highlights.set("t3-thread-find", all)
      highlights.set("t3-thread-find-active", current)
    }

    setCount(ranges.length)
    setAt(pick)
    ranges[pick]?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "instant" })
  }, [])

  useEffect(() => {
    paint(query, 0)
  }, [paint, query])

  useEffect(() => {
    const el = inputRef.current
    if (el) {
      el.focus()
      el.select()
    }
    return () => {
      if (typeof Highlight === "undefined") return
      CSS.highlights.delete("t3-thread-find")
      CSS.highlights.delete("t3-thread-find-active")
    }
  }, [])

  const step = (by: number) => paint(query, at + by)

  return (
    <div
      data-find=""
      role="search"
      className="flex h-7 min-w-0 items-center gap-1 rounded-md bg-line-strong pr-0.5 pl-2"
    >
      <span className="text-secondary">
        <AppIcon icon={Search01Icon} size={14} />
      </span>
      <input
        ref={inputRef}
        type="text"
        value={query}
        placeholder="Search in chat"
        aria-label="Search in chat"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === "Enter") {
            event.preventDefault()
            step(event.shiftKey ? -1 : 1)
            return
          }
          if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
        }}
        className="w-40 bg-transparent text-caption text-primary outline-none placeholder:text-muted"
      />
      <span
        className={cn(
          "whitespace-nowrap text-caption tabular-nums",
          query.trim() && count === 0 ? "text-danger" : "text-secondary",
        )}
      >
        {!query.trim()
          ? ""
          : count
            ? `${(at + 1).toLocaleString()} of ${count.toLocaleString()}`
            : "No matches"}
      </span>
      <IconButton
        size="icon-xs"
        label="Previous match"
        disabled={count === 0}
        onClick={() => step(-1)}
      >
        <AppIcon icon={ArrowUp01Icon} size={13} />
      </IconButton>
      <IconButton
        size="icon-xs"
        label="Next match"
        disabled={count === 0}
        onClick={() => step(1)}
      >
        <AppIcon icon={ArrowDown01Icon} size={13} />
      </IconButton>
      <IconButton size="icon-xs" label="Close search" onClick={onClose}>
        <AppIcon icon={Cancel01Icon} size={13} />
      </IconButton>
    </div>
  )
}

function RenameChannelDialog({
  session,
  open,
  onOpenChange,
}: {
  readonly session: Session
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}) {
  const [name, setName] = useState(() => titleOf(session))

  useEffect(() => {
    if (open) setName(titleOf(session))
  }, [open, session])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    void updateThread(session.id, { title: trimmed })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-sm">
        <form onSubmit={submit} className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle>Rename channel</DialogTitle>
          </DialogHeader>
          <DialogPanel scrollFade={false}>
            <Input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Channel name"
            />
          </DialogPanel>
          <DialogFooter>
            <DialogClose className={buttonClass("secondary", "sm")}>Cancel</DialogClose>
            <Button type="submit" size="sm" variant="primary" disabled={!name.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  )
}

export function ChatHeader({ sessionId, onNavigateThread, className }: ChatHeaderProps) {
  const session = useSessionById(sessionId)
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen)
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen)
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar)
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar)
  const selectRightTab = useWorkspaceStore((s) => s.selectRightTab)

  const { data: artifacts = [] } = useArtifactsQuery()
  const { data: storedFiles = [] } = useStoredFilesQuery()
  const { data: workspaceFiles = [] } = useWorkspaceFilesQuery()

  const [finding, setFinding] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const findingRef = useRef(finding)

  useEffect(() => {
    findingRef.current = finding
  }, [finding])

  useEffect(() => {
    setFinding(false)
  }, [sessionId])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f" && !event.shiftKey) {
        event.preventDefault()
        if (findingRef.current) {
          const input = document.querySelector<HTMLInputElement>("[data-find] input")
          input?.focus()
          input?.select()
        } else {
          setFinding(true)
        }
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const isMain = sessionId === MAIN_THREAD_ID
  const title = isMain ? "Everything" : titleOf(session)
  const glyph = glyphOf(session ?? { id: sessionId })
  const GlyphIcon = glyph.Icon
  const status = session?.status && session.status !== "idle" ? session.status : undefined

  const channelItemCount = useMemo(() => {
    const matchesChannel = (id: string | null | undefined) => {
      if (!id) return false
      if (isMain) return id === MAIN_THREAD_ID || id === "main" || id === "root"
      return id === sessionId
    }

    const artifactCount = artifacts.filter((a) => matchesChannel(a.channelId)).length
    const slug = isMain ? "main" : sessionId
    const prefix = `/workspace/channels/${slug}/`
    const wsNames = new Set<string>()
    for (const entry of workspaceFiles) {
      const norm = entry.path.startsWith("/workspace/")
        ? entry.path
        : `/workspace/${entry.path.replace(/^\/+/, "")}`
      if (norm.startsWith(prefix)) {
        const name = norm.slice(prefix.length).split("/").pop()
        if (name) wsNames.add(name.toLowerCase())
      }
    }
    let fileCount = wsNames.size
    for (const file of storedFiles) {
      if (matchesChannel(file.sessionId) && !wsNames.has(file.name.toLowerCase())) {
        fileCount += 1
      }
    }
    return artifactCount + fileCount
  }, [artifacts, isMain, sessionId, storedFiles, workspaceFiles])

  const glyphIcon = <GlyphIcon size={18} className="size-[18px] shrink-0" />

  const handleDelete = () => {
    if (!session || isMain) return
    void deleteThread(session.id)
    onNavigateThread?.(MAIN_THREAD_ID)
  }

  return (
    <>
      <header
        data-chat-header=""
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 z-20 me-3 flex items-start gap-0 pt-md pb-sm ps-lg pe-1 *:pointer-events-auto before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:bottom-0 before:-z-1 before:bg-linear-to-b before:from-(--cds-page-bg) before:from-60% before:to-transparent",
          className,
        )}
      >
        <h1 className="sr-only">{title}</h1>

        {!sidebarOpen && (
          <span className="absolute start-2 top-2.5 hidden size-avatar-md place-items-center md:grid">
            <IconButton
              variant="ghost-muted"
              label="Show sidebar"
              side="bottom"
              onClick={() => toggleSidebar(true)}
            >
              <AppIcon icon={SidebarLeft01Icon} size={18} />
            </IconButton>
          </span>
        )}

        <span className="absolute start-2 top-2.5 grid size-avatar-md place-items-center md:hidden">
          <IconButton
            variant="ghost-muted"
            label="Channels"
            side="bottom"
            onClick={() => toggleSidebar(true)}
          >
            <AppIcon icon={SidebarLeft01Icon} size={18} />
          </IconButton>
        </span>

        <div
          data-chat-header-start=""
          className={cn(
            "flex min-w-0 flex-1 items-center pe-3",
            !sidebarOpen ? "ps-6" : "max-md:ps-6",
          )}
        >
          {session ? (
            <Menu>
              <MenuTrigger
                aria-label={`${title}, channel options`}
                className={cn(buttonClass("ghost", "sm"), "max-w-full gap-1")}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {glyphIcon}
                  <span className="min-w-0 truncate" dir={dirOf(title)} title={title}>
                    {title}
                  </span>
                </span>
                <AppIcon icon={ArrowDown01Icon} size={13} className="shrink-0 opacity-60" />
              </MenuTrigger>
              <MenuContent align="start" sideOffset={4}>
                {!isMain && (
                  <MenuItem onClick={() => setRenaming(true)}>
                    <AppIcon icon={PencilEdit02Icon} size={15} />
                    <span>Rename</span>
                  </MenuItem>
                )}
                <MenuItem
                  onClick={() =>
                    void updateThread(session.id, {
                      pinned: !session.meta?.pinned,
                    })
                  }
                >
                  {session.meta?.pinned ? (
                    <>
                      <AppIcon icon={PinOffIcon} size={15} />
                      <span>Unpin</span>
                    </>
                  ) : (
                    <>
                      <AppIcon icon={PinIcon} size={15} />
                      <span>Pin to grid</span>
                    </>
                  )}
                </MenuItem>
                <MenuItem
                  onClick={() =>
                    void updateThread(session.id, {
                      unread: !session.meta?.unread,
                    })
                  }
                >
                  {session.meta?.unread ? (
                    <>
                      <AppIcon icon={MailOpen01Icon} size={15} />
                      <span>Mark read</span>
                    </>
                  ) : (
                    <>
                      <AppIcon icon={Mail01Icon} size={15} />
                      <span>Mark unread</span>
                    </>
                  )}
                </MenuItem>
                {!isMain && (
                  <>
                    <MenuSeparator />
                    <MenuItem variant="danger" onClick={handleDelete}>
                      <AppIcon icon={Delete02Icon} size={15} />
                      <span>Delete</span>
                    </MenuItem>
                  </>
                )}
              </MenuContent>
            </Menu>
          ) : (
            <span className={cn(buttonClass("ghost", "sm"), "pointer-events-none max-w-full gap-1.5")}>
              {glyphIcon}
              <span className="min-w-0 truncate" dir={dirOf(title)} title={title}>
                {title}
              </span>
            </span>
          )}

          <span className="sr-only" role="status">
            {status ? STATUS_LABEL[status] : ""}
          </span>
        </div>

        <div
          className="flex min-w-0 flex-1 items-center justify-end gap-1.5 ps-3"
          data-finding={finding ? "" : undefined}
        >
          {finding && <Finder onClose={() => setFinding(false)} />}

          <Button
            variant="ghost-muted"
            size="xs"
            className="h-7 gap-1.5 rounded-full bg-fill-secondary px-2.5 text-caption tabular-nums hover:bg-fill-control-hover hover:text-primary"
            aria-label={`Channel files and artifacts (${channelItemCount})`}
            onClick={() => selectRightTab("files")}
          >
            <AppIcon icon={Folder01Icon} size={15} />
            <span>{channelItemCount}</span>
          </Button>

          {!rightSidebarOpen && (
            <IconButton
              variant="ghost-muted"
              label="Show workspace sidebar"
              side="bottom"
              onClick={() => toggleRightSidebar(true)}
            >
              <AppIcon icon={SidebarRight01Icon} size={18} />
            </IconButton>
          )}
        </div>
      </header>

      {session && (
        <RenameChannelDialog
          session={session}
          open={renaming}
          onOpenChange={setRenaming}
        />
      )}
    </>
  )
}
